import { MODES, STREET, TOWERS } from '../game/Modes.js';
import { matchChoice } from './Controls.js';
import { COMMAND_KEYS } from '../core/Input.js';
import { WORDMARK } from './Wordmark.js';
import { keyLabel } from './KeyLabel.js';
import { Settings } from '../core/Settings.js';
import { ARSENAL, CARBINE, SNIPER } from '../weapons/Arsenal.js';
import { photograph } from './WeaponPreview.js';
import './loadout.css';

export const DIFFICULTIES = ['recruit', 'regular', 'veteran', 'elite'];
export const TIMES = ['dawn', 'morning', 'day', 'sunset', 'night'];
const DEVICES = ['mouse', 'trackpad', 'keyboard'];
const BRIEFINGS = {
  street: ['Take on six bots in the market.', 'M3 25V11L12 6V25H3ZM12 11L22 4L29 8V25H12M18 25V17H23V25M6 14H9M6 19H9M18 11H21M24 11H26'],
  towers: ['Face three snipers. Duck when scopes flash.', 'M4 7H28L24 15H8L4 7ZM8 15H24M11 15L7 29M21 15L25 29M10 17L24 28M22 17L8 28M16 7V2M10 10H22'],
  duel: ['Face one AI rival in the bazaar.', 'M2 25V21Q2 17 8 17T14 21V25ZM18 25V21Q18 17 24 17T30 21V25ZM12 10A4 4 0 1 1 4 10A4 4 0 1 1 12 10ZM28 10A4 4 0 1 1 20 10A4 4 0 1 1 28 10ZM16 3V11M16 26V30']
};

export class Loadout {
  constructor(el, { renderer, surfaces, audio, deploy, settings, changeMatch }) {
    this.el = el;
    this.audio = audio;
    this.streetWeapon = CARBINE;
    this.mode = STREET;
    el.innerHTML = TEMPLATE;
    const q = (s) => el.querySelector(s);
    this.devices = [...el.querySelectorAll('[data-device]')];
    this.modes = [...el.querySelectorAll('[data-mode]')];
    this.guns = [...el.querySelectorAll('[data-gun]')];
    this.images = new Map();
    this.guns.forEach((button, i) => {
      const spec = ARSENAL[i];
      const image = photograph(renderer, spec.id, surfaces);
      this.images.set(spec, image);
      button.querySelector('canvas').getContext('2d').drawImage(image, 0, 0, 392, 160);
      button.onclick = () => this.choose(spec);
    });
    this.modes.forEach((button, i) => { button.onclick = () => this.setMode(MODES[i]); });
    this.devices.forEach((button) => { button.onclick = () => this.setDevice(button.dataset.device); });
    q('.deploy').onclick = deploy;
    q('.options').onclick = () => settings('settings');
    q('.bindings-link').onclick = () => settings('controls');
    this.choices = [
      matchChoice('difficulty', 'Difficulty', DIFFICULTIES, changeMatch),
      matchChoice('timeOfDay', 'Time of day', TIMES, changeMatch)
    ];
    q('.match-options').append(...this.choices.map(choice => choice.root));
    this.refresh();
  }

  get towers() { return this.mode === TOWERS; }
  get weapon() { return this.towers ? SNIPER : this.streetWeapon; }

  setMode(mode) {
    this.mode = mode;
    this.audio?.playUI('click');
    this.refresh();
  }

  setDevice(device) {
    Settings.set('controls', device);
    this.audio?.playUI('click');
    this.refresh();
  }

  choose(spec) {
    if (this.towers) return;
    this.streetWeapon = spec;
    this.audio?.playUI('click');
    this.refresh();
  }

  handleKey(code) {
    if (code === 'KeyM') this.setMode(MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]);
    else if (code === 'KeyI') this.setDevice(DEVICES[(DEVICES.indexOf(Settings.data.controls) + 1) % DEVICES.length]);
    else if (/^Digit[1-5]$/.test(code)) this.choose(ARSENAL[Number(code[5]) - 1]);
    else return false;
    return true;
  }

  refresh() {
    const q = (s) => this.el.querySelector(s);
    const spec = this.weapon;
    const device = DEVICES.includes(Settings.data.controls) ? Settings.data.controls : 'mouse';
    for (const choice of this.choices) choice.set(Settings.data[choice.name]);
    this.devices.forEach((b) => b.setAttribute('aria-pressed', b.dataset.device === device));
    this.modes.forEach((b, i) => b.setAttribute('aria-pressed', this.mode === MODES[i]));
    this.guns.forEach((b, i) => {
      b.setAttribute('aria-pressed', spec === ARSENAL[i]);
      b.disabled = this.towers && spec !== ARSENAL[i];
    });
    q('.restriction').textContent = this.towers ? 'Sniper only' : 'Select  1 – 5';
    const image = this.images.get(spec);
    if (!image.isConnected) q('.photo').replaceChildren(image);
    q('.model').textContent = spec.model;
    q('.caliber').textContent = spec.caliber;
    q('.stats').innerHTML = [
      ['Damage', spec.damage + (spec.pellets > 1 ? ' × ' + spec.pellets : '')],
      ['Rounds / min', spec.rpm], ['Magazine', spec.magSize], ['Optic', spec.zoom ? '6× Scope' : 'Reflex']
    ].map(([name, value]) => `<div>${name}<strong>${value}</strong></div>`).join('');
    this._showGuide(device);
  }

  _showGuide(device) {
    const binds = Settings.data.keybinds;
    const shortcut = (code) => device !== 'mouse' && !Object.values(binds).includes(code);
    const move = ['forward', 'left', 'back', 'right'].map((key) => keyLabel(binds[key]));
    const guide = [
      [move.join('') === 'WASD' ? 'WASD' : move.join(' '), 'Move'],
      [device === 'keyboard' ? '← ↑ ↓ →' : device, 'Look'],
      [shortcut('KeyX') ? 'X' : keyLabel(binds.fire), 'Fire'],
      [shortcut('KeyZ') ? 'Z' : keyLabel(binds.aim), shortcut('KeyZ') ? 'Toggle aim' : 'Aim'],
      [keyLabel(binds.crouch), 'Crouch'], [keyLabel(binds.reload), 'Reload'],
      [keyLabel(binds.pause), 'Pause']
    ];
    if (COMMAND_KEYS.some(shortcut)) {
      guide.splice(3, 0, ['⌘', 'Hold aim']);
      if (binds.crouch === 'KeyC') guide.splice(6, 0, ['⌘ C', 'Duck / stand']);
    }
    this.el.querySelector('.guide').replaceChildren(...guide.map(([key, action]) => {
      const pair = document.createElement('span');
      const kbd = document.createElement('kbd');
      kbd.textContent = key;
      pair.append(kbd, action);
      return pair;
    }));
  }
}

const TEMPLATE = `
<header>
  <h1><span>CLAUDE OF DUTY</span>${WORDMARK}</h1>
  <div class="match-options"></div>
  <button class="bindings-link"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="1" y="5" width="22" height="14" rx="2"/><path d="M5 9h2m2 0h2m2 0h2m2 0h2M5 12h2m2 0h2m2 0h2m2 0h2M8 15h8"/></svg> Controls</button>
  <button class="options"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2 6H7M11 6H22M2 12H14M18 12H22M2 18H5M9 18H22"/><circle cx="9" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="7" cy="18" r="2"/></svg> Settings <kbd>O</kbd></button>
</header>
<div class="briefing">
  <section class="missions">
    <h2>Game mode <kbd>M</kbd><button class="play-friend">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2q0-6 7-6t7 6v2M20 6v8m-4-4h8"/></svg>
      Play a friend</button></h2>
    ${MODES.map(({ id, title, score, minutes }, i) => `<button data-mode="${i}">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7"><path d="${BRIEFINGS[id][1]}"/></svg>
      <span><b>${title}</b><small>${score} kills  ·  ${minutes} min</small><span class="description">${BRIEFINGS[id][0]}</span></span>
    </button>`).join('')}
  </section>
  <section class="showcase" aria-live="polite">
    <div class="identity"><b class="model"></b><span class="caliber"></span></div>
    <div class="photo"></div>
    <div class="stats"></div>
  </section>
</div>
<section class="rack">
  <h2>Primary weapon <span class="restriction"></span></h2>
  <div class="guns">${ARSENAL.map((spec, i) => `<button data-gun="${spec.id}">
    <small>0${i + 1}</small><canvas width="392" height="160"></canvas><b>${spec.label}</b>
  </button>`).join('')}</div>
</section>
<footer>
  <div><div class="device"><h2>Input <kbd>I</kbd></h2>${DEVICES.map((d) => `<button data-device="${d}">${d}</button>`).join('')}</div>
  <div class="guide"></div>
  <p class="hardware-note">A physical keyboard is required to play.</p></div>
  <button class="deploy">Deploy <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 12H21M13 4L21 12L13 20"/></svg><kbd>Enter</kbd></button>
</footer>`;
