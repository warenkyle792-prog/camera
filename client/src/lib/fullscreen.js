import { useEffect, useState } from 'react';

/** Toggles the browser Fullscreen API on `el`. Returns a promise. */
export function toggleFullscreen(el) {
  if (!el) return Promise.resolve();
  if (document.fullscreenElement === el) return document.exitFullscreen();
  if (el.requestFullscreen) return el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  return Promise.resolve();
}

/** Whether `el` is currently the fullscreen element (re-renders on change). */
export function useIsFullscreen(elRef) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    const sync = () => setActive(document.fullscreenElement === elRef.current);
    sync();
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, [elRef]);
  return active;
}
