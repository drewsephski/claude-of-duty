// Focus stays on the trigger while the list is open. Escape cancels a
// keyboard preview without changing the match or firing a menu shortcut.
export function matchChoice(name, label, options, onChange) {
  const root = document.createElement('div');
  root.className = 'match-choice';
  const id = 'match-' + name;
  root.innerHTML = `
    <span id="${id}-label">${label}</span>
    <button type="button" role="combobox" aria-labelledby="${id}-label"
        aria-controls="${id}" aria-expanded="false" aria-haspopup="listbox"></button>
    <div id="${id}" role="listbox" aria-labelledby="${id}-label" hidden></div>`;
  const trigger = root.querySelector('button');
  const list = root.querySelector('div');
  let selected = 0, active = 0;
  const items = options.map((value, i) => {
    const item = document.createElement('div');
    item.id = id + '-' + value;
    item.setAttribute('role', 'option');
    item.textContent = value;
    item.onpointermove = () => highlight(i);
    item.onclick = () => choose(i);
    list.append(item);
    return item;
  });

  function highlight(i) {
    items[active].classList.remove('active');
    active = (i + items.length) % items.length;
    items[active].classList.add('active');
    trigger.setAttribute('aria-activedescendant', items[active].id);
  }

  function set(value) {
    selected = Math.max(0, options.indexOf(value));
    trigger.textContent = options[selected];
    items.forEach((item, i) => item.setAttribute('aria-selected', String(i === selected)));
  }

  function open() {
    trigger.focus({ preventScroll: true });
    list.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    highlight(selected);
  }

  function close() {
    list.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-activedescendant');
  }

  function choose(i) {
    close();
    if (i === selected) return;
    set(options[i]);
    onChange(name, options[i]);
  }

  trigger.onclick = () => list.hidden ? open() : close();
  trigger.onblur = close;
  list.onmousedown = event => event.preventDefault();
  trigger.onkeydown = event => {
    const { key } = event;
    if (key === 'Tab') return close();
    if (event.metaKey || event.ctrlKey) return;
    if (key === 'Escape' && !list.hidden) close();
    else if (key === 'Enter' || key === ' ') {
      if (!event.repeat) list.hidden ? open() : choose(active);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      if (list.hidden) open();
      if (key === 'Home' || key === 'End') highlight(key === 'Home' ? 0 : items.length - 1);
      else highlight(active + (key === 'ArrowDown' ? 1 : -1));
    } else if (!list.hidden && key.length === 1) {
      const match = options.findIndex(v => v.startsWith(key.toLowerCase()));
      if (match >= 0) highlight(match);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { name, root, set, close };
}

// Integer ticks keep fractional steps stable. Preview expensive changes
// (notably reallocating all render targets) while dragging and commit once.
export function settingSlider({ label, min, max, step, value, format, onChange }) {
  const rail = document.createElement('div');
  rail.className = 'setting-slider';
  rail.tabIndex = 0;
  rail.setAttribute('role', 'slider');
  rail.setAttribute('aria-label', label);
  rail.setAttribute('aria-valuemin', String(min));
  rail.setAttribute('aria-valuemax', String(max));
  const readout = document.createElement('span');
  readout.className = 'readout';
  const ticks = Math.round((max - min) / step);
  let tick = Math.round((value - min) / step);
  function preview(next) {
    tick = Math.min(ticks, Math.max(0, Math.round(next)));
    const number = Number((min + step * tick).toFixed(4));
    rail.style.setProperty('--fill', tick / ticks * 100 + '%');
    rail.setAttribute('aria-valuenow', String(number));
    rail.setAttribute('aria-valuetext', format(number));
    readout.textContent = format(number);
  }
  function commit() {
    const next = Number(rail.getAttribute('aria-valuenow'));
    if (value === next) return;
    value = next;
    onChange(value);
  }
  const offset = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 5, PageDown: -5 };
  rail.onkeydown = event => {
    const key = event.key;
    if (key !== 'Home' && key !== 'End' && !Object.hasOwn(offset, key)) return;
    event.preventDefault();
    event.stopPropagation();
    preview(key === 'Home' ? 0 : key === 'End' ? ticks : tick + offset[key]);
    commit();
  };
  function drag(event) {
    const rect = rail.getBoundingClientRect();
    preview((event.clientX - rect.left) * ticks / rect.width);
  }
  rail.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    rail.focus({ preventScroll: true });
    rail.setPointerCapture(event.pointerId);
    drag(event);
  };
  rail.onpointermove = event => { if (rail.hasPointerCapture(event.pointerId)) drag(event); };
  rail.onpointerup = event => {
    if (!rail.hasPointerCapture(event.pointerId)) return;
    drag(event);
    commit();
  };
  rail.onlostpointercapture = () => preview((value - min) / step);
  preview(tick);
  return [rail, readout];
}
