import {
  LoadingManager, MeshBasicMaterial, MeshLambertMaterial, Texture, type Mesh,
  type BufferGeometry, type Material, type MeshStandardMaterial, type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { RoomConfig } from '../viewer-shared';

import { inspectRoomGeometry, nearestFreeSpawn, type FloorBox } from './room-geometry.ts';

export interface Room {
  model?: Object3D;
  spawn: [number, number, number];
  bounds: FloorBox;
  obstacles: FloorBox[];
  dispose?: () => void;
}

export const EYE_HEIGHT = 1.3;
export function fallbackRoom(config: RoomConfig): Room {
  const [x, z] = config.spawn;
  return {
    spawn: [x, EYE_HEIGHT, z],
    bounds: config.bounds,
    obstacles: [],
  };
}

function isMesh(node: Object3D): node is Mesh {
  return (node as Mesh).isMesh === true;
}

function optimizeMaterials(model: Object3D) {
  const replacements = new Map<Material, Material>();
  function simplify(material: Material) {
    const source = material as MeshStandardMaterial;
    if (!source.isMeshStandardMaterial) return material;
    if (!replacements.has(source) && source.map) {
      // The room's textures are painted with their own light and shade: show their colours as they are.
      replacements.set(source, new MeshBasicMaterial({
        color: source.color, map: source.map, transparent: source.transparent, alphaTest: source.alphaTest,
        opacity: source.opacity, side: source.side, vertexColors: source.vertexColors, depthWrite: source.depthWrite,
      }));
    } else if (!replacements.has(source)) {
      replacements.set(source, new MeshLambertMaterial({
        color: source.color, map: source.map,
        emissive: source.emissive, emissiveMap: source.emissiveMap,
        emissiveIntensity: source.emissiveIntensity, aoMap: source.aoMap, aoMapIntensity: source.aoMapIntensity,
        lightMap: source.lightMap, lightMapIntensity: source.lightMapIntensity,
        transparent: source.transparent, alphaTest: source.alphaTest, opacity: source.opacity,
        side: source.side, vertexColors: source.vertexColors, depthWrite: source.depthWrite,
      }));
    }
    return replacements.get(source)!;
  }
  model.traverse((node) => {
    if (!isMesh(node)) return;
    node.material = Array.isArray(node.material) ? node.material.map(simplify) : simplify(node.material);
  });
  return replacements;
}

export async function loadRoom(url: string, fallback: Room, signal: AbortSignal, cache: RequestCache): Promise<Room> {
  // Model files are fetched locally and must embed their own textures and buffers.
  const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal, cache });
  if (!response.ok) throw new Error(`Room model unavailable: ${response.status}`);
  const manager = new LoadingManager().setURLModifier((reference) => {
    if (/^(?:data|blob):/i.test(reference)) return reference;
    throw new Error('The room GLB must contain its textures and buffers.');
  });
  const { scene } = await new GLTFLoader(manager).parseAsync(await response.arrayBuffer(), '');
  const original = roomResources(scene);
  const geometry = inspectRoomGeometry(scene, fallback.bounds, fallback.spawn);
  for (const warning of geometry.warnings) console.warn(warning);
  if (geometry.collision) geometry.collision.visible = false;
  const { obstacles } = geometry;
  const corrected = nearestFreeSpawn(geometry.spawn, geometry.bounds, [...obstacles, ...geometry.spawnOnly]);
  if (!corrected) {
    console.warn('Sala: no hay espacio libre para spawn; se usará la sala de respaldo. Revisa floor y collision.');
    original();
    throw new Error('No hay espacio libre para spawn.');
  }
  if (corrected[0] !== geometry.spawn.x || corrected[1] !== geometry.spawn.z) {
    console.warn('Sala: spawn reubicado al punto libre más cercano. Mueve el vacío spawn en Blender.');
  }
  const materials = optimizeMaterials(scene);

  return {
    ...fallback,
    model: scene,
    bounds: geometry.bounds,
    spawn: [corrected[0], geometry.spawn.y + EYE_HEIGHT, corrected[1]],
    obstacles,
    dispose: () => {
      for (const material of materials.values()) material.dispose();
      original();
    },
  };
}

function roomResources(model: Object3D) {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  model.traverse((node) => {
    if (!isMesh(node)) return;
    geometries.add(node.geometry);
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) materials.add(material);
  });
  const textures = new Set<Texture>();
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof Texture) textures.add(value);
    }
  }
  return () => {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    const images = new Set<ImageBitmap>();
    for (const texture of textures) {
      texture.dispose();
      if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) images.add(texture.image);
    }
    for (const image of images) image.close();
  };
}
