import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Object3D, type Raycaster } from 'three';
import type { Messages } from '../viewer-shared';
import { formatVideoTime, VIDEO_CONTROLS_TIMEOUT, VIDEO_SKIP, type VideoPlayer } from './video-player';

/** A single world-space panel for the controller and hand target rays. */
export function createXRVideoControls(world: Object3D, t: Messages, leave: () => void, exitLabel: () => string = () => t.vr360Exit) {
  const canvas = document.createElement('canvas');
  const width = canvas.width = 1024, height = canvas.height = 350;
  const ctx = canvas.getContext('2d')!;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const panel = new Mesh(new PlaneGeometry(1.22, 1.22 * height / width),
    new MeshBasicMaterial({ map: texture, depthTest: false, depthWrite: false, toneMapped: false }));
  panel.name = 'xr-video-controls';
  panel.renderOrder = 1001;
  panel.visible = false;
  world.add(panel);

  const timeline = { left: 48, right: 976, top: 239, bottom: 321 };
  let until = 0;
  let last = '';
  function hide() {
    until = 0;
    panel.visible = false;
  }
  function button(label: string, x: number, y: number, w: number, h: number) {
    ctx.fillStyle = '#01437d'; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = '#78cce8'; ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = '#fff'; ctx.fillText(label, x + w / 2, y + h / 2, w - 16);
  }
  function draw(player: VideoPlayer) {
    const { video, duration } = player;
    const time = formatVideoTime(video.currentTime), total = formatVideoTime(duration);
    const exit = exitLabel();
    const key = `${time}/${total}/${video.paused}/${exit}`;
    if (key === last) return;
    last = key;
    ctx.fillStyle = '#002347'; ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#f8b831'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, width - 4, height - 4);
    ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    button(t.videoRestart, 28, 26, 230, 72);
    button('−10 s', 274, 26, 145, 72);
    button(video.paused ? t.videoResume : t.videoPause, 435, 26, 284, 72);
    button('+10 s', 735, 26, 261, 72);
    button(exit, 267, 132, 490, 86);
    ctx.fillStyle = '#fff'; ctx.fillText(`${time} / ${total}`, width / 2, 255);
    const fill = duration ? video.currentTime / duration : 0;
    ctx.fillStyle = '#436581'; ctx.fillRect(timeline.left, 280, timeline.right - timeline.left, 15);
    ctx.fillStyle = '#f8b831'; ctx.fillRect(timeline.left, 280, fill * (timeline.right - timeline.left), 15);
    ctx.beginPath(); ctx.arc(timeline.left + fill * (timeline.right - timeline.left), 287, 11, 0, 2 * Math.PI); ctx.fill();
    texture.needsUpdate = true;
  }

  return {
    update(player: VideoPlayer | undefined) {
      if (!player || performance.now() >= until) { hide(); return; }
      draw(player);
    },
    select(ray: Raycaster, player: VideoPlayer) {
      const hit = panel.visible && performance.now() < until ? ray.intersectObject(panel)[0]?.uv : undefined;
      if (!hit) {
        panel.position.copy(ray.ray.origin).addScaledVector(ray.ray.direction, 1.4);
        panel.lookAt(ray.ray.origin);
        panel.updateWorldMatrix(true, false);
        panel.visible = true;
      } else {
        const x = hit.x * width, y = (1 - hit.y) * height;
        if (y >= 132 && y <= 218 && x >= 267 && x <= 757) { hide(); leave(); return; }
        if (y >= 26 && y <= 98) {
          if (x >= 28 && x <= 258) player.restart();
          else if (x >= 274 && x <= 419) player.skip(-VIDEO_SKIP);
          else if (x >= 435 && x <= 719) player.toggle();
          else if (x >= 735 && x <= 996) player.skip(VIDEO_SKIP);
        }
        if (y >= timeline.top && y <= timeline.bottom && x >= timeline.left && x <= timeline.right && player.duration) {
          player.seek(player.duration * (x - timeline.left) / (timeline.right - timeline.left));
        }
      }
      until = performance.now() + VIDEO_CONTROLS_TIMEOUT;
      draw(player);
    },
    hide,
    dispose() {
      panel.removeFromParent();
      panel.geometry.dispose();
      panel.material.dispose();
      texture.dispose();
    },
  };
}
