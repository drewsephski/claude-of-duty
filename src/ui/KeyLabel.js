const KEY_LABELS = {
  ControlLeft: 'L CTRL', ControlRight: 'R CTRL',
  ShiftLeft: 'L SHIFT', ShiftRight: 'R SHIFT',
  AltLeft: 'L ALT', AltRight: 'R ALT',
  Space: 'SPACE', Escape: 'ESC', Tab: 'TAB',
  Mouse0: 'LMB', Mouse1: 'MMB', Mouse2: 'RMB', Mouse3: 'M4', Mouse4: 'M5',
  WheelUp: 'WHEEL ↑', WheelDown: 'WHEEL ↓'
};

export function keyLabel(code) {
  if (!code || typeof code !== 'string') return '—';
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return code.slice(5).toUpperCase();
  return code.toUpperCase();
}
