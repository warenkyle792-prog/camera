import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Every video input the browser exposes on this machine: the built-in webcam,
 * USB webcams, and capture cards (HDMI/SDI sticks enumerate as `videoinput`
 * exactly like a camera, so they show up here with no extra code).
 *
 * Two browser rules shape this hook:
 *   1. `label` (and on some browsers `deviceId`) stay empty until the origin
 *      has camera permission — so the list is useless until then.
 *   2. devices come and go at runtime; `devicechange` is the only signal that
 *      a USB camera was plugged in or unplugged.
 *
 * `ensurePermission()` opens a stream and immediately releases it purely to
 * unlock the labels — no frame is kept.
 */
export function useVideoDevices() {
  const [devices, setDevices] = useState([]);
  const [permission, setPermission] = useState('unknown'); // unknown | granted | denied
  const aliveRef = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const media = navigator.mediaDevices;
      const list = media?.enumerateDevices ? await media.enumerateDevices() : [];
      if (!aliveRef.current) return [];
      const video = list.filter((d) => d.kind === 'videoinput');
      setDevices(video);
      // Labels only exist once this origin is allowed to see them.
      if (video.some((d) => d.label)) setPermission('granted');
      return video;
    } catch {
      return [];
    }
  }, []);

  const ensurePermission = useCallback(async () => {
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      setPermission('denied');
      return false;
    }
    try {
      const probe = await media.getUserMedia({ video: true, audio: false });
      probe.getTracks().forEach((t) => t.stop());
      setPermission('granted');
      await refresh();
      return true;
    } catch {
      setPermission('denied');
      return false;
    }
  }, [refresh]);

  useEffect(() => {
    aliveRef.current = true;
    refresh();
    const media = navigator.mediaDevices;
    media?.addEventListener?.('devicechange', refresh);
    return () => {
      aliveRef.current = false;
      media?.removeEventListener?.('devicechange', refresh);
    };
  }, [refresh]);

  return { devices, permission, refresh, ensurePermission };
}

/**
 * True when a station's bound device is currently absent from the machine.
 * Returns false when nothing is bound, or before the browser has told us
 * anything (an empty list is inconclusive, not proof of removal).
 */
export function isDeviceMissing(captureDeviceId, devices) {
  if (!captureDeviceId) return false;
  if (!devices.length) return false;
  return !devices.some((d) => d.deviceId === captureDeviceId);
}
