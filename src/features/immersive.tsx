import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Messages } from './viewer-shared';
import './immersive.css';

// iPhone Safari only lets <video> go full screen, so the frame falls back to covering the window.
const PSEUDO = 'is-pseudo-fullscreen';
const canUseNative = () => typeof document !== 'undefined' && document.fullscreenEnabled && 'requestFullscreen' in Element.prototype;

export function useFullscreen(target: RefObject<HTMLElement | null>, onExit?: () => void) {
  const [active, setActive] = useState(false);
  const exitCallback = useRef(onExit);
  exitCallback.current = onExit;
  const wasActive = useRef(false);

  const sync = useCallback(() => {
    const element = target.current;
    const next = !!element && (document.fullscreenElement === element || element.classList.contains(PSEUDO) || element.classList.contains('psv-fullscreen-emulation'));
    if (wasActive.current && !next) exitCallback.current?.();
    wasActive.current = next;
    setActive(next);
  }, [target]);

  const setPseudo = useCallback((on: boolean) => {
    target.current?.classList.toggle(PSEUDO, on);
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'anm:museum-fullscreen', active: on }, window.location.origin);
    }
    document.documentElement.classList.toggle('immersive-lock', on);
    // Viewers size themselves on window resize; pseudo full screen does not trigger one.
    window.dispatchEvent(new Event('resize'));
    sync();
  }, [sync, target]);

  const enter = useCallback(async () => {
    const element = target.current;
    if (!element || wasActive.current) return;
    if (canUseNative()) {
      // Some embedded browsers leave the request pending forever; do not wait on them.
      const native = element.requestFullscreen({ navigationUI: 'hide' });
      const result = await Promise.race([
        native.then(() => 'ok' as const, () => 'failed' as const),
        new Promise<'slow'>((resolve) => window.setTimeout(() => resolve('slow'), 1000)),
      ]);
      if (result === 'ok') { sync(); return; }
      setPseudo(true);
      if (result === 'slow') native.then(() => {
        if (!element.classList.contains(PSEUDO)) {
          if (document.fullscreenElement === element) void document.exitFullscreen().catch(() => {});
        } else setPseudo(false);
      }, () => {});
      return;
    }
    setPseudo(true);
  }, [setPseudo, sync, target]);

  const exit = useCallback(async () => {
    const element = target.current;
    if (element?.classList.contains(PSEUDO)) setPseudo(false);
    else if (document.fullscreenElement === element) await document.exitFullscreen().catch(() => {});
  }, [setPseudo, target]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && target.current?.classList.contains(PSEUDO)) setPseudo(false);
    };
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('keydown', onKey);
      setPseudo(false);
    };
  }, [setPseudo, sync, target]);

  return { active, enter, exit, toggle: () => (wasActive.current ? exit() : enter()) };
}

const ExpandIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>;
const CompressIcon = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></svg>;

export function ViewerTools({ messages: t, fullscreen, onFullscreen, xr }: {
  messages: Messages;
  fullscreen: boolean;
  onFullscreen: () => void;
  xr?: { supported: boolean; busy: boolean; enter: () => Promise<void> };
}) {
  return <div className="viewer-tools">
    {xr?.supported && <button type="button" className="tool-button vr-button" disabled={xr.busy} onClick={() => void xr.enter()}>{t.enterVR}</button>}
    <button type="button" className="tool-button" onClick={onFullscreen} aria-pressed={fullscreen} aria-label={fullscreen ? t.exitFullscreen : t.fullscreen} title={fullscreen ? t.exitFullscreen : t.fullscreen}>
      {fullscreen ? <CompressIcon /> : <ExpandIcon />}
    </button>
  </div>;
}

/** A short message over the viewer that hides itself. */
export function useToast(duration = 4500) {
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), duration);
    return () => window.clearTimeout(timer);
  }, [duration, message]);
  const node = message ? <p className="viewer-toast" role="status">{message}</p> : null;
  return [node, setMessage] as const;
}
