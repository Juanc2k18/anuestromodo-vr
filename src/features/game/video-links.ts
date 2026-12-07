import { BoxGeometry, CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Object3D } from 'three';
import { hasVideo, VIDEO_PENDIENTE, type Messages, type VideoLink } from '../viewer-shared';

/** Where the visitor stands to open the video: 1.4 m in front of the frame. */
export function linkSpot(link: VideoLink) {
  const [x, , z] = link.screen.position;
  const { rotationY } = link.screen;
  return { x: x + Math.sin(rotationY) * 1.4, z: z + Math.cos(rotationY) * 1.4 };
}

function drawPoster(canvas: HTMLCanvasElement, link: VideoLink, messages: Messages, image?: HTMLImageElement) {
  const ctx = canvas.getContext('2d')!;
  const { width: W, height: H } = canvas;
  const background = ctx.createLinearGradient(0, 0, W, H);
  background.addColorStop(0, '#01437d'); background.addColorStop(1, '#015caa');
  ctx.fillStyle = background; ctx.fillRect(0, 0, W, H);
  if (image) {
    let sx = 0, sy = 0;
    const sw = image.naturalWidth, sh = image.naturalHeight;
    // Cover the frame without stretching the photo.
    const scale = Math.max(W / sw, H / sh);
    const cw = W / scale, ch = H / scale;
    sx += (sw - cw) / 2; sy += (sh - ch) / 2;
    ctx.drawImage(image, sx, sy, cw, ch, 0, 0, W, H);
  }
  const shade = ctx.createLinearGradient(0, H * .45, 0, H);
  shade.addColorStop(0, '#00234700'); shade.addColorStop(1, '#002347ee');
  ctx.fillStyle = shade; ctx.fillRect(0, 0, W, H);
  {
    // The 360° badge: a ring with "360°".
    ctx.fillStyle = '#002347cc'; ctx.strokeStyle = '#f8b831'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.arc(W / 2, H / 2 - 45, 105, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2 - 45, 150, 42, -.25, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.font = 'bold 64px sans-serif';
    ctx.fillText('360°', W / 2, H / 2 - 22);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8b831'; ctx.font = 'bold 40px sans-serif';
  ctx.fillText(messages.vr360Badge, 56, H - 150, W - 112);
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 72px sans-serif';
  ctx.fillText(link.title, 56, H - 76, W - 112);
  ctx.fillStyle = '#d6e8f8'; ctx.font = '36px sans-serif';
  ctx.fillText(hasVideo(link) ? messages.vr360Near : VIDEO_PENDIENTE, 56, H - 28, W - 112);
}

/** Framed photos on the museum walls; each one opens a 360° video. */
export function createVideoLinks(scene: Object3D, links: VideoLink[], floorY: number, messages: Messages, redraw: () => void) {
  const frameGeometry = new BoxGeometry(1, 1, .06);
  const frameMaterial = new MeshBasicMaterial({ color: '#4fd8f5' });
  const disposers: (() => void)[] = [];
  const screens = links.map((link, index) => {
    const { position: [x, y, z], rotationY, width, height } = link.screen;
    const group = new Group();
    group.name = `video-link-${index + 1}`;
    group.position.set(x, floorY + y, z);
    group.rotation.y = rotationY;
    const frame = new Mesh(frameGeometry, frameMaterial);
    frame.scale.set(width + .16, height + .16, 1);
    frame.position.z = -.035;
    const canvas = document.createElement('canvas');
    canvas.width = 1280; canvas.height = 720;
    drawPoster(canvas, link, messages);
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = 4;
    const geometry = new PlaneGeometry(width, height);
    const material = new MeshBasicMaterial({ map: texture, toneMapped: false });
    group.add(frame, new Mesh(geometry, material));
    scene.add(group);

    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => { drawPoster(canvas, link, messages, image); texture.needsUpdate = true; redraw(); };
    image.src = link.image;
    disposers.push(() => { image.onload = null; texture.dispose(); geometry.dispose(); material.dispose(); group.removeFromParent(); });
    return group;
  });
  return {
    screens,
    dispose() {
      for (const dispose of disposers) dispose();
      frameGeometry.dispose(); frameMaterial.dispose();
    },
  };
}
