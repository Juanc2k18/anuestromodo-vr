import type { Messages } from '../viewer-shared';

export const VIDEO_CONTROLS_TIMEOUT = 5000;
export const VIDEO_SKIP = 10;

export function formatVideoTime(seconds: number) {
  const total = Math.floor(Number.isFinite(seconds) ? Math.max(0, seconds) : 0);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export const videoTimeLabel = (t: Messages, time: number, duration: number) =>
  t.videoTime.replace('{time}', formatVideoTime(time)).replace('{duration}', formatVideoTime(duration));

export function createVideoPlayer(video: HTMLVideoElement) {
  let intent = false;
  let presence: XRVisibilityState = 'visible';
  let suspended = false;
  let revision = 0;

  async function sync() {
    const request = ++revision;
    if (!intent || presence !== 'visible' || suspended) {
      video.pause();
      return;
    }
    video.muted = false;
    try {
      await video.play();
    } catch (error) {
      if (request !== revision) return;
      if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error;
      // Returning to the tab or headset may not carry a user gesture.
      video.muted = true;
      try {
        await video.play();
      } catch (error) {
        if (request === revision) throw error;
      }
    }
  }

  const syncQuietly = () => { void sync().catch(() => {}); };
  const duration = () => Number.isFinite(video.duration) ? video.duration : 0;
  function seek(time: number) {
    if (Number.isFinite(time)) video.currentTime = Math.max(0, Math.min(time, duration()));
  }

  return {
    video,
    get duration() { return duration(); },
    open() {
      intent = true;
      presence = 'visible';
      return sync();
    },
    close() {
      intent = false;
      syncQuietly();
    },
    toggle() {
      intent = !intent;
      syncQuietly();
    },
    seek,
    skip(delta: number) { seek(video.currentTime + delta); },
    restart() { seek(0); },
    setPresence(state: XRVisibilityState) {
      if (state === presence) return;
      presence = state;
      if (state === 'hidden') {
        intent = true;
        video.pause();
        seek(0);
      }
      syncQuietly();
    },
    setSuspended(value: boolean) {
      if (suspended === value) return;
      suspended = value;
      syncQuietly();
    },
  };
}

export type VideoPlayer = ReturnType<typeof createVideoPlayer>;
