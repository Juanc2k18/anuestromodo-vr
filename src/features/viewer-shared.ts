import type { Messages } from '../i18n';
export type { Messages };
export interface VideoLink {
  title: string;
  /** Equirectangular MP4: file name under PUBLIC_VIDEO_BASE, a full https URL, or VIDEO_PENDIENTE. */
  video: string;
  /** Local photo (/images/...) shown on the wall. */
  image: string;
  /** Wall frame in meters: [x, height of its center above the floor, z]; rotationY in radians. */
  screen: { position: [number, number, number]; rotationY: number; width: number; height: number };
}
export interface RoomConfig {
  spawn: [number, number];
  model: string | null;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  videoLinks?: VideoLink[];
}
export type ViewerConfig = { kind: 'game'; data: RoomConfig };

/** Texto que va en «video» mientras no hay enlace (src/content/rooms/prototype.json). */
export const VIDEO_PENDIENTE = 'Colocar enlace del video';
/** El marco ya tiene un video 360° que se puede reproducir. */
export const hasVideo = (link: VideoLink) => link.video !== VIDEO_PENDIENTE;
