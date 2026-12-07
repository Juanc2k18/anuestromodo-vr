import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react';
import { Euler, Group, MathUtils, Quaternion, Raycaster, Vector2, Vector3, type Camera } from 'three';
import { hasVideo, VIDEO_PENDIENTE, type Messages, type RoomConfig, type VideoLink } from '../viewer-shared';
import { EYE_HEIGHT, fallbackRoom, loadRoom, type Room } from './room';
import { blocksPlayer, PLAYER_RADIUS } from './room-geometry';
import { useFullscreen, useToast, ViewerTools } from '../immersive';
import { useWebXR } from '../webxr';
import { createXRControls, xrInputs, xrSmoothTurn } from '../xr-controls';
import { createVideoLinks, linkSpot } from './video-links';
import { createVideoSphere, type VideoSphere } from './video-sphere';
import { VIDEO_SKIP, type VideoPlayer } from './video-player';
import VideoPlayerControls from './VideoPlayerControls';
import { createXRVideoControls } from './xr-video-controls';
import { createPlaylist, PLAYLIST_BACK, PLAYLIST_REACH, playlistCenter, type Playlist, type PlaylistPhase } from './playlist';
import './game.css';

const controls = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyD: [1, 0], ArrowRight: [1, 0],
} as const;
type Control = keyof typeof controls;
const STICK_RADIUS = 42;
const STICK_DEAD_ZONE = 7;
const TOUCH_LOOK = .006;
const MOUSE_LOOK = .004;
// Shortest walk for one key tap (about 30 cm at walking speed).
const MIN_KEY_STEP = 170;
const rotation: [number, number, number] = [0, 0, 0];
const noRaycastEvents = () => ({ enabled: false, priority: 0 });
// With a mouse, a click captures it and moving it turns the view, as in the 360 tour.
const canCapture = () => matchMedia('(pointer: fine)').matches && 'requestPointerLock' in Element.prototype;

function Box({ position, size, color }: { position: [number, number, number]; size: [number, number, number]; color: string }) {
  return <mesh position={position}><boxGeometry args={size} /><meshLambertMaterial color={color} /></mesh>;
}

function PrimitiveRoom({ bounds: { minX, maxX, minZ, maxZ } }: { bounds: Room['bounds'] }) {
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const centerX = (minX + maxX) / 2;
  const centerZ = (minZ + maxZ) / 2;

  return <>
    <Box position={[centerX, -.1, centerZ]} size={[width + .4, .2, depth + .4]} color="#2d4a66" />
    <gridHelper position={[centerX, .002, centerZ]} args={[1, 12, '#1f4f7f', '#1f4f7f']} scale={[width, 1, depth]} />
    {[minX - .1, maxX + .1].map((x) => <group key={x}>
      <Box position={[x, 1.8, centerZ]} size={[.2, 3.6, depth + .4]} color="#0b2d52" />
      <Box position={[x, 2.55, centerZ]} size={[.24, .05, depth]} color="#66d9ff" />
    </group>)}
    {[minZ - .1, maxZ + .1].map((z) => <group key={z}>
      <Box position={[centerX, 1.8, z]} size={[width, 3.6, .2]} color="#0b2d52" />
      <Box position={[centerX, 2.55, z]} size={[width, .05, .24]} color="#66d9ff" />
    </group>)}
  </>;
}

/** The wall photos that open a 360° video. */
function VideoScreens({ links, messages, floorY }: { links: VideoLink[]; messages: Messages; floorY: number }) {
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => createVideoLinks(scene, links, floorY, messages, invalidate).dispose, [scene, links, floorY, messages, invalidate]);
  return null;
}

/**
 * The «Playlist» panel over the floor logo (see playlist.ts). Outside VR, the middle of the view (the mouse sight or
 * the gaze) highlights its buttons; in VR the controllers do it (QuestRig).
 */
function PlaylistHost({ handle, links, room, messages, aimFromCenter, videoOpen, onHover }: {
  handle: RefObject<Playlist | null>; links: VideoLink[]; room: Room; messages: Messages;
  aimFromCenter: () => boolean; videoOpen: () => boolean; onHover: (index: number) => void;
}) {
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const hover = useRef(onHover); hover.current = onHover;
  useEffect(() => {
    const playlist = createPlaylist(scene, {
      links, center: playlistCenter(room.model, room.bounds), floorY: room.spawn[1] - EYE_HEIGHT, messages,
    });
    handle.current = playlist;
    invalidate();
    return () => { handle.current = null; playlist.dispose(); };
  }, [scene, links, room, messages, handle, invalidate]);
  const ray = useMemo(() => new Raycaster(), []);
  const middle = useMemo(() => new Vector2(), []);
  useFrame(({ camera, gl }) => {
    const playlist = handle.current;
    if (!playlist) return;
    playlist.update(camera, videoOpen());
    playlist.setVR(gl.xr.isPresenting);
    if (gl.xr.isPresenting) return;
    let index = -1;
    if (aimFromCenter()) { ray.setFromCamera(middle, camera); index = playlist.aim(ray).index; }
    if (playlist.setHover(index)) { hover.current(index); invalidate(); }
  }, -1);
  return null;
}

/** Holds the 360° video sphere and keeps it centered on the visitor's head. */
function VideoSphereHost({ handle }: { handle: RefObject<VideoSphere | null> }) {
  const scene = useThree((state) => state.scene);
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    const sphere = createVideoSphere(scene);
    handle.current = sphere;
    return () => { handle.current = null; sphere.dispose(); };
  }, [scene, handle]);
  // Outside VR, leaving the tab restarts the video once the visitor is back. In VR the Quest hides the
  // 2D page while immersive, so the video keeps playing (taking the headset off does not pause it).
  useEffect(() => {
    let timer = 0;
    const state = (): XRVisibilityState => !gl.xr.isPresenting && document.hidden ? 'hidden' : 'visible';
    const apply = () => handle.current?.setPresence(state());
    const check = () => {
      clearTimeout(timer);
      if (state() === 'visible') apply();
      else timer = window.setTimeout(apply, 1000);
    };
    gl.xr.addEventListener('sessionstart', check); gl.xr.addEventListener('sessionend', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      gl.xr.removeEventListener('sessionstart', check); gl.xr.removeEventListener('sessionend', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [gl, handle]);
  useFrame(({ camera }) => handle.current?.update(camera), -1);
  return null;
}

// A video photo invites the visitor from this distance.
const LINK_NEAR = 2.6;

interface Input {
  keys: Set<Control>;
  touchX: number;
  touchZ: number;
  yaw: number;
  pitch: number;
  paused: boolean;
  /** Inside a 360° video: the visitor can look around but not walk. */
  still: boolean;
}

function Walk({ input, room, onLowQuality, links, onNearLink, playlist, onNearPlaylist }: {
  input: RefObject<Input>;
  room: Room;
  onLowQuality: () => void;
  links: { x: number; z: number }[];
  onNearLink: (index: number | null) => void;
  playlist: RefObject<Playlist | null>;
  onNearPlaylist: (near: boolean) => void;
}) {
  const lastPlaylist = useRef(false);
  const lastLink = useRef<number | null>(null);
  const headsetPosition = useMemo(() => new Vector3(), []);
  const headingQuaternion = useMemo(() => new Quaternion(), []);
  const headingEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), []);
  const previousFrame = useRef(0);
  const slowSince = useRef(0);
  const lowQuality = useRef(false);
  const reduceMotion = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)'), []);

  useFrame(({ camera, gl, invalidate }, delta) => {
    const player = gl.xr.isPresenting ? camera.parent! : camera;
    const { keys, touchX, touchZ, yaw, pitch, paused, still } = input.current;
    const obscured = gl.xr.isPresenting ? gl.xr.getSession()?.visibilityState !== 'visible' : document.hidden;
    if (paused || obscured) {
      previousFrame.current = 0;
      slowSince.current = 0;
      return;
    }

    const now = performance.now();
    // The first frame after idling includes the time while the player stood still.
    const dt = previousFrame.current ? Math.min(delta, .05) : 1 / 60;
    const stillTurning = (angle: number, target: number) => Math.abs(angle - target) > .001;
    const calm = reduceMotion.matches;
    if (!gl.xr.isPresenting) {
      camera.rotation.order = 'YXZ';
      camera.rotation.y = calm || !stillTurning(camera.rotation.y, yaw) ? yaw : MathUtils.damp(camera.rotation.y, yaw, 16, dt);
      camera.rotation.x = calm || !stillTurning(camera.rotation.x, pitch) ? pitch : MathUtils.damp(camera.rotation.x, pitch, 16, dt);
    }

    let x = touchX;
    let z = touchZ;
    for (const key of keys) {
      x += controls[key][0];
      z += controls[key][1];
    }
    if (still) x = z = 0;

    const actor = gl.xr.isPresenting ? camera.getWorldPosition(headsetPosition) : camera.position;
    const { x: previousX, z: previousZ } = actor;
    if (x !== 0 || z !== 0) {
      const step = 1.8 * dt / Math.max(1, Math.hypot(x, z));
      const heading = gl.xr.isPresenting
        ? headingEuler.setFromQuaternion(camera.getWorldQuaternion(headingQuaternion), 'YXZ').y
        : camera.rotation.y;
      const { minX, maxX, minZ, maxZ } = room.bounds;
      const targetX = actor.x + (x * Math.cos(heading) + z * Math.sin(heading)) * step;
      const targetZ = actor.z + (z * Math.cos(heading) - x * Math.sin(heading)) * step;
      const nextX = MathUtils.clamp(targetX, minX + PLAYER_RADIUS, maxX - PLAYER_RADIUS);
      const nextZ = MathUtils.clamp(targetZ, minZ + PLAYER_RADIUS, maxZ - PLAYER_RADIUS);
      const blocked = (px: number, pz: number) => room.obstacles.some((box) => blocksPlayer(box, px, pz));
      if (!blocked(nextX, actor.z)) { player.position.x += nextX - actor.x; actor.x = nextX; }
      if (!blocked(actor.x, nextZ)) { player.position.z += nextZ - actor.z; actor.z = nextZ; }
    }

    let nearLink: number | null = null;
    let closest = LINK_NEAR ** 2;
    links.forEach(({ x: linkX, z: linkZ }, index) => {
      const distance = (actor.x - linkX) ** 2 + (actor.z - linkZ) ** 2;
      if (distance < closest) { closest = distance; nearLink = index; }
    });
    if (nearLink !== lastLink.current) {
      lastLink.current = nearLink;
      onNearLink(nearLink);
    }
    const nearPlaylist = !!playlist.current && playlist.current.distanceTo(actor.x, actor.z) <= PLAYLIST_REACH;
    if (nearPlaylist !== lastPlaylist.current) {
      lastPlaylist.current = nearPlaylist;
      onNearPlaylist(nearPlaylist);
    }

    const moved = actor.x !== previousX || actor.z !== previousZ;
    const active = moved || stillTurning(camera.rotation.y, yaw) || stillTurning(camera.rotation.x, pitch);
    if (active) {
      if (!lowQuality.current && previousFrame.current && now - previousFrame.current > 1000 / 32) {
        slowSince.current ||= previousFrame.current;
        if (now - slowSince.current >= 1600) {
          lowQuality.current = true;
          onLowQuality();
        }
      } else {
        slowSince.current = 0;
      }
      previousFrame.current = now;
      invalidate();
    } else {
      previousFrame.current = 0;
      slowSince.current = 0;
    }
  });

  return null;
}

/** The tracked camera rides a moving rig; the right stick turns around the head. */
function QuestRig({ input, room, messages, onReady, getLink, onOpenLink, onLeaveVideo, getPlayer, playlist, onPlaylist, onPlaylistBack, exitLabel }: {
  input: RefObject<Input>; room: Room; messages: Messages;
  onReady: (renderer: import('three').WebGLRenderer) => void;
  getLink: () => VideoLink | null; onOpenLink: (link: VideoLink) => void;
  /** Leaves the 360° video if the visitor is inside one; returns whether it did. */
  onLeaveVideo: () => boolean;
  getPlayer: () => VideoPlayer | undefined;
  playlist: RefObject<Playlist | null>;
  /** A playlist button was pressed (its index, or PLAYLIST_BACK). */
  onPlaylist: (index: number) => void;
  /** B / Y with the playlist list open: back to its cover; returns whether it did. */
  onPlaylistBack: () => boolean;
  exitLabel: () => string;
}) {
  const { gl, camera, scene, invalidate } = useThree();
  const pressPlaylist = useRef(onPlaylist), playlistBack = useRef(onPlaylistBack), exitText = useRef(exitLabel);
  pressPlaylist.current = onPlaylist; playlistBack.current = onPlaylistBack; exitText.current = exitLabel;
  const playlistHand = useRef(0);
  const pulseRef = useRef<(strength: number) => void>(() => {});
  const playlistRay = useMemo(() => new Raycaster(), []);
  const link = useRef(getLink), openLink = useRef(onOpenLink);
  link.current = getLink; openLink.current = onOpenLink;
  const leaveVideo = useRef(onLeaveVideo);
  leaveVideo.current = onLeaveVideo;
  const videoPlayer = useRef(getPlayer);
  videoPlayer.current = getPlayer;
  const xrControls = useRef<ReturnType<typeof createXRControls> | null>(null);
  const videoControls = useRef<ReturnType<typeof createXRVideoControls> | null>(null);
  useEffect(() => {
    const rig = new Group(); scene.add(rig);
    const parent = camera.parent;
    const position = new Vector3(), quaternion = new Quaternion();
    const read = () => {
      if (leaveVideo.current()) return;
      // The XR select counts as a user gesture, so the browser may open the new tab.
      const video = link.current();
      if (video) openLink.current(video);
    };
    const playerPanel = createXRVideoControls(scene, messages, () => leaveVideo.current(), () => exitText.current());
    videoControls.current = playerPanel;
    /** A short buzz on the controller that aims at the playlist, as in the Quest app. */
    function pulse(strength: number) {
      const source = gl.xr.getSession()?.inputSources[playlistHand.current];
      void source?.gamepad?.hapticActuators?.[0]?.pulse?.(strength, 40)?.catch?.(() => {});
    }
    pulseRef.current = pulse;
    const controls = createXRControls({
      renderer: gl, camera, rig, world: scene, messages,
      origin: [room.spawn[0], room.spawn[1] - EYE_HEIGHT, room.spawn[2]],
      // The station's glow and ring are transparent, so they would draw over the 360° video sphere.
      exitAvailable: () => !videoPlayer.current(),
      actionPosition: () => {
        if (videoPlayer.current()) return null;
        const video = link.current();
        if (!video) return null;
        const [x, , z] = video.screen.position, facing = video.screen.rotationY;
        return [x + Math.sin(facing) * .7, room.spawn[1] - EYE_HEIGHT + 1.15, z + Math.cos(facing) * .7];
      },
      actionLabel: () => {
        if (videoPlayer.current()) return null;
        const video = link.current();
        if (!video) return null;
        return `${video.title}\n${messages.vr360VrAction}`;
      },
      onAction: read,
      onSelect: read,
      beforeSelect: (ray) => {
        const aimed = !videoPlayer.current() ? playlist.current?.aim(ray) : undefined;
        if (aimed?.onPanel) {
          if (aimed.index >= 0) { pulse(.5); pressPlaylist.current(aimed.index); }
          return true;
        }
        const player = videoPlayer.current();
        if (!player) return false;
        playerPanel.select(ray, player);
        return true;
      },
      onBack: () => {
        if (leaveVideo.current()) return true;
        return playlistBack.current();
      },
    });
    xrControls.current = controls;
    const start = () => {
      rig.position.copy(camera.position); rig.rotation.y = input.current.yaw;
      rig.add(camera); camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0);
      input.current.keys.clear();
      controls.start(); invalidate();
    };
    const end = () => {
      playerPanel.hide();
      camera.getWorldPosition(position); camera.getWorldQuaternion(quaternion);
      input.current.yaw = new Euler().setFromQuaternion(quaternion, 'YXZ').y;
      (parent ?? scene).add(camera);
      camera.position.copy((parent ?? scene).worldToLocal(position));
      camera.rotation.set(0, input.current.yaw, 0, 'YXZ');
      input.current.touchX = input.current.touchZ = 0;
      invalidate();
    };
    gl.xr.addEventListener('sessionstart', start); gl.xr.addEventListener('sessionend', end);
    onReady(gl);
    return () => {
      gl.xr.removeEventListener('sessionstart', start); gl.xr.removeEventListener('sessionend', end);
      if (camera.parent === rig) end();
      controls.dispose(); playerPanel.dispose();
      xrControls.current = null; videoControls.current = null;
      scene.remove(rig);
    };
  }, [gl, camera, scene, input, invalidate, messages, onReady, room, playlist]);
  useFrame((_, delta) => {
    xrControls.current?.update();
    // Which playlist button a controller (or hand) points at: highlight it and buzz when it changes.
    const list = playlist.current;
    let index = -1;
    if (list && gl.xr.isPresenting && !videoPlayer.current()) {
      for (const hand of [0, 1]) {
        const controller = gl.xr.getController(hand);
        if (!controller.visible) continue;
        controller.updateWorldMatrix(true, false);
        playlistRay.ray.origin.setFromMatrixPosition(controller.matrixWorld);
        playlistRay.ray.direction.set(0, 0, -1).transformDirection(controller.matrixWorld);
        const hit = list.aim(playlistRay);
        if (!hit.onPanel) continue;
        if (index < 0) { index = hit.index; playlistHand.current = hand; }
      }
    }
    if (list?.setHover(index) && index >= 0) pulseRef.current(.15);
    const session = gl.xr.getSession();
    videoControls.current?.update(session?.visibilityState === 'visible' ? videoPlayer.current() : undefined);
    if (!session) return;
    if (session.visibilityState !== 'visible' || input.current.paused) {
      input.current.touchX = input.current.touchZ = 0;
      return;
    }
    const { move, turn } = xrInputs(session);
    input.current.touchX = move.x; input.current.touchZ = move.z;
    xrSmoothTurn(camera.parent as Group, camera, turn, delta);
  }, -2);
  return null;
}

interface PointerPosition {
  id: number;
  x: number;
  y: number;
  touch: boolean;
}

export default function Game({ config, messages: t, initialTouch, ready, failed }: {
  config: RoomConfig;
  messages: Messages;
  initialTouch: boolean;
  ready: () => void;
  failed: () => void;
}) {
  const fallback = useMemo(() => fallbackRoom(config), [config]);
  const [room, setRoom] = useState<Room | null>(config.model ? null : fallback);
  const [roomAttempt, setRoomAttempt] = useState(0);
  const [retryingRoom, setRetryingRoom] = useState(false);
  const [recoveredRoom, setRecoveredRoom] = useState<Room | null>(null);
  const [touch, setTouch] = useState(initialTouch);
  const [hidden, setHidden] = useState(document.hidden);
  const [lowQuality, setLowQuality] = useState(false);
  const input = useRef<Input>({ keys: new Set(), touchX: 0, touchZ: 0, yaw: 0, pitch: 0, paused: false, still: false });
  const pressedAt = useRef(new Map<Control, number>());
  const wake = useRef<() => void>(() => {});
  const viewport = useRef<HTMLDivElement>(null);
  const walkTouch = useRef<PointerPosition | null>(null);
  const look = useRef<PointerPosition | null>(null);
  const [stickCenter, setStickCenter] = useState<[number, number] | null>(null);
  const stickKnob = useRef<HTMLSpanElement>(null);
  const [toast, showToast] = useToast(4500);
  const xr = useWebXR(() => showToast(t.vrError));
  const fullscreen = useFullscreen(viewport);
  const [capture, setCapture] = useState(canCapture);
  const [locked, setLocked] = useState(false);
  const camera = useMemo(() => ({ fov: 65, position: room?.spawn, rotation, near: .08, far: 80 }), [room]);
  const links = useMemo(() => config.videoLinks ?? [], [config.videoLinks]);
  const spots = useMemo(() => links.map(linkSpot), [links]);
  const [nearLink, setNearLink] = useState<number | null>(null);
  const videoLink = nearLink === null ? null : links[nearLink];
  const sphere = useRef<VideoSphere | null>(null);
  const view = useRef<Camera | null>(null);
  const [inside, setInside] = useState<VideoLink | null>(null);
  // The «Playlist» in the middle of the room: the three 360° videos of the walls.
  const playlistLinks = useMemo(() => links.filter(hasVideo).slice(0, 3), [links]);
  const playlist = useRef<Playlist | null>(null);
  const [playlistPhase, setPlaylistPhase] = useState<PlaylistPhase>('cover');
  const [playlistHover, setPlaylistHover] = useState(-1);
  const [nearPlaylist, setNearPlaylist] = useState(false);
  const exitLabel = playlistPhase === 'playing' ? t.playlistReturn : t.vr360Exit;
  const playerMessages = useMemo(() => ({ ...t, vr360Exit: t.playlistReturn }), [t]);
  /** Puts the visitor inside the 360° video; must run inside a click, key or XR select for sound. */
  function enterVideo(link: VideoLink) {
    if (!sphere.current || !view.current) return;
    input.current.keys.clear();
    input.current.touchX = input.current.touchZ = 0;
    input.current.still = true;
    if (document.pointerLockElement === viewport.current) document.exitPointerLock();
    const yaw = new Euler().setFromQuaternion(view.current.getWorldQuaternion(new Quaternion()), 'YXZ').y;
    sphere.current.open(link, yaw).catch(() => {
      if (sphere.current?.link !== link) return;
      leaveVideo(); showToast(t.vr360Failed);
    });
    setInside(link);
    if (!xr.active) viewport.current?.focus({ preventScroll: true });
    wake.current();
  }

  function leaveVideo() {
    if (!sphere.current?.link) return false;
    sphere.current.close();
    input.current.still = false;
    setInside(null);
    // A playlist video goes back to the list (with the room dimmed), as in the Quest app.
    if (playlist.current?.state.leftVideo()) syncPlaylist();
    if (!xr.active) viewport.current?.focus({ preventScroll: true });
    wake.current();
    return true;
  }

  function syncPlaylist() {
    const current = playlist.current;
    if (!current) return;
    current.refresh();
    setPlaylistPhase(current.state.phase);
    setPlaylistHover(-1);
    wake.current();
  }

  /** A playlist button: «Entrar» (0) on the cover; a video (0..2) or «Atrás» (PLAYLIST_BACK) in the list. */
  function pressPlaylist(index: number) {
    const current = playlist.current;
    if (!current) return;
    const { state } = current;
    if (state.phase === 'cover') {
      if (index === 0) state.enter();
    } else if (index === PLAYLIST_BACK) state.toCover();
    else if (!sphere.current?.link && state.choose(index)) {
      syncPlaylist();
      // Must stay inside the click, key or XR select, so the video plays with sound.
      enterVideo(playlistLinks[index]);
      return;
    }
    syncPlaylist();
  }

  /** Atrás (B / Y, Esc): from the video to the list, from the list to the cover. */
  function playlistBack() {
    const current = playlist.current;
    if (!current) return false;
    const action = current.state.back();
    if (action === 'leave-video') return leaveVideo();
    if (action === 'to-cover') { syncPlaylist(); return true; }
    return false;
  }

  /** What the action button, Enter or the VR trigger does in front of a video frame. */
  function activateVideo(link: VideoLink) {
    if (hasVideo(link)) enterVideo(link); else showToast(VIDEO_PENDIENTE);
  }


  function stopWalkingTouch() {
    walkTouch.current = null;
    input.current.touchX = 0;
    input.current.touchZ = 0;
    setStickCenter(null);
    if (stickKnob.current) stickKnob.current.style.transform = '';
  }

  useEffect(() => {
    if (!config.model) return;
    const request = new AbortController();
    let loaded: Room | undefined;
    void loadRoom(config.model, fallback, request.signal, roomAttempt ? 'reload' : 'default').then((next) => {
      if (request.signal.aborted) {
        next.dispose?.();
        return;
      }
      loaded = next;
      if (roomAttempt) setRecoveredRoom(next);
      else setRoom(next);
    }).catch(() => {
      if (request.signal.aborted) return;
      setRoom(fallback);
      setRetryingRoom(false);
    });
    return () => {
      request.abort();
      loaded?.dispose?.();
    };
  }, [config.model, fallback, roomAttempt]);

  useEffect(() => {
    // Changing rooms recreates the camera rig. Defer the swap until the visitor is back in the room.
    if (!recoveredRoom || xr.active || xr.busy || fullscreen.active || inside) return;
    setRoom(recoveredRoom);
    setRecoveredRoom(null);
    setRetryingRoom(false);
  }, [recoveredRoom, xr.active, xr.busy, fullscreen.active, inside]);

  useEffect(() => {
    if (room) viewport.current?.focus({ preventScroll: true });
  }, [room]);

  useEffect(() => {
    function clear() {
      input.current.keys.clear();
      stopWalkingTouch();
      look.current = null;
    }

    function onVisibility() {
      if (document.hidden) clear();
      setHidden(document.hidden);
    }

    function onPointer(event: globalThis.PointerEvent) {
      const isTouch = event.pointerType === 'touch';
      setTouch(isTouch);
      if (!isTouch && walkTouch.current) stopWalkingTouch();
      if (!isTouch && look.current?.touch) look.current = null;
    }

    function onKeyboard() {
      setTouch(false);
      if (walkTouch.current) stopWalkingTouch();
      if (look.current?.touch) look.current = null;
    }

    window.addEventListener('blur', clear);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, true);
    window.addEventListener('keydown', onKeyboard, true);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('blur', clear);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('keydown', onKeyboard, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const frame = viewport.current;
    if (!frame || !capture) return;

    function onLockChange() {
      const isLocked = document.pointerLockElement === frame;
      setLocked(isLocked);
      if (!isLocked) input.current.keys.clear();
    }

    function onMove(event: MouseEvent) {
      if (document.pointerLockElement !== frame || input.current.paused) return;
      input.current.yaw -= event.movementX * MOUSE_LOOK;
      input.current.pitch = MathUtils.clamp(input.current.pitch - event.movementY * MOUSE_LOOK, -.8, .8);
      wake.current();
    }

    document.addEventListener('pointerlockchange', onLockChange);
    frame.addEventListener('mousemove', onMove);
    return () => {
      document.removeEventListener('pointerlockchange', onLockChange);
      frame.removeEventListener('mousemove', onMove);
      if (document.pointerLockElement === frame) document.exitPointerLock();
    };
  }, [capture, room]);

  function lockMouse(frame: HTMLElement) {
    if (document.pointerLockElement === frame) return;
    void Promise.resolve(frame.requestPointerLock()).catch((error: unknown) => {
      // Browsers refuse a new lock for about a second after Esc; a later click works.
      if (error instanceof DOMException && error.name === 'SecurityError') return;
      // Embedded browsers may never allow it: fall back to dragging the view.
      setCapture(false);
    });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (input.current.paused || event.button !== 0 || (event.target as HTMLElement).closest('button, input')) return;
    const { clientX: x, clientY: y, pointerId: id } = event;
    const frame = event.currentTarget;
    const bounds = frame.getBoundingClientRect();
    const isTouch = event.pointerType === 'touch';
    if (event.pointerType === 'mouse' && capture && !inside) {
      // With the mouse captured, a click on the playlist presses the button under the sight.
      if (document.pointerLockElement === frame && playlist.current && playlist.current.hover >= 0) {
        pressPlaylist(playlist.current.hover);
        return;
      }
      frame.focus({ preventScroll: true });
      lockMouse(frame);
      return;
    }
    if (!inside && isTouch && x - bounds.left < bounds.width / 2) {
      if (walkTouch.current) return;
      walkTouch.current = { id, x, y, touch: isTouch };
      setStickCenter([x - bounds.left - frame.clientLeft, y - bounds.top - frame.clientTop]);
    } else {
      if (look.current) return;
      look.current = { id, x, y, touch: isTouch };
    }
    frame.focus({ preventScroll: true });
    frame.setPointerCapture(id);
  }

  function onPointerMove({ clientX, clientY, pointerId, pointerType }: PointerEvent<HTMLDivElement>) {
    if (input.current.paused) return;
    const walking = walkTouch.current;
    if (walking?.id === pointerId) {
      const x = clientX - walking.x;
      const y = clientY - walking.y;
      const distance = Math.hypot(x, y);
      const strength = MathUtils.clamp((distance - STICK_DEAD_ZONE) / (STICK_RADIUS - STICK_DEAD_ZONE), 0, 1);
      const scale = distance ? strength / distance : 0;
      input.current.touchX = x * scale;
      input.current.touchZ = y * scale;
      if (stickKnob.current) {
        stickKnob.current.style.transform = `translate(${x * scale * STICK_RADIUS}px, ${y * scale * STICK_RADIUS}px)`;
      }
      wake.current();
    }

    const looking = look.current;
    if (looking?.id === pointerId) {
      const sensitivity = pointerType === 'touch' ? TOUCH_LOOK : MOUSE_LOOK;
      input.current.yaw -= (clientX - looking.x) * sensitivity;
      input.current.pitch = MathUtils.clamp(input.current.pitch - (clientY - looking.y) * sensitivity, -.8, .8);
      looking.x = clientX;
      looking.y = clientY;
      wake.current();
    }
  }

  function onPointerEnd({ pointerId }: PointerEvent<HTMLDivElement>) {
    if (walkTouch.current?.id === pointerId) stopWalkingTouch();
    if (look.current?.id === pointerId) look.current = null;
  }

  if (!room) return null;

  // Buttons that mirror the playlist panel, for touch screens and a mouse that is not captured.
  const showPlaylist = !!playlist.current && nearPlaylist && !videoLink && !inside && playlistPhase !== 'playing';
  const playlistButtons = playlistPhase === 'cover'
    ? <button type="button" className="pill primary" onClick={() => pressPlaylist(0)}>{t.playlistOpen}</button>
    : <>
      {playlistLinks.map((link, index) => <button key={link.title} type="button" className="pill primary" onClick={() => pressPlaylist(index)}>{link.title}</button>)}
      <button type="button" className="pill" onClick={() => pressPlaylist(PLAYLIST_BACK)}>{t.playlistBack}</button>
    </>;

  return <div className="game">
    <div
      className="viewer-frame game-frame" ref={viewport} tabIndex={0} aria-label={t.play}
      aria-describedby="museum-controls"
      onKeyDown={(event) => {
        if (input.current.paused) return;
        const viewerFocused = event.target === event.currentTarget;
        if (inside && sphere.current) {
          const { player } = sphere.current;
          switch (event.code) {
            case 'Space':
              if ((event.target as HTMLElement).closest('button')) return;
              if (!event.repeat) player.toggle();
              break;
            case 'ArrowLeft': player.skip(-VIDEO_SKIP); break;
            case 'ArrowRight': player.skip(VIDEO_SKIP); break;
            case 'Home': player.restart(); break;
            case 'Enter': if (!viewerFocused) return; leaveVideo(); break;
            case 'Escape': leaveVideo(); break;
            default: return;
          }
          event.preventDefault();
        } else if (!viewerFocused) return;
        else if ((event.code === 'Enter' || event.code === 'Space') && playlist.current && playlist.current.hover >= 0) {
          event.preventDefault();
          if (!event.repeat) pressPlaylist(playlist.current.hover);
        } else if ((event.code === 'Escape' || event.code === 'Backspace') && playlistPhase === 'list') {
          event.preventDefault();
          playlistBack();
        } else if (event.code in controls) {
          event.preventDefault();
          if (event.repeat) return;
          input.current.keys.add(event.code as Control);
          pressedAt.current.set(event.code as Control, performance.now());
          wake.current();
        } else if (event.code === 'Enter' || event.code === 'Space') {
          if (videoLink) { event.preventDefault(); activateVideo(videoLink); }
        }
      }}
      onKeyUp={(event) => {
        const code = event.code as Control;
        const pressed = pressedAt.current.get(code);
        const held = pressed === undefined ? MIN_KEY_STEP : performance.now() - pressed;
        // A quick tap is released before the next frame; keep it long enough to take a short step.
        if (held >= MIN_KEY_STEP) {
          if (input.current.keys.delete(code)) wake.current();
          return;
        }
        window.setTimeout(() => {
          if (pressedAt.current.get(code) !== pressed) return;
          if (input.current.keys.delete(code)) wake.current();
        }, MIN_KEY_STEP - held);
      }}
      onBlur={() => input.current.keys.clear()}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onLostPointerCapture={onPointerEnd}
    >
      <Canvas
        frameloop={!xr.active && hidden ? 'never' : xr.active || inside ? 'always' : 'demand'}
        dpr={lowQuality ? .75 : [1, 1.5]}
        gl={{ antialias: false, powerPreference: 'low-power' }}
        events={noRaycastEvents}
        camera={camera}
        onCreated={({ gl, invalidate, camera }) => {
          wake.current = invalidate;
          view.current = camera;
          gl.xr.enabled = true;
          gl.domElement.addEventListener('webglcontextlost', (event) => {
            event.preventDefault();
            queueMicrotask(failed);
          }, { once: true });
          ready();
        }}
      >
        <color attach="background" args={['#071f3a']} />
        <hemisphereLight args={['#eaf4ff', '#4a6f96', 2]} />
        <ambientLight intensity={.45} />
        {room.model ? <primitive object={room.model} /> : <PrimitiveRoom bounds={room.bounds} />}
        {links.length > 0 && <VideoScreens links={links} messages={t} floorY={room.spawn[1] - EYE_HEIGHT} />}
        <QuestRig input={input} room={room} messages={t} onReady={xr.attachRenderer}
          getLink={() => videoLink} onOpenLink={activateVideo} onLeaveVideo={leaveVideo}
          getPlayer={() => sphere.current?.link ? sphere.current.player : undefined}
          playlist={playlist} onPlaylist={pressPlaylist} onPlaylistBack={playlistBack} exitLabel={() => exitLabel} />
        {playlistLinks.length > 0 && <PlaylistHost handle={playlist} links={playlistLinks} room={room} messages={t}
          aimFromCenter={() => locked} videoOpen={() => !!sphere.current?.link} onHover={setPlaylistHover} />}
        <VideoSphereHost handle={sphere} />
        <Walk room={room} input={input} onLowQuality={() => setLowQuality(true)} links={spots} onNearLink={setNearLink}
          playlist={playlist} onNearPlaylist={setNearPlaylist} />
      </Canvas>
      <ViewerTools messages={t} fullscreen={fullscreen.active} onFullscreen={fullscreen.toggle} xr={xr} />
      {capture && !touch && !inside && <p className="game-hint">
        {locked ? (playlistHover >= 0 ? t.playlistAim.replace('{label}', playlistHover === PLAYLIST_BACK ? t.playlistBack
          : playlistPhase === 'cover' ? t.playlistEnter : playlistLinks[playlistHover]?.title ?? '') : videoLink ? `Enter: ${t.vr360Watch}` : t.museumPlay.release) : t.museumPlay.capture}
      </p>}
      {locked && <span className="game-sight" aria-hidden="true" />}
      {toast}
      {touch && !inside && <div
        className="game-joystick" role="img" aria-label={t.joystick}
        data-floating={stickCenter ? '' : undefined}
        style={stickCenter ? { '--stick-x': `${stickCenter[0]}px`, '--stick-y': `${stickCenter[1]}px` } as CSSProperties : undefined}
      ><span ref={stickKnob} /></div>}
      {inside && !xr.active && sphere.current &&
        <VideoPlayerControls player={sphere.current.player} frame={viewport} messages={playlistPhase === 'playing' ? playerMessages : t} onExit={leaveVideo} />}
      {touch && videoLink && !inside && <button type="button" className="pill primary game-card-button" onClick={() => activateVideo(videoLink)}>{t.vr360Watch}</button>}
      {touch && showPlaylist && <div className="playlist-buttons" role="group" aria-label="Playlist">{playlistButtons}</div>}
    </div>
    {config.model && room === fallback && <div className="room-recovery">
      <p role="status">{recoveredRoom ? t.roomRecovered : retryingRoom ? t.roomRetrying : t.roomFallback}</p>
      <button type="button" className="pill" aria-disabled={retryingRoom} onClick={() => {
        if (retryingRoom) return;
        setRetryingRoom(true);
        setRoomAttempt((attempt) => attempt + 1);
      }}>{t.roomRetry}</button>
    </div>}
    <div className="game-actions" aria-live="polite">
      {inside ? null
        : videoLink ? (!touch && <button type="button" className="pill primary" onClick={() => activateVideo(videoLink)}>{t.vr360Watch}</button>)
        : showPlaylist && !touch && playlistButtons}
    </div>
  </div>;
}
