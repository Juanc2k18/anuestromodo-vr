import { Box3, Vector3, type Mesh, type Object3D } from 'three';

export interface FloorBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /**
   * Real footprint on the floor (convex, [x, z] points in order). Without it the whole rectangle
   * blocks, which for a box turned 45° (the angled murals) also blocks the floor in front of it.
   */
  outline?: [number, number][];
}

export const PLAYER_RADIUS = .26;


export function blocksPlayer(box: FloorBox, x: number, z: number) {
  const nearBox = x > box.minX - PLAYER_RADIUS && x < box.maxX + PLAYER_RADIUS &&
    z > box.minZ - PLAYER_RADIUS && z < box.maxZ + PLAYER_RADIUS;
  if (!nearBox || !box.outline) return nearBox;
  // Inside the outline, or closer than PLAYER_RADIUS to one of its edges.
  const points = box.outline;
  let inside = true;
  for (let i = 0; i < points.length; i++) {
    const [ax, az] = points[i];
    const [bx, bz] = points[(i + 1) % points.length];
    const ex = bx - ax, ez = bz - az;
    const length = ex * ex + ez * ez;
    const t = length ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / length)) : 0;
    if ((x - ax - t * ex) ** 2 + (z - az - t * ez) ** 2 < PLAYER_RADIUS ** 2) return true;
    if (ex * (z - az) - ez * (x - ax) < 0) inside = false;
  }
  return inside;
}

/** Convex hull of the floor points, counter-clockwise in (x, z) (monotone chain). */
function floorOutline(points: Vector3[]): [number, number][] {
  const sorted = points.map((p): [number, number] => [p.x, p.z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]) => {
    const hull: [number, number][] = [];
    for (const point of list) {
      while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], point) <= 1e-9) hull.pop();
      hull.push(point);
    }
    hull.pop();
    return hull;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

function floorBox(box: Box3): FloorBox {
  return { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z };
}

function collisionIslands(mesh: Mesh) {
  const positions = mesh.geometry.getAttribute('position');
  if (!positions) return [];

  const index = mesh.geometry.getIndex();
  const world = new Vector3();
  const points: Vector3[] = [];
  const parents: number[] = [];
  const unique = new Map<string, number>();
  const welded = Array.from({ length: positions.count }, (_, vertex) => {
    world.fromBufferAttribute(positions, vertex).applyMatrix4(mesh.matrixWorld);
    // glTF can duplicate corners for flat normals or texture seams.
    const key = world.toArray().map((coordinate) => Math.round(coordinate * 100_000)).join('/');
    const existing = unique.get(key);
    if (existing !== undefined) return existing;
    const point = points.length;
    unique.set(key, point);
    points.push(world.clone());
    parents.push(point);
    return point;
  });

  function root(point: number) {
    while (point !== parents[point]) {
      parents[point] = parents[parents[point]];
      point = parents[point];
    }
    return point;
  }

  const lookup = (offset: number) => welded[index ? index.getX(offset) : offset];
  const count = index?.count ?? positions.count;
  for (let triangle = 0; triangle + 2 < count; triangle += 3) {
    const first = root(lookup(triangle));
    parents[root(lookup(triangle + 1))] = first;
    parents[root(lookup(triangle + 2))] = first;
  }

  const boxes = new Map<number, Box3>();
  points.forEach((position, point) => {
    const island = root(point);
    const box = boxes.get(island) ?? new Box3();
    box.expandByPoint(position);
    boxes.set(island, box);
  });

  const triangles = new Map<number, [Vector3, Vector3, Vector3][]>();
  for (let offset = 0; offset + 2 < count; offset += 3) {
    const id = root(lookup(offset));
    const faces = triangles.get(id) ?? [];
    faces.push([points[lookup(offset)], points[lookup(offset + 1)], points[lookup(offset + 2)]]);
    triangles.set(id, faces);
  }

  return Array.from(triangles, ([id, faces]) => ({ box: boxes.get(id)!, faces }));
}

export function inspectRoomGeometry(scene: Object3D, fallbackBounds: FloorBox, fallbackSpawn: readonly number[]) {
  scene.updateMatrixWorld(true);
  const floor = scene.getObjectByName('floor');
  const floorBounds = floor && new Box3().setFromObject(floor);
  const floorIsUsable = !!floorBounds && !floorBounds.isEmpty() &&
    floorBounds.max.x - floorBounds.min.x > PLAYER_RADIUS * 2 &&
    floorBounds.max.z - floorBounds.min.z > PLAYER_RADIUS * 2;
  const bounds = floorIsUsable ? floorBox(floorBounds) : fallbackBounds;
  const spawnNode = scene.getObjectByName('spawn');
  const spawn = spawnNode?.getWorldPosition(new Vector3()) ?? new Vector3(fallbackSpawn[0], 0, fallbackSpawn[2]);
  const collision = scene.getObjectByName('collision');
  const obstacles: FloorBox[] = [];
  const spawnOnly: FloorBox[] = [];
  const warnings: string[] = [];
  if (!floorIsUsable) warnings.push('Sala: floor falta o no tiene superficie transitable. Se usan los límites del JSON.');
  if (!spawnNode) warnings.push('Sala: falta el vacío spawn. Se usa el punto de partida del JSON.');

  const area = (bounds.maxX - bounds.minX) * (bounds.maxZ - bounds.minZ);
  let islandCount = 0;
  collision?.traverse((node) => {
    const mesh = node as Mesh;
    if (!mesh.isMesh) return;
    for (const { box, faces } of collisionIslands(mesh)) {
      const label = `Sala: isla ${++islandCount} de collision`;
      if (box.max.y - box.min.y < .1 || box.max.y < .05 || box.min.y > 2.2) {
        warnings.push(`${label} descartada por altura. Deja el piso, el techo y los detalles bajos fuera de collision.`);
        continue;
      }

      const rect = floorBox(box);
      const width = Math.max(0, Math.min(rect.maxX, bounds.maxX) - Math.max(rect.minX, bounds.minX));
      const depth = Math.max(0, Math.min(rect.maxZ, bounds.maxZ) - Math.max(rect.minZ, bounds.minZ));
      if (width * depth > area / 2) {
        warnings.push(`${label} cubre más de la mitad de la sala. Se usa el perímetro de floor o del JSON; separa los muros y las divisiones interiores en cajas simples.`);
      } else if (blocksPlayer(rect, spawn.x, spawn.z)) {
        warnings.push(`${label} invade spawn. Se usan sus caras verticales; deja espacio alrededor del vacío spawn.`);
        spawnOnly.push(rect);
        const edge = new Vector3();
        const normal = new Vector3();
        for (const [a, b, c] of faces) {
          if (Math.max(a.y, b.y, c.y) < .05 || Math.min(a.y, b.y, c.y) > 2.2) continue;
          normal.subVectors(b, a).cross(edge.subVectors(c, a)).normalize();
          if (Math.abs(normal.y) < .5 && normal.lengthSq() > 0) {
            obstacles.push(floorBox(new Box3().setFromPoints([a, b, c])));
          }
        }
      } else {
        const outline = floorOutline(faces.flat());
        obstacles.push(outline.length >= 3 ? { ...rect, outline } : rect);
      }
    }
  });
  if (!obstacles.length) warnings.push('Sala: collision no dejó obstáculos utilizables. Se usa solo el perímetro.');

  return { bounds, floorIsUsable, spawn, collision, islandCount, obstacles, spawnOnly, warnings };
}

export function nearestFreeSpawn(spawn: Vector3, bounds: FloorBox, obstacles: FloorBox[]): [number, number] | undefined {
  const minX = bounds.minX + PLAYER_RADIUS;
  const maxX = bounds.maxX - PLAYER_RADIUS;
  const minZ = bounds.minZ + PLAYER_RADIUS;
  const maxZ = bounds.maxZ - PLAYER_RADIUS;
  if (minX > maxX || minZ > maxZ) return;
  const x = Math.max(minX, Math.min(maxX, spawn.x));
  const z = Math.max(minZ, Math.min(maxZ, spawn.z));
  if (!obstacles.some((box) => blocksPlayer(box, x, z))) return [x, z];

  // A nearest point lies on an obstacle edge or at an intersection of two edges.
  const xs = new Set([x]);
  const zs = new Set([z]);
  for (const box of obstacles) {
    for (const edge of [box.minX - PLAYER_RADIUS, box.maxX + PLAYER_RADIUS]) {
      if (edge >= minX && edge <= maxX) xs.add(edge);
    }
    for (const edge of [box.minZ - PLAYER_RADIUS, box.maxZ + PLAYER_RADIUS]) {
      if (edge >= minZ && edge <= maxZ) zs.add(edge);
    }
  }
  let best: [number, number] | undefined;
  let distance = Infinity;
  const byDistance = (edges: Set<number>, origin: number) =>
    [...edges].sort((a, b) => Math.abs(a - origin) - Math.abs(b - origin));
  const candidatesZ = byDistance(zs, spawn.z);
  for (const px of byDistance(xs, spawn.x)) {
    const dx = (px - spawn.x) ** 2;
    if (dx >= distance) break;
    for (const pz of candidatesZ) {
      const current = dx + (pz - spawn.z) ** 2;
      if (current >= distance) break;
      if (obstacles.some((box) => blocksPlayer(box, px, pz))) continue;
      best = [px, pz];
      distance = current;
    }
  }
  return best;
}
