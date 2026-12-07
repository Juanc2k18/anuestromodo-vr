import {
  BufferGeometry, CanvasTexture, DoubleSide, ExtrudeGeometry, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, PlaneGeometry, Raycaster, RingGeometry,
  Shape, Sprite, SpriteMaterial, Vector3, type Camera, type Object3D, type WebGLRenderer,
} from 'three';
import { createXRAvatars } from './xr-avatars';
import type { Messages } from './viewer-shared';

/** Standard VR layout: left stick walks; right stick turns the view. */
export function xrInputs(session: XRSession) {
  let move = { x: 0, z: 0 }, turn = 0;
  for (const source of session.inputSources) {
    if (!source.gamepad) continue;
    const axes = source.gamepad.axes, offset = axes.length >= 4 ? 2 : 0;
    const axis = (value = 0) => Number.isFinite(value) && Math.abs(value) > .15 ? value : 0;
    if (source.handedness === 'right') turn = axis(axes[offset]);
    else move = { x: axis(axes[offset]), z: axis(axes[offset + 1]) };
  }
  return { move, turn };
}

/** Turn around the tracked head, so physical offsets do not turn into walking. */
export function xrSmoothTurn(rig: Group, camera: Camera, direction: number, deltaSeconds: number) {
  if (!Number.isFinite(direction) || !Number.isFinite(deltaSeconds) || deltaSeconds <= 0 || Math.abs(direction) <= .15) return;
  // Full deflection turns 60 degrees/second; the center dead zone prevents drifting.
  const strength = Math.sign(direction) * (Math.min(1, Math.abs(direction)) - .15) / .85;
  const angle = strength * Math.PI / 3 * Math.min(deltaSeconds, .05);
  const before = camera.getWorldPosition(new Vector3());
  rig.rotation.y -= angle;
  const after = camera.getWorldPosition(new Vector3());
  rig.position.x += before.x - after.x;
  rig.position.z += before.z - after.z;
}

function label() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 192;
  const texture = new CanvasTexture(canvas);
  const sprite = new Sprite(new SpriteMaterial({ map: texture, depthTest: false, depthWrite: false }));
  sprite.renderOrder = 1000;
  sprite.scale.set(1.25, .235, 1);
  let previous = '';
  return { sprite, set(text: string) {
    if (text === previous) return;
    previous = text;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#002347ee'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 42px sans-serif'; ctx.textAlign = 'center';
    text.split('\n').forEach((line, index, lines) => ctx.fillText(line, 512, 96 + (index - (lines.length - 1) / 2) * 58 + 14, 980));
    texture.needsUpdate = true;
  }, dispose() { texture.dispose(); sprite.material.dispose(); } };
}

/**
 * The exit sign over the station: an open door with an arrow leaving it, in relief, plus its label.
 * It turns to face the visitor wherever they are, so the way out reads from anywhere in the room.
 */
function exitBeacon(text: string) {
  const beacon = new Group();
  beacon.name = 'xr-exit-beacon';
  const icon = new Group();
  const extrude = (shape: Shape, depth: number) => new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: .006, bevelThickness: .006, bevelSegments: 1, curveSegments: 6 });
  // Door frame (yellow) with the opening cut out, a navy door ajar inside it and a white arrow out.
  const frame = new Shape().moveTo(-.16, -.22).lineTo(.08, -.22).lineTo(.08, .22).lineTo(-.16, .22).closePath();
  frame.holes.push(new Shape().moveTo(-.12, -.18).lineTo(.04, -.18).lineTo(.04, .18).lineTo(-.12, .18).closePath());
  const door = new Shape().moveTo(-.12, -.18).lineTo(-.03, -.22).lineTo(-.03, .14).lineTo(-.12, .18).closePath();
  const arrow = new Shape()
    .moveTo(-.02, -.035).lineTo(.12, -.035).lineTo(.12, -.09).lineTo(.22, 0).lineTo(.12, .09).lineTo(.12, .035).lineTo(-.02, .035).closePath();
  // Transparent so the whole sign can fade out as the visitor walks onto the station.
  const materials = ['#f8b831', '#01437d', '#ffffff'].map((color) => new MeshBasicMaterial({ color, transparent: true }));
  const parts = [new Mesh(extrude(frame, .03), materials[0]), new Mesh(extrude(door, .045), materials[1]), new Mesh(extrude(arrow, .06), materials[2])];
  parts[2].position.z = .01;
  icon.add(...parts);
  // A navy disc behind gives contrast against the light walls.
  const backing = new Mesh(new RingGeometry(0, .32, 48), new MeshBasicMaterial({ color: '#002347', transparent: true, opacity: .85, side: DoubleSide }));
  backing.position.z = -.02;
  icon.add(backing);
  const caption = label();
  caption.set(text);
  caption.sprite.scale.set(1, .19, 1);
  caption.sprite.position.y = -.47;
  beacon.add(icon, caption.sprite);
  // Each material with the opacity it has when fully shown.
  const fading = [...materials.map((material) => [material, 1] as const), [backing.material, .85] as const, [caption.sprite.material, 1] as const];
  let shown = 1;
  return {
    beacon,
    /** 0 hides the sign, 1 shows it fully; values in between fade every part alike. */
    setOpacity(amount: number) {
      if (amount === shown) return;
      shown = amount;
      for (const [material, full] of fading) material.opacity = full * amount;
    },
    dispose() {
      for (const part of [...parts, backing]) part.geometry.dispose();
      for (const material of [...materials, backing.material]) material.dispose();
      caption.dispose();
    },
  };
}

/** A fixed floor station leaves the visitor's view clear while exploring. */
export function createXRControls({ renderer, camera, rig, world, messages, origin, originYaw = 0, exitAvailable, actionLabel, actionPosition, onAction, onSelect, beforeSelect, onBack }: {
  renderer: WebGLRenderer; camera: Camera; rig: Group; world: Object3D; messages: Messages;
  origin: [number, number, number]; originYaw?: number; exitAvailable?: () => boolean;
  actionLabel?: () => string | null; actionPosition?: () => [number, number, number] | null;
  onAction?: () => void; onSelect?: (ray: Raycaster) => void;
  beforeSelect?: (ray: Raycaster) => boolean; onBack?: () => boolean;
}) {
  const station = new Group();
  station.name = 'xr-exit-station';
  world.add(station);
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = glowCanvas.height = 128;
  const ctx = glowCanvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 25, 64, 64, 64);
  // Site blue: a white aura vanished against the light floor.
  gradient.addColorStop(0, '#015caa00'); gradient.addColorStop(.4, '#015caa99'); gradient.addColorStop(1, '#015caa00');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
  const glowTexture = new CanvasTexture(glowCanvas);
  const glow = new Mesh(new PlaneGeometry(1.8, 1.8), new MeshBasicMaterial({ map: glowTexture, transparent: true, depthWrite: false, side: DoubleSide }));
  glow.rotation.x = -Math.PI / 2; glow.position.y = .018;
  const ring = new Mesh(new RingGeometry(.55, .59, 64), new MeshBasicMaterial({ color: '#015caa', side: DoubleSide, transparent: true, opacity: .9, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .025;
  const action = label(), exit = label();
  exit.sprite.name = 'xr-exit-button';
  exit.sprite.scale.set(.65, .122, 1);
  exit.sprite.position.set(0, 1, -1);
  exit.set(messages.exitVR);
  action.sprite.name = 'xr-video-action';
  action.sprite.scale.set(.9, .17, 1);
  world.add(action.sprite);
  const sign = exitBeacon(messages.exitVR);
  sign.beacon.position.y = 1.8;
  sign.beacon.scale.setScalar(1.5);
  station.add(glow, ring, exit.sprite, sign.beacon);
  station.visible = action.sprite.visible = exit.sprite.visible = false;
  let departed = false;
  const head = new Vector3();
  const ray = new Raycaster();
  const pressed = new Set<string>();
  const avatars = createXRAvatars(renderer, rig);
  const end = () => { void renderer.xr.getSession()?.end().catch(() => {}); };
  /** Points the shared raycaster along a controller's beam. */
  const aim = (controller: Group) => {
    controller.updateWorldMatrix(true, false);
    action.sprite.updateWorldMatrix(true, false);
    exit.sprite.updateWorldMatrix(true, false);
    ray.camera = renderer.xr.getCamera();
    ray.ray.origin.setFromMatrixPosition(controller.matrixWorld);
    ray.ray.direction.set(0, 0, -1).transformDirection(controller.matrixWorld);
  };
  const controllers = [0, 1].map((index) => {
    const controller = renderer.xr.getController(index);
    const beam = new Line(new BufferGeometry().setFromPoints([new Vector3(), new Vector3(0, 0, -8)]), new LineBasicMaterial({ color: '#66d9ff', depthTest: false, depthWrite: false, transparent: true }));
    // Transparent so it is drawn after the playlist's dimming sphere and keeps its brightness.
    beam.renderOrder = 1001;
    controller.add(beam); rig.add(controller);
    const select = () => {
      if (!renderer.xr.isPresenting) return;
      aim(controller);
      if (beforeSelect?.(ray)) return;
      const targets = [];
      if (station.visible && exit.sprite.visible) targets.push(exit.sprite);
      if (action.sprite.visible) targets.push(action.sprite);
      const hit = ray.intersectObjects(targets)[0];
      if (hit?.object === exit.sprite) end();
      else if (hit?.object === action.sprite) onAction?.();
      else onSelect?.(ray);
    };
    controller.addEventListener('select', select);
    return { controller, beam, select };
  });
  return {
    start() {
      station.position.set(...origin);
      station.rotation.y = originYaw;
      exit.sprite.visible = false;
      pressed.clear();
    },
    update() {
      const session = renderer.xr.getSession();
      const active = renderer.xr.isPresenting;
      const available = exitAvailable?.() ?? true;
      station.visible = active && available;
      if (!active || !session) {
        action.sprite.visible = exit.sprite.visible = false;
        pressed.clear();
        return;
      }
      avatars.update();
      camera.getWorldPosition(head);
      const distance = Math.hypot(head.x - station.position.x, head.z - station.position.z);
      if (!available || distance > .95) departed = true;
      exit.sprite.visible = available && departed && distance < .75;
      // Away from the station the sign shows the way back; walking onto it, the sign fades out
      // (fully shown from 1.5 m, gone at .75 m) and the exit button takes over.
      const fade = Math.min(1, Math.max(0, (distance - .75) / (1.5 - .75)));
      sign.setOpacity(fade);
      sign.beacon.visible = available && fade > 0;
      if (sign.beacon.visible) {
        sign.beacon.rotation.y = Math.atan2(head.x - station.position.x, head.z - station.position.z) - station.rotation.y;
        sign.beacon.position.y = 1.8 + Math.sin(performance.now() / 600) * .04;
      }
      const text = actionLabel?.(), position = actionPosition?.();
      action.sprite.visible = !!text && !!position;
      if (text && position) { action.set(text); action.sprite.position.set(...position); }
      for (const source of session.inputSources) {
        for (const index of [4, 5]) {
          const key = `${source.handedness}:${index}`;
          const down = !!source.gamepad?.buttons[index]?.pressed;
          if (down && !pressed.has(key)) {
            pressed.add(key);
            if (index === 5) { if (!onBack?.()) end(); }
            else onAction?.();
          } else if (!down) pressed.delete(key);
        }
      }
    },
    dispose() {
      for (const { controller, beam, select } of controllers) {
        controller.removeEventListener('select', select);
        beam.removeFromParent(); controller.removeFromParent();
        beam.geometry.dispose(); beam.material.dispose();
      }
      avatars.dispose();
      station.removeFromParent(); action.sprite.removeFromParent();
      glow.geometry.dispose(); glow.material.dispose(); glowTexture.dispose();
      ring.geometry.dispose(); ring.material.dispose();
      action.dispose(); exit.dispose(); sign.dispose();
    },
  };
}
