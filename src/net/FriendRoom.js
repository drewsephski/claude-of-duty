import { Peer } from 'peerjs';

// The invite is a random peer ID in the fragment. The page host receives
// neither the ID nor any of the game data. Only open signaling on request.
const PROTOCOL = 'bazaar-1';
export class FriendRoom {
  constructor(invite, status, lost) {
    this.host = !invite;
    this.status = status;
    this.lost = lost;
    this.round = 0;
    this.receive = null;
    this.remoteReady = 0;
    this.lastSeen = performance.now();
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
    this.peer = this.host ? new Peer('bazaar-' + code) : new Peer();
    this.peer.on('open', id => {
      if (this.closed || this.connection) return;
      if (this.host) status('invite', id);
      else this.attach(this.peer.connect(invite, { reliable: true, serialization: 'json', metadata: PROTOCOL }));
    });
    this.peer.on('connection', connection => {
      if (!this.host || this.connection || connection.metadata !== PROTOCOL) {
        connection.on('open', () => { connection.send({ type: 'busy' }); connection.close({ flush: true }); });
        return;
      }
      this.attach(connection);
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
        else this.send({ type: 'ping', at: performance.now() });
      } else if (age > 35000 && (this.connection || !this.peer.open)) {
        this.fail('Connection timed out. Try another network or create a new room.');
      }
    }, 1500);
  }

  attach(connection) {
    this.connection = connection;
    this.lastSeen = performance.now();
    this.status('connecting');
    connection.on('open', () => this.send({ type: 'hello', version: PROTOCOL }));
    connection.on('data', data => {
      if (this.closed || !data || typeof data.type !== 'string') return;
      this.lastSeen = performance.now();
      if (data.type === 'busy') return this.fail('This duel already has two players.');
      if (data.type === 'hello' && !this.connected) {
        if (data.version !== PROTOCOL) return this.fail('Game versions differ. Both players should reload.');
        this.connected = true;
        this.status('connected');
        return;
      }
      if (!this.connected) return;
      if (data.type === 'ping') return this.send({ type: 'pong', at: data.at });
      if (data.type === 'pong' && Number.isFinite(data.at)) {
        this.ping = Math.max(0, Math.round(performance.now() - data.at));
        return;
      }
      if (data.type === 'leave') return this.fail('Your friend left the room.');
      if (data.type === 'ready' && (data.round === this.round || data.round === this.round + 1)) {
        this.remoteReady = data.round;
        if (data.round > this.round) this.status('ready');
        return;
      }
      if (data.round === this.round) this.receive?.(data);
    });
    connection.on('close', () => this.fail('Your friend disconnected.'));
    connection.on('error', () => this.fail('Connection to your friend was lost.'));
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
    this.peer.destroy();
  }
}
