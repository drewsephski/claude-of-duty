import { FriendRoom } from '../net/FriendRoom.js';
import { DUEL } from '../game/Modes.js';
import { ARSENAL } from '../weapons/Arsenal.js';
import './friends.css';

export class FriendLobby {
  constructor(game) {
    const menu = game.menu;
    const loadout = menu.loadout;
    const panel = document.createElement('dialog');
    panel.className = 'friends';
    panel.setAttribute('aria-labelledby', 'friend-title');
    panel.innerHTML = `
      <button class="exit" aria-label="Close room">×</button>
      <small>Online  /  Private match</small>
      <h2 id="friend-title">1v1 Duel</h2>
      <p>Bazaar &nbsp; · &nbsp; First to 7 &nbsp; · &nbsp; 5 minutes</p>
      <div class="pair"><b>01 &nbsp; You</b><i>VS</i><b>02 &nbsp; <span>Waiting</span></b></div>
      <div class="invite" hidden><div class="address" tabindex="0"></div><button>Copy link</button></div>
      <div class="room-code" hidden></div>
      <button class="join-code">Join with a code</button>
      <p class="status" role="status"></p>
      <div class="armory">${ARSENAL.map(w => `<button data-id="${w.id}">${w.label}</button>`).join('')}</div>
      <button class="ready">Ready up</button>
      <p class="privacy">Share only with a friend. A direct connection can reveal your IP address to the other player.</p>`;
    menu.el.append(panel);
    this.panel = panel;
    const q = selector => panel.querySelector(selector);
    const ready = q('.ready'), link = q('.address'), copy = q('.invite button');
    const join = q('.join-code'), code = q('.room-code');
    const local = location.protocol === 'file:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    const weapons = [...q('.armory').querySelectorAll('button')];
    const select = spec => {
      loadout.choose(spec);
      weapons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.id === spec.id)));
    };
    weapons.forEach((b, i) => { b.onclick = () => select(ARSENAL[i]); });
    copy.onclick = async () => {
      const url = link.textContent;
      try {
        await navigator.clipboard.writeText(url);
        copy.textContent = 'Copied';
      } catch {
        window.getSelection().selectAllChildren(link);
        q('.status').textContent = 'Selected. Press ⌘C or Ctrl+C to copy.';
      }
    };

    const close = () => {
      this.room?.close();
      this.room = null;
      code.replaceChildren();
      panel.close();
    };
    q('.exit').onclick = close;
    panel.oncancel = close;

    const status = (state, id = '') => {
      const connected = state === 'connected' || state === 'ready';
      if (game.state === 'ended' && state === 'ready') {
        const again = menu.board.querySelector('#board-again');
        if (again) again.textContent = 'Friend ready · Rematch';
        return;
      }
      q('.invite').hidden = state !== 'invite';
      join.hidden = state !== 'invite' && state !== 'creating';
      code.hidden = state !== 'invite' || local;
      code.replaceChildren();
      if (state === 'invite') {
        const token = id.slice(7);
        copy.textContent = local ? 'Copy code' : 'Copy link';
        link.textContent = local ? token : location.href.split('#')[0] + '#duel=' + id;
        code.textContent = 'Room code  ' + token;
      }
      q('.pair span').textContent = state === 'ready' ? 'Ready' : connected ? 'Friend' : 'Waiting';
      q('.status').textContent = ({
        creating: 'Opening a private room…', invite: local ? 'Send the code to your friend. They can enter it under Play a friend.' : 'Send the link to one friend. Keep this window open.',
        join: 'You received a private invitation. Join to connect to the host.',
        connecting: 'Connecting to your friend…', connected: 'Friend connected. Choose your weapon.',
        ready: 'Your friend is ready. Ready up to begin.'
      })[state];
      ready.disabled = !connected && state !== 'join';
      ready.textContent = state === 'join' ? 'Join duel' : connected ? 'Ready up' : 'Waiting for friend';
      ready.onclick = state === 'join' ? () => connect(invite) : () => {
        if (!this.room?.connected) return;
        const room = this.room;
        this.room = null;
        panel.close();
        game.startMatch(room);
      };
    };
    const lost = message => {
      if (game.online) game.quitToMenu();
      this.room = null;
      status('creating');
      q('.status').textContent = message;
      ready.disabled = false;
      ready.textContent = 'Create new room';
      ready.onclick = () => connect(null);
      if (!panel.open) panel.showModal();
    };
    const connect = id => {
      status(id ? 'connecting' : 'creating');
      try { this.room = new FriendRoom(id, status, lost); }
      catch { lost('WebRTC is unavailable in this browser.'); }
    };
    const open = guest => {
      loadout.setMode(DUEL);
      select(loadout.weapon);
      copy.textContent = 'Copy link';
      panel.showModal();
      if (guest) status('join');
      else connect(null);
    };
    join.onclick = () => {
      this.room?.close();
      this.room = null;
      status('join');
      code.hidden = false;
      const field = document.createElement('input');
      field.setAttribute('aria-label', 'Room code');
      field.placeholder = 'Paste a room code or invite link';
      field.autocomplete = 'off';
      field.spellcheck = false;
      field.maxLength = 1024;
      code.append(field);
      q('.status').textContent = 'Enter the code from your friend.';
      ready.onclick = () => {
        const token = field.value.trim().toLowerCase().split('#duel=').pop().replace(/^bazaar-/, '');
        if (!/^[0-9a-f]{16}$/.test(token)) {
          q('.status').textContent = 'Use the 16-character code or the complete invitation link.';
          field.focus();
          return;
        }
        connect('bazaar-' + token);
      };
      field.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ready.click(); } };
      field.focus();
    };
    const invite = /^#duel=(bazaar-[a-f0-9]{16})$/.exec(location.hash)?.[1];
    loadout.el.querySelector('.play-friend').onclick = () => open(false);
    if (invite) {
      history.replaceState(null, '', location.href.split('#')[0]);
      open(true);
    }
  }
}
