import { Mesh, MeshBasicMaterial, SphereGeometry, SRGBColorSpace, Vector3, VideoTexture, type Camera, type Object3D } from 'three';
import { createVideoPlayer } from './video-player';
import type { VideoLink } from '../viewer-shared';

// Where the MP4 files live: PUBLIC_VIDEO_BASE (an https folder) or public/videos by default.
const VIDEO_BASE: string = import.meta.env.PUBLIC_VIDEO_BASE ?? '/videos/';
export const sphereVideoUrl = (link: VideoLink) => new URL(link.video, new URL(VIDEO_BASE, location.href)).href;

/**
 * A 360° video around the visitor. Unlike YouTube, a self-hosted file can be a WebGL texture,
 * so it also shows inside immersive VR. The sphere follows the head (no parallax) and is drawn
 * last without depth test, so it covers the whole museum while it is open.
 */
export function createVideoSphere(scene: Object3D) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous';
  video.playsInline = true;
  video.loop = true;
  video.preload = 'none';
  const texture = new VideoTexture(video);
  texture.colorSpace = SRGBColorSpace;
  const geometry = new SphereGeometry(30, 64, 32);
  // Seen from inside: flip it so the picture is not mirrored.
  geometry.scale(-1, 1, 1);
  const material = new MeshBasicMaterial({ map: texture, depthTest: false, depthWrite: false, toneMapped: false });
  const mesh = new Mesh(geometry, material);
  mesh.name = 'video-sphere';
  mesh.renderOrder = 1000;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  const head = new Vector3();
  let current: VideoLink | null = null;
  const player = createVideoPlayer(video);

  return {
    video, player,
    get link() { return current; },
    /** Must run inside a click, key or XR select so the browser lets the sound play. */
    open(link: VideoLink, yaw: number) {
      const src = sphereVideoUrl(link);
      if (video.src !== src) video.src = src;
      current = link;
      // The middle of the video faces where the visitor was looking.
      mesh.rotation.y = yaw - Math.PI / 2;
      mesh.visible = true;
      return player.open();
    },
    setPresence(state: XRVisibilityState) {
      if (current) player.setPresence(state);
    },
    close() {
      current = null;
      mesh.visible = false;
      player.close();
    },
    update(camera: Camera) {
      if (mesh.visible) mesh.position.copy(camera.getWorldPosition(head));
    },
    dispose() {
      video.pause(); video.removeAttribute('src'); video.load();
      texture.dispose(); geometry.dispose(); material.dispose(); mesh.removeFromParent();
    },
  };
}

export type VideoSphere = ReturnType<typeof createVideoSphere>;
