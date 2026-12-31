import { POSE_BYTES, packPose, unpackPose } from './PosePacket.js';
import { Peer } from 'peerjs';

// The invite is a random peer ID in the fragment. The page host receives
// neither the ID nor any of the game data. Only open signaling on request.
const PROTOCOL = 'bazaar-2';
export class FriendRoom {
  constructor(invite, status, lost) {
    this.host = !invite;
    this.status = status;
    this.lost = lost;
    this.round = 0;
    this.receive = null;
    this.remoteReady = 0;
    this.sentPoses = this.receivedPoses = 0;
    this.loss = null;
    this.reconnecting = false;
    this.lastSeen = performance.now();
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
    this.peer = new Peer((this.host ? 'bazaar-' : 'guest-') + code);
    this.peer.on('open', id => {
      if (this.closed || this.connection) return;
      if (this.host) status('invite', id);
      else this.attach(this.peer.connect(invite, { reliable: true, serialization: 'json', metadata: PROTOCOL }));
    });
    this.peer.on('connection', connection => {
      if (!this.host || this.connection || connection.metadata !== PROTOCOL) {
        const reply = this.host && !this.connection && connection.metadata !== PROTOCOL
          ? { type: 'hello', version: PROTOCOL }
          : { type: 'busy' };
        connection.on('open', () => {
          connection.send(reply);
          connection.close({ flush: true });
        });
        return;
      }
      this.attach(connection);
    });
    this.peer.on('disconnected', () => {
      // Signalling can disappear without affecting the WebRTC transport.
      if (!this.closed && !this.peer.destroyed && !this.connected && !this.retry) {
        this.retry = setTimeout(() => {
          this.retry = null;
          if (!this.closed && this.peer.disconnected && !this.peer.destroyed) this.peer.reconnect();
        }, 1200);
      }
    });
    this.peer.on('error', error => {
      if (this.connected && this.connection.open) return;
      this.fail(error.type === 'peer-unavailable' ? 'This invite has expired. Ask for a new link.'
        : 'Could not connect. Check your network and try again.');
    });
    this.timer = setInterval(() => {
      const age = performance.now() - this.lastSeen;
      if (this.connected) {
        if (age > 15000) this.fail('Connection to your friend was lost.');
        else {
          this.reconnecting = age > 4500 || this.connection.peerConnection?.iceConnectionState === 'disconnected';
          this.send({ type: 'ping', at: performance.now(), poses: this.sentPoses });
        }
      } else if (age > 35000 && (this.connection || !this.peer.open)) {
        this.fail('Connection timed out. Try another network or create a new room.');
      }
    }, 1500);
  }

  attach(connection) {
    this.connection = connection;
    this.lastSeen = performance.now();
    this.status('connecting');
    connection.on('open', () => {
      // PeerJS owns the ordered channel. Negotiate a second SCTP stream
      // on that same connection so loss of a pose cannot delay a shot.
      const pc = connection.peerConnection;
      this.openMotionChannel(pc);
      // ICE may already be connected by the time PeerJS opens its channel.
      this.updateRoute(pc);
      pc.addEventListener('iceconnectionstatechange', () => {
        if (this.closed) return;
        const recovering = this.reconnecting;
        this.reconnecting = pc.iceConnectionState === 'disconnected';
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          this.updateRoute(pc);
          if (recovering && this.connected && this.receive) this.send({ type: 'resync' });
        }
      });
      this.send({ type: 'hello', version: PROTOCOL, motion: !!this.motion, poseBytes: POSE_BYTES });
    });
    connection.on('data', data => {
      if (this.closed || !data || typeof data.type !== 'string') return;
      this.lastSeen = performance.now();
      if (data.type === 'busy') return this.fail('This duel already has two players.');
      if (data.type === 'hello' && !this.connected) {
        if (data.version !== PROTOCOL) return this.fail('Game versions differ. Both players should reload.');
        this.remoteMotion = data.motion === true;
        this.binaryMotion = this.remoteMotion && data.poseBytes === POSE_BYTES;
        this.connected = true;
        this.status('connected');
        return;
      }
      if (!this.connected) return;
      if (data.type === 'ping') {
        this.recordDelivery(data.poses);
        return this.send({ type: 'pong', at: data.at });
      }
      if (data.type === 'pong' && Number.isFinite(data.at)) {
        this.ping = Math.max(0, Math.round(performance.now() - data.at));
        return;
      }
      if (data.type === 'leave') return this.fail('Your friend left the room.');
      if (data.type === 'ready' && data.round > this.remoteReady && (data.round === this.round || data.round === this.round + 1)) {
        this.remoteGun = data.gun;
        this.remoteReady = data.round;
        if (data.round > this.round) this.status('ready');
        return;
      }
      if (data.round === this.round) this.receive?.(data);
    });
    connection.on('close', () => this.fail('Your friend disconnected.'));
    connection.on('error', () => this.fail('Connection to your friend was lost.'));
  }

  // A cumulative counter in the existing reliable ping measures delivery
  // without changing the pose format. Smooth cross-stream arrival skew.
  recordDelivery(sent) {
    if (!Number.isSafeInteger(sent) || sent < 0) return;
    const total = sent - (this.previousSent ?? 0);
    if (total < 40) return;
    const received = this.receivedPoses - (this.previousReceived ?? 0);
    const missed = Math.max(0, total - received - 1) / total;
    this.loss = this.loss === null ? missed : this.loss * .65 + missed * .35;
    this.previousSent = sent;
    this.previousReceived = this.receivedPoses;
  }

  async updateRoute(pc) {
    try {
      const pair = pc.sctp?.transport?.iceTransport?.getSelectedCandidatePair?.();
      if (pair) {
        this.route = pair.local.type === 'relay' || pair.remote.type === 'relay' ? 'Relay' : 'Direct';
        return;
      }
      // Older browsers expose the selected pair only through getStats.
      // Sample on connection changes, never per packet or per frame.
      const stats = await pc.getStats();
      if (this.closed) return;
      for (const entry of stats.values()) {
        if (entry.type !== 'transport' || !entry.selectedCandidatePairId) continue;
        const selected = stats.get(entry.selectedCandidatePairId);
        const local = stats.get(selected?.localCandidateId);
        const remote = stats.get(selected?.remoteCandidateId);
        if (!local || !remote) continue;
        this.route = local.candidateType === 'relay' || remote.candidateType === 'relay' ? 'Relay' : 'Direct';
        return;
      }
    } catch {
      // Diagnostics can disappear during ICE shutdown. Never fail the duel.
      this.route = null;
    }
  }

  openMotionChannel(pc) {
    try {
      const channel = pc.createDataChannel('movement', {
        negotiated: true, id: 8, ordered: false, maxRetransmits: 0
      });
      this.motion = channel;
      channel.binaryType = 'arraybuffer';
      this.motionPacket = new DataView(new ArrayBuffer(POSE_BYTES));
      channel.onmessage = event => {
        if (this.closed || !this.connected) return;
        if (this.binaryMotion) {
          const pose = unpackPose(event.data, this.round);
          if (pose) { this.receivedPoses++; this.receive?.(pose); }
          return;
        }
        if (typeof event.data !== 'string' || event.data.length > 1024) return;
        let data;
        try { data = JSON.parse(event.data); } catch { return; }
        if (data?.type === 'pose' && data.round === this.round) { this.receivedPoses++; this.receive?.(data); }
      };
      channel.onerror = () => channel.close();
    } catch {
      // Some browsers only allow the original channel. Use the reliable
      // transport there, still dropping stale updates under backpressure.
      this.motion = null;
    }
  }

  sendPose(data) {
    if (!this.connected || this.closed) return false;
    const channel = this.motion;
    if (this.remoteMotion && channel?.readyState === 'open') {
      if (channel.bufferedAmount >= (this.binaryMotion ? POSE_BYTES * 2 : 1024)) return false;
      const payload = this.binaryMotion ? packPose(data, this.round, this.motionPacket)
        : JSON.stringify({ ...data, round: this.round });
      try {
        channel.send(payload);
        this.sentPoses++;
        return true;
      } catch (error) {
        // SCTP may fill or close between the readiness check and send.
        // Drop congestion samples. Only a lost stream warrants fallback.
        if (error.name === 'OperationError') return false;
        if (error.name !== 'InvalidStateError') throw error;
        channel.close();
      }
    }
    const reliable = this.connection?.dataChannel;
    if (!this.connection?.open || reliable?.readyState !== 'open' || reliable.bufferedAmount >= 1024) return false;
    this.send(data);
    return true;
  }

  send(data) {
    if (this.connection?.open && !this.closed) this.connection.send({ ...data, round: this.round });
  }

  fail(message) {
    if (this.closed) return;
    this.close();
    this.lost(message);
  }

  close() {
    if (this.closed) return;
    this.send({ type: 'leave' });
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    this.motion?.close();
    this.peer.destroy();
  }
}
