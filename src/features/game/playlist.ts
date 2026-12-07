import {
  BackSide, Box3, CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SphereGeometry, SRGBColorSpace, Vector3,
  type Camera, type Object3D, type Raycaster,
} from 'three';
import type { Messages, VideoLink } from '../viewer-shared';

/**
 * «Playlist» en el centro de la Sala de murales, como en la app de Quest (jc sandbox, PlaylistSala):
 * portada («Playlist» + Entrar) → lista de los tres videos 360° (la sala se atenúa) → video 360° en bucle.
 * Atrás: del video a la lista y de la lista a la portada; nunca saca de la sala.
 */
export type PlaylistPhase = 'cover' | 'list' | 'playing';

/** Lo que hace «Atrás» (B / Y, Esc o el botón) en cada fase. */
export type PlaylistBack = 'leave-video' | 'to-cover' | 'none';

/** Botón «Atrás» de la lista; los videos son 0..n-1 y «Entrar» es 0 en la portada. */
export const PLAYLIST_BACK = 100;

/** Estado puro, sin Three.js (igual que EstadoPlaylist en Unity). */
export function createPlaylistState(count: number) {
  let phase: PlaylistPhase = 'cover';
  let video = -1;
  return {
    get phase() { return phase; },
    get video() { return video; },
    enter() { if (phase !== 'cover') return false; phase = 'list'; return true; },
    choose(index: number) {
      if (phase !== 'list' || !Number.isInteger(index) || index < 0 || index >= count) return false;
      phase = 'playing'; video = index; return true;
    },
    /** El video se cerró (Atrás, «Volver», o no se pudo cargar): de vuelta a la lista. */
    leftVideo() { if (phase !== 'playing') return false; phase = 'list'; return true; },
    toCover() { if (phase !== 'list') return false; phase = 'cover'; return true; },
    back(): PlaylistBack {
      if (phase === 'playing') return 'leave-video';
      if (phase === 'list') { phase = 'cover'; return 'to-cover'; }
      return 'none';
    },
  };
}

/** Altura del centro del panel, su inclinación hacia la cabeza y hasta dónde se puede apuntar (m). */
export const PLAYLIST_HEIGHT = 1.15;
const TILT = 12 * Math.PI / 180;
export const PLAYLIST_REACH = 4;
const DIM_OPACITY = .85;

// Medidas del panel de Unity (m, coordenadas locales del panel).
const BUTTON = { w: .7, h: .12 };
const COVER = { w: .82, h: .52, title: .14, enter: -.03, help: -.175 };
const LIST = { w: .82, h: 1.02, title: .40, videos: [.22, .07, -.08], back: -.27, help: -.425 };
const PX = 1200; // píxeles por metro del lienzo

const COLORS = { panel: '#111317', button: '#262c36', hover: '#1f70d9', border: '#1f70d9', amber: '#ffd278', help: '#b9bec8' };

/** El centro del círculo del logo en el suelo (la alfombra «Rug» del GLB); sin ella, el centro de la sala. */
export function playlistCenter(model: Object3D | undefined, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }) {
  const rug = model?.getObjectByName('Rug');
  if (rug) {
    const center = new Box3().setFromObject(rug).getCenter(new Vector3());
    return { x: center.x, z: center.z };
  }
  return { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 };
}

export function createPlaylist(world: Object3D, { links, center, floorY, messages: t }: {
  links: VideoLink[]; center: { x: number; z: number }; floorY: number; messages: Messages;
}) {
  const state = createPlaylistState(links.length);
  const root = new Group();
  root.name = 'playlist';
  // Mira a la entrada (+Z, donde aparece el visitante) e inclinado 12° hacia arriba.
  root.position.set(center.x, floorY + PLAYLIST_HEIGHT, center.z);
  root.rotation.x = -TILT;
  world.add(root);

  function face(name: string, size: { w: number; h: number }) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(size.w * PX); canvas.height = Math.round(size.h * PX);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    // Transparente y después de la esfera de atenuación: así conserva su brillo con la sala oscurecida.
    const mesh = new Mesh(new PlaneGeometry(size.w, size.h), new MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    mesh.name = name;
    mesh.renderOrder = 960;
    root.add(mesh);
    return { mesh, canvas, texture, size };
  }
  const cover = face('playlist-cover', COVER);
  const list = face('playlist-list', LIST);

  // Esfera oscura alrededor de la cabeza: atenúa todo lo dibujado antes (la sala), no el panel.
  const dim = new Mesh(new SphereGeometry(.35, 24, 16), new MeshBasicMaterial({
    color: '#000', transparent: true, opacity: DIM_OPACITY, side: BackSide, depthTest: false, depthWrite: false,
  }));
  dim.name = 'playlist-dim';
  dim.renderOrder = 950;
  dim.frustumCulled = false;
  dim.visible = false;
  world.add(dim);

  let hover = -1;
  let vr = false;
  let drawn = '';

  function draw() {
    const key = `${state.phase}/${hover}/${vr}`;
    if (key === drawn) return;
    drawn = key;
    const target = state.phase === 'cover' ? cover : list;
    const { canvas, size } = target;
    const ctx = canvas.getContext('2d')!;
    const { width: W, height: H } = canvas;
    const y = (meters: number) => (size.h / 2 - meters) * PX;
    ctx.fillStyle = COLORS.border; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = COLORS.panel; ctx.fillRect(12, 12, W - 24, H - 24);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = (text: string, at: number, font: string, color = '#fff') => {
      ctx.font = font; ctx.fillStyle = color; ctx.fillText(text, W / 2, y(at), BUTTON.w * PX - 40);
    };
    const button = (text: string, at: number, index: number, color = '#fff') => {
      const bw = BUTTON.w * PX, bh = BUTTON.h * PX, x0 = (W - bw) / 2, y0 = y(at) - bh / 2;
      if (hover === index) { ctx.fillStyle = COLORS.hover; ctx.fillRect(x0 - 15, y0 - 15, bw + 30, bh + 30); }
      ctx.fillStyle = COLORS.button; ctx.fillRect(x0, y0, bw, bh);
      label(text, at, 'bold 62px sans-serif', color);
    };
    label('Playlist', state.phase === 'cover' ? COVER.title : LIST.title, 'bold 110px sans-serif');
    if (state.phase === 'cover') {
      button(t.playlistEnter, COVER.enter, 0);
      label(vr ? t.playlistHelpVr : t.playlistHelp, COVER.help, '36px sans-serif', COLORS.help);
    } else {
      links.forEach((link, index) => button(link.title, LIST.videos[index], index));
      button(t.playlistBack, LIST.back, PLAYLIST_BACK, COLORS.amber);
      label(vr ? t.playlistListHelpVr : t.playlistListHelp, LIST.help, '36px sans-serif', COLORS.help);
    }
    target.texture.needsUpdate = true;
  }

  const local = new Vector3();
  const head = new Vector3();
  /** El botón bajo el rayo (o -1); `onPanel` dice si el rayo toca el panel aunque no sea un botón. */
  function aim(ray: Raycaster) {
    if (state.phase === 'playing' || !root.visible) return { onPanel: false, index: -1 };
    const target = state.phase === 'cover' ? cover : list;
    root.updateWorldMatrix(true, true);
    const hit = ray.intersectObject(target.mesh, false)[0];
    if (!hit || hit.distance > PLAYLIST_REACH) return { onPanel: false, index: -1 };
    target.mesh.worldToLocal(local.copy(hit.point));
    const inside = (at: number) => Math.abs(local.x) <= BUTTON.w / 2 && Math.abs(local.y - at) <= BUTTON.h / 2;
    if (state.phase === 'cover') return { onPanel: true, index: inside(COVER.enter) ? 0 : -1 };
    const video = LIST.videos.findIndex((at, index) => index < links.length && inside(at));
    if (video >= 0) return { onPanel: true, index: video };
    return { onPanel: true, index: inside(LIST.back) ? PLAYLIST_BACK : -1 };
  }

  function show() {
    cover.mesh.visible = state.phase === 'cover';
    list.mesh.visible = state.phase !== 'cover';
    root.visible = state.phase !== 'playing';
    if (state.phase === 'playing') hover = -1;
    draw();
  }
  show();

  return {
    root,
    state,
    get hover() { return hover; },
    aim,
    setHover(index: number) { if (index === hover) return false; hover = index; draw(); return true; },
    setVR(value: boolean) { if (vr !== value) { vr = value; draw(); } },
    /** Vuelve a dibujar el panel tras un cambio de fase. */
    refresh() { hover = -1; show(); },
    /**
     * Sigue la cabeza; la sala se atenúa solo en la lista. Con cualquier video 360° abierto (también uno de los
     * marcos de la pared) el panel y la atenuación se ocultan: si no, se dibujarían encima de la esfera del video.
     */
    update(camera: Camera, videoOpen: boolean) {
      root.visible = state.phase !== 'playing' && !videoOpen;
      dim.visible = state.phase === 'list' && !videoOpen;
      if (dim.visible) dim.position.copy(camera.getWorldPosition(head));
    },
    distanceTo(x: number, z: number) { return Math.hypot(x - root.position.x, z - root.position.z); },
    dispose() {
      root.removeFromParent(); dim.removeFromParent();
      for (const { mesh, texture } of [cover, list]) { mesh.geometry.dispose(); mesh.material.dispose(); texture.dispose(); }
      dim.geometry.dispose(); dim.material.dispose();
    },
  };
}

export type Playlist = ReturnType<typeof createPlaylist>;
