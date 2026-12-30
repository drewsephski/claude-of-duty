import { POSTS } from '../world/Towers.js';

export const STREET = { id: 'street', title: 'Street battle', score: 30, minutes: 10, rivals: 6 };
export const TOWERS = { id: 'towers', title: 'Sniper towers', score: 12, minutes: 5, rivals: POSTS.length };
export const DUEL = { id: 'duel', title: '1v1 Duel', score: 7, minutes: 5, rivals: 1 };
export const MODES = [STREET, TOWERS, DUEL];

// The six street opponents can focus fire. Give the two easier settings
// more recovery time without changing saved preferences or marksman aim.
const SKILL = {
  recruit: [.12, .19], regular: [.21, .35], veteran: [.58, .82], elite: [.78, .98]
};
const MARKSMAN_SKILL = { ...SKILL, recruit: [.18, .38], regular: [.38, .62] };
const STREET_SKILL = { ...SKILL, recruit: [.01, .09], regular: [.11, .22] };

export function skillRange(mode, difficulty) {
  const levels = mode === STREET ? STREET_SKILL : mode === TOWERS ? MARKSMAN_SKILL : SKILL;
  return Object.hasOwn(levels, difficulty) ? levels[difficulty] : levels.regular;
}
