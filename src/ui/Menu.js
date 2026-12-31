import { settingSlider } from './Controls.js';
import { COMMAND_KEYS } from '../core/Input.js';
import { keyLabel } from './KeyLabel.js';
import { Loadout, DIFFICULTIES, TIMES } from './Loadout.js';
import { Settings, QUALITY_LEVELS } from '../core/Settings.js';

/**
 * Start screen, pause menu, settings and the end-of-match board.
 *
 * One panel system serves all three states; which items are shown depends on
 * whether a match is running. Every control writes straight through to the
 * settings store, which persists and notifies the renderer.
 */

const BIND_ORDER = [
  ['fire', 'Fire'], ['aim', 'Aim down sights'],
  ['forward', 'Move forward'], ['back', 'Move back'],
  ['left', 'Strafe left'], ['right', 'Strafe right'],
  ['jump', 'Jump'], ['crouch', 'Crouch'], ['sprint', 'Sprint'], ['slide', 'Slide'],
  ['leanLeft', 'Peek left'], ['leanRight', 'Peek right'],
  ['grenade', 'Grenade'], ['reload', 'Reload'],
  ['fireMode', 'Fire mode'], ['inspect', 'Inspect weapon'],
  ['scoreboard', 'Scoreboard'], ['pause', 'Pause']
];

export class Menu {
  constructor(root, { audio, renderer, surfaces }) {
    this.root = root;
    this.audio = audio;
    this.el = document.createElement('div');
    this.el.id = 'menu';
    this.el.innerHTML = TEMPLATE;
    root.appendChild(this.el);

    this.board = document.createElement('div');
    this.board.id = 'scoreboard';
    root.appendChild(this.board);

    this.lockPrompt = document.createElement('div');
    this.lockPrompt.id = 'lock-prompt';
    this.lockPrompt.textContent = 'Click to resume';
    root.appendChild(this.lockPrompt);

    this.onStart = null;
    this.onResume = null;
    this.onRestart = null;
    this.onQuitToMenu = null;
    this.onSettingChanged = null;

    this._listening = null;

    this._wire();
    const deployment = document.createElement('div');
    deployment.className = 'loadout';
    this.el.prepend(deployment);
    this.loadout = new Loadout(deployment, {
      renderer, audio, surfaces,
      deploy: () => {
        this.audio?.playUI('click');
        this.onStart?.();
      },
      settings: (view) => this.toggleSettings(true, view),
      changeMatch: (key, value) => this._set(key, value)
    });
  }

  _wire() {
    const q = (s) => this.el.querySelector(s);
    this.dom = {
      sub: q('.title-block .sub'),
      panel: q('.panel'),
      panelBody: q('.panel .body'),
      btnPrimary: q('#mi-primary'),
      btnSettings: q('#mi-settings'),
      btnRestart: q('#mi-restart'),
      btnQuit: q('#mi-quit')
    };

    for (const b of this.el.querySelectorAll('.menu-item')) {
      b.addEventListener('mouseenter', () => this.audio?.playUI('hover'));
    }

    this.dom.btnPrimary.addEventListener('click', () => {
      this.audio?.playUI('click');
      this.onResume?.();
    });
    this.dom.btnSettings.addEventListener('click', () => {
      this.audio?.playUI('click');
      this.toggleSettings();
    });
    q('#mi-controls').addEventListener('click', () => {
      this.audio?.playUI('click');
      this.toggleSettings(true, 'controls');
    });
    for (const button of this.dom.panel.querySelectorAll('[data-view]')) {
      button.addEventListener('click', () => this.toggleSettings(true, button.dataset.view));
    }
    q('.panel .close').addEventListener('click', () => this.toggleSettings(false));
    this.dom.panel.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.toggleSettings(false);
    });
    this.dom.btnRestart.addEventListener('click', () => {
      this.audio?.playUI('click');
      this.onRestart?.();
    });
    this.dom.btnQuit.addEventListener('click', () => {
      this.audio?.playUI('back');
      this.onQuitToMenu?.();
    });

    // Rebinding grabs the next key or mouse button pressed.
    window.addEventListener('keydown', (e) => {
      if (!this._listening) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== 'Escape') this._applyBind(this._listening, e.code);
      this._stopListening();
    }, true);
    window.addEventListener('mousedown', (e) => {
      if (!this._listening) return;
      if (e.target instanceof Element && e.target.closest('.panel-header, .bind-key')) {
        this._stopListening();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this._applyBind(this._listening, `Mouse${e.button}`);
      this._stopListening();
    }, true);
  }

  _applyBind(action, code) {
    const binds = { ...Settings.data.keybinds, [action]: code };
    Settings.set('keybinds', binds);
    const el = this.el.querySelector(`.bind-key[data-action="${action}"]`);
    if (el) el.textContent = keyLabel(code);
    // Ctrl is the browser's, not ours. Ctrl+W closes the tab, Ctrl+T opens
    // one, Ctrl+D bookmarks — and none of those keydowns ever reach the page,
    // so no amount of preventDefault stops them. The player can still choose
    // it; they just get told what it costs.
    const ctrl = code === 'ControlLeft' || code === 'ControlRight';
    if (el instanceof HTMLButtonElement && ctrl && Settings.data.captureShortcuts !== true) {
      el.classList.add('bind-risky');
      el.title = 'The browser keeps Ctrl shortcuts. Held with W this closes the tab, '
        + 'and a page cannot prevent it. Turn on "Hold browser shortcuts" to take them.';
    } else if (el instanceof HTMLButtonElement) {
      el.classList.remove('bind-risky');
      el.title = '';
    }
    this.audio?.playUI('click');
  }

  _stopListening() {
    const el = this.el.querySelector('.bind-key.listening');
    if (el) {
      el.classList.remove('listening');
      el.textContent = keyLabel(Settings.data.keybinds[this._listening]);
    }
    this._listening = null;
  }

  // ------------------------------------------------------------- settings

  _updateStamp() {
    const build = typeof __BUILD_STAMP__ === 'string' ? __BUILD_STAMP__ : 'dev';
    const mouse = Settings.data.controls === 'keyboard' ? 'keyboard only'
      : Settings.data.rawInput ? 'pointer lock · raw input on' : 'pointer lock';
    this.dom.panel.querySelector('.build-stamp').textContent = `Build ${build} · ${mouse}`;
  }

  _buildSettings() {
    this._updateStamp();
    const body = this.dom.panelBody;
    body.innerHTML = '';

    body.appendChild(this._group('Display', [
      this._toggle('Competitive', Settings.data.competitive, (v) => {
        this._set('competitive', v);
        this._buildSettings();
        body.querySelector('[aria-label="Competitive"]')?.focus({ preventScroll: true });
      }, 'Native resolution, reduced camera shake and no lens effects. Switch off to restore your settings.'),
      !Settings.data.competitive && this._slider('Quality', 1, 10, 1, Settings.qualityLevel,
        (v) => this._set('quality', v),
        (v) => `${v}${v === 3 ? ' · Native' : v === 4 ? ' (ultra)' : ''}${v >= 5 ? ` · ${QUALITY_LEVELS[v - 1].renderScale}x` : ''}`,
        'Level 3 targets 60 FPS at native resolution. Level 4 adds temporal smoothing, ambient occlusion and finer shadows.'),
      this._slider('Field of view', 70, 110, 1, Settings.data.fov,
        (v) => this._set('fov', v), (v) => `${v}°`),
      this._slider('Viewmodel FOV', 50, 80, 1, Settings.data.viewmodelFov,
        (v) => this._set('viewmodelFov', v), (v) => `${v}°`),
      !Settings.data.competitive && this._toggle('Dynamic resolution', Settings.data.dynamicResolution,
        (v) => this._set('dynamicResolution', v),
        'Lowers resolution when needed to keep motion smooth.'),
      this._toggle('Enemy markers', Settings.data.enemyMarkers,
        (v) => this._set('enemyMarkers', v), 'Mark visible opponents and show the distance near your sights.'),
      this._toggle('Show radar', Settings.data.showRadar,
        (v) => this._set('showRadar', v),
        'See recent gunfire. Three kills in one life reveal enemy positions for 12 seconds.'),
      this._toggle('Show performance', Settings.data.showFps,
        (v) => this._set('showFps', v))
    ]));

    if (!Settings.data.competitive) body.appendChild(this._group('Image', [
      // Its own control rather than a property of the quality preset. Motion
      // blur is the most divisive effect in the pipeline and the one most
      // likely to be read as the game stuttering, so it cannot only be
      // reachable by dropping every other setting with it.
      this._segment('Motion blur', ['off', 'low', 'high'],
        Settings.data.overrides?.motionBlur ?? Settings.preset.motionBlur,
        (v) => this._setOverride('motionBlur', v)),
      this._slider('Film grain', 0, 1, 0.05, Settings.data.filmGrain,
        (v) => this._set('filmGrain', v), pct),
      this._slider('Chromatic aberration', 0, 1, 0.05, Settings.data.chromaticAberration,
        (v) => this._set('chromaticAberration', v), pct),
      this._slider('Vignette', 0, 1, 0.05, Settings.data.vignette,
        (v) => this._set('vignette', v), pct),
      this._slider('Camera shake', 0, 1.5, 0.05, Settings.data.cameraShake,
        (v) => this._set('cameraShake', v), pct)
    ]));

    body.appendChild(this._group('Input', [
      this._slider('Sensitivity', 0.1, 3, 0.05, Settings.data.sensitivity,
        (v) => this._set('sensitivity', v), (v) => v.toFixed(2)),
      this._slider('ADS multiplier', 0.2, 1.4, 0.02, Settings.data.adsMultiplier,
        (v) => this._set('adsMultiplier', v), (v) => v.toFixed(2)),
      this._toggle('Invert vertical', Settings.data.invertY, (v) => this._set('invertY', v)),
      this._toggle('Hold browser shortcuts', Settings.data.captureShortcuts === true,
        (v) => this._setCaptureShortcuts(v),
        'Goes fullscreen on deploy so the game can keep Ctrl+W, Ctrl+T and '
        + 'Ctrl+N instead of the browser. This is the only way to bind crouch '
        + 'to Ctrl safely — turning it on offers to do that for you. Escape '
        + 'and F11 always stay yours.'),
      this._toggle('Raw mouse input', Settings.data.rawInput === true,
        (v) => this._set('rawInput', v),
        'Skips pointer acceleration for aiming. Leave off if the cursor ever '
        + 'gets stuck in a region of the screen after a match.')
    ]));

    body.appendChild(this._group('Audio', [
      this._slider('Master volume', 0, 1, 0.05, Settings.data.masterVolume,
        (v) => this._set('masterVolume', v), pct)
    ]));

    body.appendChild(this._group('Match', [
      this._segment('AI difficulty', DIFFICULTIES,
        Settings.data.difficulty, (v) => this._set('difficulty', v),
        'Changes reaction speed and accuracy on the next deploy.'),
      this._segment('Time of day', TIMES,
        Settings.data.timeOfDay ?? 'day', (v) => this._set('timeOfDay', v),
        'Changes lighting immediately.')
    ]));

    const binds = document.createElement('div');
    binds.className = 'group bindings';
    const help = document.createElement('p');
    help.className = 'controls-help';
    const duck = Settings.data.keybinds.crouch === 'KeyC' ? 'Tap C to duck or stand while holding ⌘. ' : '';
    const command = COMMAND_KEYS.length
      ? 'Hold ⌘ to aim and tap X to fire. ' + duck + 'Release ⌘ before pressing W or R to avoid closing or reloading the tab. '
      : '';
    const laptop = Settings.data.controls !== 'mouse'
      ? command + 'Use arrows to look, X to fire and Z to toggle aim. Custom bindings override these shortcuts. '
      : '';
    help.textContent = laptop + 'Select a binding, then press a key or mouse button. Esc cancels. '
      + 'Slide while sprinting. With a grenade equipped, hold fire for range and release to throw.';
    binds.appendChild(help);
    const bt = document.createElement('div');
    bt.className = 'group-title';
    bt.textContent = 'Key bindings';
    binds.appendChild(bt);
    for (const [action, label] of BIND_ORDER) {
      const row = document.createElement('div');
      row.className = 'bind-row';
      const l = document.createElement('label');
      l.textContent = label;
      const k = document.createElement('button');
      k.className = 'bind-key';
      k.dataset.action = action;
      k.textContent = keyLabel(Settings.data.keybinds[action]);
      k.setAttribute('aria-label', 'Rebind ' + label);
      k.addEventListener('click', (e) => {
        e.stopPropagation();
        this._stopListening();
        this._listening = action;
        k.classList.add('listening');
        k.textContent = 'PRESS…';
        this.audio?.playUI('hover');
      });
      row.append(l, k);
      binds.appendChild(row);
    }
    body.appendChild(binds);

    const reset = document.createElement('button');
    reset.className = 'menu-item';
    reset.style.fontSize = '13px';
    reset.innerHTML = '<span>Reset all settings</span>';
    reset.addEventListener('click', () => {
      Settings.reset();
      this.loadout.refresh();
      this._buildSettings();
      this.onSettingChanged?.('*');
      this.audio?.playUI('back');
    });
    body.appendChild(reset);
  }

  _set(key, value) {
    Settings.set(key, value);
    if (key === 'rawInput') this._updateStamp();
    this.onSettingChanged?.(key, value);
    this.audio?.playUI('click');
  }

  /**
   * Pin one property of the quality preset without changing the preset.
   *
   * `Settings.preset` is the preset spread under `overrides`, so writing here
   * survives a preset change and keeps the player's choice about an individual
   * effect separate from their choice about how hard to push the machine.
   */
  _setOverride(key, value) {
    Settings.set('overrides', { ...Settings.data.overrides, [key]: value });
    this.onSettingChanged?.('quality', value);
    this.audio?.playUI('click');
  }

  /**
   * Turning shortcut capture on is what makes Ctrl safe to bind, so offer the
   * bind with it rather than making the player find the connection. Turning it
   * off has to take the bind back, or crouch-walking closes the tab again the
   * moment the protection is gone.
   */
  _setCaptureShortcuts(on) {
    this._set('captureShortcuts', on);
    const crouch = Settings.data.keybinds.crouch;
    if (on && crouch === 'KeyC') {
      this._applyBind('crouch', 'ControlLeft');
    } else if (!on && (crouch === 'ControlLeft' || crouch === 'ControlRight')) {
      this._applyBind('crouch', 'KeyC');
    }
  }

  _group(title, rows) {
    const g = document.createElement('div');
    g.className = 'group';
    const t = document.createElement('div');
    t.className = 'group-title';
    t.textContent = title;
    g.appendChild(t);
    for (const r of rows) if (r) g.appendChild(r);
    return g;
  }

  _row(label) {
    const row = document.createElement('div');
    row.className = 'setting';
    const l = document.createElement('label');
    l.textContent = label;
    const c = document.createElement('div');
    c.className = 'control';
    row.append(l, c);
    return { row, control: c };
  }

  _slider(label, min, max, step, value, onChange, format = (v) => String(v), hint = '') {
    const { row, control } = this._row(label);
    if (hint) {
      const h = document.createElement('span');
      h.className = 'setting-hint';
      h.textContent = hint;
      row.querySelector('label').appendChild(h);
    }
    control.append(...settingSlider({ label, min, max, step, value, onChange, format }));
    return row;
  }

  _toggle(label, value, onChange, hint = '') {
    const { row, control } = this._row(label);
    if (hint) {
      const h = document.createElement('span');
      h.className = 'setting-hint';
      h.textContent = hint;
      row.querySelector('label').appendChild(h);
    }
    const t = document.createElement('button');
    t.setAttribute('role', 'switch');
    t.setAttribute('aria-label', label);
    t.setAttribute('aria-checked', String(value));
    t.className = `toggle${value ? ' on' : ''}`;
    t.addEventListener('click', () => {
      const next = !t.classList.contains('on');
      t.classList.toggle('on', next);
      t.setAttribute('aria-checked', String(next));
      onChange(next);
    });
    control.append(t);
    return row;
  }

  _segment(label, options, value, onChange, hint = '') {
    const { row, control } = this._row(label);
    if (hint) {
      const h = document.createElement('span');
      h.className = 'setting-hint';
      h.textContent = hint;
      row.querySelector('label').appendChild(h);
    }
    const seg = document.createElement('div');
    seg.className = 'seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', label);
    for (const opt of options) {
      const b = document.createElement('button');
      b.textContent = opt;
      b.className = opt === value ? 'on' : '';
      b.setAttribute('aria-pressed', String(opt === value));
      b.addEventListener('click', () => {
        for (const child of seg.children) {
          child.classList.toggle('on', child === b);
          child.setAttribute('aria-pressed', String(child === b));
        }
        onChange(opt);
      });
      seg.appendChild(b);
    }
    control.append(seg);
    return row;
  }

  // --------------------------------------------------------------- states

  showStart() {
    this.el.classList.add('starting', 'show');
    this.loadout.refresh();
    this.hideBoard();
    this.hideLockPrompt();
  }

  showPause() {
    this.el.classList.remove('starting');
    this.el.classList.add('show');
    this.dom.sub.textContent = this.loadout.weapon.name + ' · ' + this.loadout.mode.title;
  }

  hide() {
    this.el.classList.remove('show');
    this.toggleSettings(false);
  }

  get visible() { return this.el.classList.contains('show'); }

  get settingsOpen() { return this.dom.panel.open; }

  toggleSettings(force = !this.settingsOpen, view = 'settings') {
    this._stopListening();
    const { panel, panelBody } = this.dom;
    if (!force) {
      if (panel.open) {
        panel.close();
        this.loadout.refresh();
      }
      return;
    }
    if (!panel.open) this._buildSettings();
    panel.dataset.view = view;
    for (const button of panel.querySelectorAll('[data-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.view === view));
    }
    if (!panel.open) panel.showModal();
    panelBody.scrollTop = 0;
    panel.querySelector('.panel-header [aria-pressed="true"]').focus();
  }

  showLockPrompt() { this.lockPrompt.classList.add('show'); }
  hideLockPrompt() { this.lockPrompt.classList.remove('show'); }

  // ---------------------------------------------------------- scoreboard

  showBoard({ result, scoreA, scoreB, rows, reason, live = false }) {
    const outcome = result === 'Victory' ? 'win' : result === 'Defeat' ? 'loss' : '';
    const best = rows.find(row => row.self)?.bestStreak ?? 0;
    this.board.innerHTML = `
      <div class="board">
        <div class="result ${outcome}">${result}</div>
        <div class="final">${scoreA} eliminated &nbsp;·&nbsp; ${scoreB} lost &nbsp;·&nbsp; Best streak ${best} &nbsp;·&nbsp; ${reason}</div>
        <table>
          <thead>
            <tr><th>Operator</th><th>Kills</th><th>Deaths</th><th>K/D</th><th>Headshots</th><th>Accuracy</th></tr>
          </thead>
          <tbody>
            ${rows.map((r) => `
              <tr class="${r.self ? 'self ' : ''}team-${r.team.toLowerCase()}">
                <td>${r.name}</td>
                <td>${r.kills}</td>
                <td>${r.deaths}</td>
                <td>${(r.kills / Math.max(1, r.deaths)).toFixed(2)}</td>
                <td>${r.headshots}</td>
                <td>${r.accuracy === null ? '—' : `${Math.round(r.accuracy * 100)}%`}</td>
              </tr>`).join('')}
          </tbody>
        </table>
        ${live ? '' : `
        <div class="actions">
          <button id="board-again">Play again</button>
          <button id="board-menu">Main menu</button>
        </div>`}
      </div>`;
    this.board.classList.add('show');
    if (live) return;
    this.board.querySelector('#board-again').addEventListener('click', () => {
      this.audio?.playUI('click');
      this.onRestart?.();
    });
    this.board.querySelector('#board-menu').addEventListener('click', () => {
      this.audio?.playUI('back');
      this.onQuitToMenu?.();
    });
  }

  hideBoard() { this.board.classList.remove('show'); }
  get boardVisible() { return this.board.classList.contains('show'); }
}

function pct(v) { return `${Math.round(v * 100)}%`; }

const TEMPLATE = /* html */`
<div class="menu-inner">
  <div class="title-block">
    <div class="eyebrow">Match paused</div>
    <h2>Stand by</h2>
    <div class="sub"></div>
  </div>
  <div class="menu-list">
    <button class="menu-item" id="mi-primary"><span>Resume</span><span class="hint">ENTER</span></button>
    <button class="menu-item" id="mi-controls">Controls</button>
    <button class="menu-item" id="mi-settings"><span>Settings</span><span class="hint">O</span></button>
    <button class="menu-item" id="mi-restart"><span>Restart match</span><span class="hint"></span></button>
    <button class="menu-item" id="mi-quit"><span>Abandon match</span><span class="hint">Q</span></button>
  </div>
</div>
<dialog class="panel" aria-label="Game preferences">
  <div class="panel-header">
    <button data-view="settings">Settings</button>
    <button data-view="controls">Controls</button>
    <button class="close" aria-label="Close">×</button>
  </div>
  <div class="body"></div>
  <div class="build-stamp"></div>
</dialog>
`;
