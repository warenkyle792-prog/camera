import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  SwitchCamera,
  Video,
  VideoOff,
  RefreshCw,
  X,
  Battery,
  Wifi,
  Smartphone,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../lib/api.js';

const STORAGE_KEY = 'rada.phone.session';
// Fast while the handshake is in flight, slow once the stream is established
// (after that the only inbound message is an explicit end-session).
const POLL_MS = 700;
const POLL_SLOW_MS = 4000;
const HEARTBEAT_MS = 10_000;
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
const RESOLUTIONS = [
  { value: '640x480', label: '640 × 480 (lightest)' },
  { value: '1280x720', label: '1280 × 720 (recommended)' },
  { value: '1920x1080', label: '1920 × 1080 (heaviest)' },
];

function loadStored() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function storeSession(value) {
  try {
    if (value) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode — the session simply will not survive a reload */
  }
}

/**
 * Camera 02 — the phone side. Pairs by scanning the laptop's QR code, then
 * streams its camera to the laptop over WebRTC. No sign-in is required: the
 * QR code carries a single-use pairing token which is exchanged for a
 * session token held only by this browser tab.
 */
export default function Pair() {
  const [params] = useSearchParams();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const pcRef = useRef(null);
  const sessionRef = useRef(null);
  const cursorRef = useRef(0);
  const inflightRef = useRef(false);
  const pendingIceRef = useRef([]);
  const pollRef = useRef(null);
  const hbRef = useRef(null);

  const [session, setSession] = useState(() => loadStored());
  const [phase, setPhase] = useState('boot'); // boot | pairing | ready | starting | live | ended | error
  const [error, setError] = useState(null);
  const [facing, setFacing] = useState('environment');
  const [resolution, setResolution] = useState('1280x720');
  const [link, setLink] = useState('idle'); // idle | connecting | connected | lost
  const [battery, setBattery] = useState(null);
  const [network, setNetwork] = useState(null);
  const [device, setDevice] = useState(null);
  const [actualRes, setActualRes] = useState(null);

  sessionRef.current = session;
  // Read at send-time so the heartbeat never reports stale telemetry.
  const telemetryRef = useRef({});
  telemetryRef.current = { battery, network, facing, resolution: actualRes || resolution, device };

  /* ---------------- pairing ---------------- */

  const claim = useCallback(async (pairingToken) => {
    setPhase('pairing');
    setError(null);
    try {
      const res = await api.post('/phone/claim', { pairing_token: pairingToken });
      const next = { id: res.session_id, token: res.session_token };
      storeSession(next);
      setSession(next);
      setPhase('ready');
      window.history.replaceState({}, '', window.location.pathname);
    } catch (err) {
      setPhase('error');
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    const token = params.get('t');
    if (token) {
      claim(token);
      return;
    }
    if (session) setPhase('ready');
    else {
      setPhase('error');
      setError('Open the QR code shown on the laptop to pair this phone.');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- device telemetry ---------------- */

  useEffect(() => {
    try {
      const ua = navigator.userAgent;
      setDevice(/iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : 'Mobile browser');
    } catch {
      setDevice(null);
    }

    let bat;
    if (typeof navigator.getBattery === 'function') {
      navigator.getBattery().then((b) => {
        const sync = () => setBattery(Math.round(b.level * 100));
        sync();
        b.addEventListener('levelchange', sync);
        bat = b;
      }).catch(() => {});
    }
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    const syncNet = () =>
      setNetwork(conn?.effectiveType ? String(conn.effectiveType).toUpperCase() : navigator.onLine ? 'ONLINE' : 'OFFLINE');
    syncNet();
    conn?.addEventListener?.('change', syncNet);
    window.addEventListener('online', syncNet);
    window.addEventListener('offline', syncNet);
    return () => {
      conn?.removeEventListener?.('change', syncNet);
      window.removeEventListener('online', syncNet);
      window.removeEventListener('offline', syncNet);
      if (bat) bat.removeEventListener?.('levelchange', () => {});
    };
  }, []);

  /* ---------------- signalling ---------------- */

  const send = useCallback(
    async (kind, payload) => {
      const s = sessionRef.current;
      if (!s) return;
      await api.post('/phone/device/signal', { session_id: s.id, session_token: s.token, kind, payload });
    },
    []
  );

  const handle = useCallback(
    async (msg) => {
      if (msg.kind === 'bye') {
        stopAll();
        setPhase('ended');
        return;
      }
      const pc = pcRef.current;
      if (!pc) return;
      if (msg.kind === 'answer') {
        // An answer is only valid while our own offer is outstanding. A
        // duplicate arriving after negotiation completed lands in `stable`,
        // where setRemoteDescription throws "Called in wrong state: stable".
        if (pc.signalingState !== 'have-local-offer') return;
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
          const queued = pendingIceRef.current.splice(0);
          for (const c of queued) {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(c));
            } catch {
              /* stale candidate */
            }
          }
          setLink('connecting');
        } catch (err) {
          setError(`Could not complete the handshake: ${err.message}`);
        }
        return;
      }
      if (msg.kind === 'ice') {
        const candidate = msg.payload?.candidate;
        if (!candidate) return;
        if (!pc.remoteDescription) {
          pendingIceRef.current.push(candidate);
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch {
          pendingIceRef.current.push(candidate);
        }
      }
    },
    []
  );

  const tick = useCallback(async () => {
    // setInterval never waits for an async callback, and the cadence effect
    // rebuilds the interval whenever `link` changes — so two ticks can be in
    // flight at once. Both would fetch with the same `after` cursor and
    // re-deliver the same answer. Only ever poll one at a time.
    if (inflightRef.current) return;
    const s = sessionRef.current;
    if (!s) return;
    inflightRef.current = true;
    try {
      const res = await api.get(
        `/phone/device/signal?session_id=${encodeURIComponent(s.id)}&after=${cursorRef.current}&session_token=${encodeURIComponent(s.token)}`
      );
      cursorRef.current = res.cursor ?? cursorRef.current;
      for (const m of res.messages ?? []) await handle(m);
    } catch (err) {
      if (err.status === 401 || err.status === 410) {
        stopAll();
        setPhase('ended');
        setError(err.message);
      }
    } finally {
      inflightRef.current = false;
    }
  }, [handle]);

  const startPolling = useCallback(() => {
    if (pollRef.current) return;
    pollRef.current = setInterval(tick, POLL_MS);
    tick();
  }, [tick]);

  // Follow the connection state: keep the cadence tight during the handshake
  // and back off once video is flowing.
  useEffect(() => {
    if (!pollRef.current) return;
    clearInterval(pollRef.current);
    pollRef.current = setInterval(tick, link === 'connected' ? POLL_SLOW_MS : POLL_MS);
  }, [link, tick]);

  const startHeartbeat = useCallback(() => {
    if (hbRef.current) return;
    hbRef.current = setInterval(() => {
      const s = sessionRef.current;
      if (!s) return;
      api
        .post('/phone/device/heartbeat', { session_id: s.id, session_token: s.token, ...telemetryRef.current })
        .catch(() => {});
    }, HEARTBEAT_MS);
  }, []);

  /* ---------------- media ---------------- */

  function stopAll() {
    clearInterval(pollRef.current);
    pollRef.current = null;
    clearInterval(hbRef.current);
    hbRef.current = null;
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        /* already closed */
      }
      pcRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  const startCamera = useCallback(async () => {
    if (!session) return;
    setError(null);
    setPhase('starting');
    setLink('connecting');
    try {
      stopAll();
      const [w, h] = resolution.split('x').map(Number);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: w }, height: { ideal: h } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      const track = stream.getVideoTracks()[0];
      const st = track.getSettings?.() ?? {};
      setActualRes(st.width && st.height ? `${st.width}×${st.height}` : `${w}×${h}`);

      const pc = new RTCPeerConnection({ iceServers: STUN });
      pcRef.current = pc;
      pc.onicecandidate = (e) => {
        if (e.candidate) send('ice', { candidate: e.candidate.toJSON() }).catch(() => {});
      };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        if (s === 'connected') setLink('connected');
        else if (s === 'failed' || s === 'disconnected') setLink('lost');
        else if (s === 'connecting') setLink('connecting');
      };
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await send('offer', { sdp: offer.sdp, type: offer.type });

      startPolling();
      startHeartbeat();
      setPhase('live');
    } catch (err) {
      setPhase('ready');
      setLink('idle');
      setError(
        err.name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access for this site and try again.'
          : `Could not start the camera: ${err.message}`
      );
    }
  }, [session, resolution, facing, send, startPolling, startHeartbeat]);

  const stopCamera = useCallback(() => {
    stopAll();
    setPhase('ready');
    setLink('idle');
    setActualRes(null);
  }, []);

  async function endSession() {
    const s = sessionRef.current;
    stopAll();
    if (s) {
      await api.post('/phone/device/end', { session_id: s.id, session_token: s.token }).catch(() => {});
    }
    storeSession(null);
    setSession(null);
    setPhase('ended');
  }

  useEffect(() => {
    if (!session) return undefined;
    startHeartbeat();
    return () => {
      clearInterval(hbRef.current);
      hbRef.current = null;
    };
  }, [session, startHeartbeat]);

  useEffect(() => stopAll, []);

  /* ---------------- render ---------------- */

  const statusTone =
    link === 'connected'
      ? 'text-emerald-300'
      : link === 'lost'
        ? 'text-amber-300'
        : link === 'connecting'
          ? 'text-electric-300'
          : 'text-white/50';

  return (
    <div className="min-h-screen bg-ink-950 px-4 py-6 text-white">
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <div className="font-display text-sm font-semibold tracking-[0.2em]">RADA</div>
            <div className="text-[9px] font-medium tracking-[0.3em] text-electric-400/80">PHONE CAMERA 02</div>
          </div>
          {session && phase !== 'ended' ? (
            <button className="btn-danger !py-1.5 !text-xs" onClick={endSession}>
              <X className="h-3.5 w-3.5" /> End session
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="mb-4 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            <AlertTriangle className="mr-1.5 inline h-4 w-4" />
            {error}
          </div>
        ) : null}

        {phase === 'boot' || phase === 'pairing' ? (
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-6 text-center">
            <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-electric-400 border-t-transparent" />
            <p className="mt-4 text-sm text-white/60">Pairing with the laptop…</p>
          </div>
        ) : null}

        {phase === 'error' && !session ? (
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-6 text-center">
            <Smartphone className="mx-auto h-8 w-8 text-white/25" />
            <p className="mt-3 text-sm text-white/60">Not paired yet.</p>
          </div>
        ) : null}

        {phase === 'ended' ? (
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-6 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
            <p className="mt-3 text-sm text-white/70">Camera session ended.</p>
            <p className="mt-1 text-xs text-white/40">Scan a new QR code on the laptop to start again.</p>
          </div>
        ) : null}

        {session && (phase === 'ready' || phase === 'starting' || phase === 'live') ? (
          <>
            <div className="relative overflow-hidden rounded-2xl border border-white/[0.07] bg-black">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="aspect-[3/4] w-full object-cover"
              />
              {phase !== 'live' ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-ink-950/80 text-center">
                  <Video className="h-8 w-8 text-white/25" />
                  <p className="text-xs text-white/50">Camera is off</p>
                </div>
              ) : null}
              <div className="absolute left-2 top-2 flex items-center gap-1.5 rounded-lg bg-black/60 px-2 py-1 text-[10px] backdrop-blur">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    link === 'connected' ? 'animate-pulse-dot bg-emerald-400' : link === 'lost' ? 'bg-amber-400' : 'bg-white/40'
                  }`}
                />
                <span className={statusTone}>
                  {link === 'connected'
                    ? 'CONNECTED'
                    : link === 'lost'
                      ? 'CONNECTION LOST'
                      : link === 'connecting'
                        ? 'CONNECTING…'
                        : 'STANDBY'}
                </span>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-[11px]">
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] py-2">
                <Battery className={`mx-auto mb-1 h-3.5 w-3.5 ${battery != null && battery <= 20 ? 'text-amber-400' : 'text-white/45'}`} />
                <span className="text-white/70">{battery != null ? `${battery}%` : '—'}</span>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] py-2">
                <Wifi className="mx-auto mb-1 h-3.5 w-3.5 text-white/45" />
                <span className="text-white/70">{network ?? '—'}</span>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] py-2">
                <Video className="mx-auto mb-1 h-3.5 w-3.5 text-white/45" />
                <span className="text-white/70">{actualRes ?? '—'}</span>
              </div>
            </div>

            <div className="mt-3 space-y-2">
              <label className="block text-[11px] text-white/45">
                Resolution
                <select
                  className="field mt-1"
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  disabled={phase === 'live'}
                >
                  {RESOLUTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <button
                  className="btn-ghost"
                  onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
                  disabled={phase === 'live'}
                >
                  <SwitchCamera className="h-4 w-4" />
                  {facing === 'user' ? 'Front' : 'Rear'}
                </button>
                {phase === 'live' ? (
                  <button className="btn-danger" onClick={stopCamera}>
                    <VideoOff className="h-4 w-4" /> Stop
                  </button>
                ) : (
                  <button className="btn-primary" onClick={startCamera} disabled={phase === 'starting'}>
                    {phase === 'starting' ? (
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                    ) : (
                      <Video className="h-4 w-4" />
                    )}
                    {link === 'lost' ? 'Reconnect' : 'Start camera'}
                  </button>
                )}
              </div>
            </div>

            <p className="mt-4 text-center text-[11px] leading-relaxed text-white/30">
              Video streams directly to the laptop over WebRTC. {device ? `${device} · ` : ''}This tab must stay open
              while streaming.
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
