/**
 * Laptop side of the phone-camera link.
 *
 * Responsibilities:
 *   - mint and revoke pairing sessions
 *   - long-poll `/api/phone/signal` for messages from the phone
 *   - own the RTCPeerConnection that receives Camera 02's video
 *   - expose the remote MediaStream to any page that subscribes
 *
 * A single module-level instance is shared by the Cameras page (QR, status,
 * controls) and Live Vision (the actual feed), so navigating between them
 * never tears the peer connection down.
 */
import { api } from './api.js';

// Fast while the WebRTC handshake is in flight (latency matters there),
// slow once the stream is up or we are only waiting to be scanned — this
// keeps steady-state request volume and serverless CPU time low.
const POLL_MS = 700;
const POLL_SLOW_MS = 4000;
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];

function emitSafe(listeners, state) {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch {
      /* a broken subscriber must not break the link */
    }
  }
}

class PhoneLink {
  constructor() {
    this.listeners = new Set();
    this.session = null; // latest row from GET /api/phone/session
    this.pairingToken = null;
    this.pairingExpiresAt = null;
    this.status = 'idle'; // idle | pairing | connecting | connected | ended | error
    this.error = null;
    this.remoteStream = null;
    this.pc = null;
    this.cursor = 0;
    this.tickInFlight = false;
    this.pendingRemoteIce = [];
    this.pollTimer = null;
    this.countdownTimer = null;
    this.connecting = false;
  }

  getState() {
    return {
      session: this.session,
      pairingToken: this.pairingToken,
      pairingExpiresAt: this.pairingExpiresAt,
      status: this.status,
      error: this.error,
      stream: this.remoteStream, // consumed by Cameras + Live Vision
      sessionId: this.session?.id ?? null,
      lastSeenAt: this.session?.last_seen_at ?? null,
    };
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.getState());
    return () => this.listeners.delete(fn);
  }

  emit() {
    emitSafe(this.listeners, this.getState());
    // Re-evaluate the poll cadence whenever the status changes.
    if (this.pollTimer) this.startPolling();
  }

  /* ------------------------------------------------------------ */
  /* pairing                                                       */
  /* ------------------------------------------------------------ */

  /** Ask the backend for a fresh single-use pairing code. */
  async createPairing() {
    this.error = null;
    try {
      const res = await api.post('/phone/pair', {});
      this.pairingToken = res.pairing_token;
      this.pairingExpiresAt = res.expires_at;
      this.status = 'pairing';
      this.startCountdown();
      this.emit();
      // Hydrates this.session so the long-poll has a session id to watch;
      // refresh() starts polling for us.
      await this.refresh();
      return res;
    } catch (err) {
      this.status = 'error';
      this.error = err.message;
      this.emit();
      throw err;
    }
  }

  startCountdown() {
    clearInterval(this.countdownTimer);
    this.countdownTimer = setInterval(() => {
      if (!this.pairingExpiresAt) return;
      if (Date.parse(this.pairingExpiresAt) <= Date.now()) {
        clearInterval(this.countdownTimer);
        this.pairingToken = null;
        this.pairingExpiresAt = null;
        if (this.status === 'pairing') this.status = 'idle';
        this.emit();
      } else {
        this.emit();
      }
    }, 1000);
  }

  /** Re-read the session row (status, device telemetry). */
  async refresh() {
    try {
      const res = await api.get('/phone/session');
      const previous = this.session?.status;
      this.session = res.session;
      if (res.session && res.session.status === 'pending') {
        this.status = 'pairing';
      } else if (res.session && res.session.status === 'active' && this.status === 'pairing') {
        // The phone claimed the code — wait for its offer.
        this.status = 'connecting';
        this.pairingToken = null;
        this.pairingExpiresAt = null;
      } else if (res.session && res.session.status === 'ended') {
        if (previous !== 'ended') this.teardownPeer();
        this.status = 'ended';
        this.stopPolling();
      }
      // A live session must be polled even if this page load did not create it.
      if (res.session && (res.session.status === 'pending' || res.session.status === 'active')) {
        this.startPolling();
        if (res.session.status === 'pending') this.startCountdown();
      }
      this.emit();
      return res;
    } catch (err) {
      this.error = err.message;
      this.emit();
      return null;
    }
  }

  /** Administrator disconnects the phone. */
  async end() {
    try {
      await api.post('/phone/end', {});
    } catch (err) {
      if (err.status !== 404) this.error = err.message;
    }
    this.teardownPeer();
    this.pairingToken = null;
    this.pairingExpiresAt = null;
    this.status = 'ended';
    this.emit();
    await this.refresh();
  }

  /* ------------------------------------------------------------ */
  /* signalling                                                     */
  /* ------------------------------------------------------------ */

  pollDelay() {
    return this.status === 'connecting' ? POLL_MS : POLL_SLOW_MS;
  }

  startPolling() {
    if (!this.session?.id) return;
    const delay = this.pollDelay();
    if (this.pollTimer && this.pollDelayMs === delay) return;
    clearInterval(this.pollTimer);
    this.pollDelayMs = delay;
    this.pollTimer = setInterval(() => this.tick(), delay);
    this.tick();
  }

  stopPolling() {
    clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.pollDelayMs = null;
  }

  async tick() {
    // setInterval does not wait for an async callback, and startPolling() fires
    // an immediate tick whenever the cadence changes (emit() does that on every
    // status change). Two ticks in flight would fetch with the SAME `after`
    // cursor, both receive the same offer, and the laptop would answer twice —
    // the phone then applies the second answer to a connection already back in
    // `stable` and throws "Called in wrong state: stable".
    if (this.tickInFlight) return;
    this.tickInFlight = true;
    try {
      if (!this.session?.id) {
        await this.refresh();
        if (!this.session?.id) return;
        if (!this.pollTimer) this.startPolling();
      }
      if (this.session.status === 'ended') {
        this.stopPolling();
        return;
      }
      try {
        const res = await api.get(
          `/phone/signal?session_id=${encodeURIComponent(this.session.id)}&after=${this.cursor}`
        );
        this.cursor = res.cursor ?? this.cursor;
        for (const msg of res.messages ?? []) await this.handleSignal(msg);
      } catch (err) {
        if (err.status === 401 || err.status === 410) {
          this.status = 'ended';
          this.stopPolling();
          this.emit();
        }
        // transient network errors: keep polling, the next tick retries
      }
    } finally {
      this.tickInFlight = false;
    }
  }

  async send(kind, payload) {
    await api.post('/phone/signal', { session_id: this.session.id, kind, payload });
  }

  async handleSignal(msg) {
    if (msg.kind === 'bye') {
      this.teardownPeer();
      this.status = 'ended';
      this.stopPolling();
      this.emit();
      return;
    }
    if (msg.kind === 'offer') {
      await this.acceptOffer(msg.payload);
      return;
    }
    if (msg.kind === 'answer' && this.pc) {
      // Only ever apply an answer while we are waiting for one; a duplicate
      // arriving after negotiation finished would throw "wrong state: stable".
      if (this.pc.signalingState !== 'have-local-offer') return;
      try {
        await this.pc.setRemoteDescription(new RTCSessionDescription(msg.payload));
        await this.flushPendingIce();
      } catch (err) {
        this.error = `Could not apply the phone's answer: ${err.message}`;
        this.emit();
      }
      return;
    }
    if (msg.kind === 'ice') {
      const candidate = msg.payload?.candidate;
      if (!candidate) return;
      if (!this.pc) {
        // Arrived before the offer was processed — hold it.
        this.pendingRemoteIce.push(candidate);
        return;
      }
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        this.pendingRemoteIce.push(candidate);
      }
    }
  }

  async flushPendingIce() {
    const queued = this.pendingRemoteIce.splice(0);
    for (const c of queued) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        /* candidate no longer relevant */
      }
    }
  }

  /* ------------------------------------------------------------ */
  /* peer connection                                                */
  /* ------------------------------------------------------------ */

  async acceptOffer(payload) {
    if (this.connecting) return;
    // The same offer delivered twice (overlapping poll): we have already set it
    // as our remote description and answered it. Renegotiating here would tear
    // down a healthy peer and send the phone a SECOND answer, which it cannot
    // apply — its connection is already back in `stable`.
    if (this.pc && this.pc.remoteDescription?.sdp === payload?.sdp) return;
    this.connecting = true;
    this.status = 'connecting';
    this.error = null;
    this.emit();
    try {
      this.teardownPeer(false);
      const pc = new RTCPeerConnection({ iceServers: STUN });
      this.pc = pc;
      this.pendingRemoteIce = [];

      pc.ontrack = (e) => {
        const stream = e.streams[0] ?? new MediaStream([e.track]);
        this.remoteStream = stream;
        this.status = 'connected';
        this.emit();
      };
      pc.onicecandidate = (e) => {
        if (!e.candidate) return;
        this.send('ice', { candidate: e.candidate.toJSON() }).catch(() => {});
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          this.status = 'connecting';
          this.error =
            'Connection to the phone was lost. Ask the phone to reconnect, or generate a new QR code.';
          this.emit();
        } else if (pc.connectionState === 'connected') {
          this.status = 'connected';
          this.error = null;
          this.emit();
        }
      };

      await pc.setRemoteDescription(new RTCSessionDescription(payload));
      await this.flushPendingIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.send('answer', { sdp: answer.sdp, type: answer.type });
    } catch (err) {
      this.status = 'error';
      this.error = `Could not accept the phone's stream: ${err.message}`;
      this.emit();
    } finally {
      this.connecting = false;
    }
  }

  teardownPeer(emit = true) {
    if (this.pc) {
      try {
        this.pc.ontrack = null;
        this.pc.onicecandidate = null;
        this.pc.onconnectionstatechange = null;
        this.pc.close();
      } catch {
        /* already closed */
      }
      this.pc = null;
    }
    this.remoteStream = null;
    this.pendingRemoteIce = [];
    if (emit) this.emit();
  }
}

export const phoneLink = new PhoneLink();
