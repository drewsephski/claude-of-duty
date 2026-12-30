import { expect, test } from '@playwright/test';
import { chooseScale } from '../src/render/FrameBudget.js';

const frames = seconds => Array(60).fill(seconds);

test('a missed frame does not cause a resize or a 60 Hz oscillation', () => {
  const samples = frames(1 / 60);
  samples[8] = .095;
  expect(chooseScale(.8, 1, samples)).toBe(.8);
  expect(chooseScale(1, 1, samples)).toBe(1);
});

test('recurring stalls engage scaling and sustained headroom restores it gradually', () => {
  const samples = frames(.015);
  samples.fill(.033, 0, 12);
  expect(chooseScale(1, 1, samples)).toBeLessThan(.9);
  expect(chooseScale(.65, 1, frames(.045))).toBe(.55);
  expect(chooseScale(.55, 1, samples)).toBe(.55);
  expect(chooseScale(.55, 1, frames(.012))).toBe(.60);
  expect(chooseScale(.7, .72, frames(.012))).toBe(.72);
});
