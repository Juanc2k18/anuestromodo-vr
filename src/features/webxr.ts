import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebGLRenderer } from 'three';

/** WebXR needs a secure context. */
export function useWebXR(onError: () => void) {
  const renderer = useRef<WebGLRenderer | null>(null);
  const session = useRef<XRSession | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rendererReady, setRendererReady] = useState(false);
  const attachRenderer = useCallback((gl: WebGLRenderer) => {
    renderer.current = gl;
    setRendererReady(true);
  }, []);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const check = () => {
      if (!window.isSecureContext || !navigator.xr) return;
      void navigator.xr.isSessionSupported('immersive-vr').then((value) => {
        if (!cancelled) setSupported(value);
      }).catch(() => { if (!cancelled) setSupported(false); });
    };
    check();
    navigator.xr?.addEventListener?.('devicechange', check);
    return () => {
      cancelled = true;
      mounted.current = false;
      navigator.xr?.removeEventListener?.('devicechange', check);
      void session.current?.end().catch(() => {});
    };
  }, []);

  async function enter() {
    const gl = renderer.current;
    if (!gl || !navigator.xr || pending.current || session.current) return;
    pending.current = true;
    setBusy(true);
    let next: XRSession | undefined;
    try {
      // Keep requestSession in the button's user gesture (no fullscreen request first).
      next = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'hand-tracking'] });
      if (!mounted.current) { await next.end(); return; }
      session.current = next;
      next.addEventListener('end', () => {
        session.current = null;
        if (mounted.current) setActive(false);
      }, { once: true });
      gl.xr.enabled = true;
      // Eye-relative origin works for seated visitors and does not require floor tracking.
      gl.xr.setReferenceSpaceType('local');
      await gl.xr.setSession(next);
      if (mounted.current && session.current === next) setActive(true);
    } catch {
      if (next) await next.end().catch(() => {});
      session.current = null;
      if (mounted.current) onError();
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { renderer, supported, active, busy: busy || !rendererReady, enter, attachRenderer };
}
