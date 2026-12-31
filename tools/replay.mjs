// Disposable solo benchmark only. Two real 120 Hz simulation steps per
// submission, even when the browser misses a refresh. Measure real rAF
// intervals, but never interpret this mode as a real-time pacing test.
export function installReplay(tape) {
  const g = window.__game, loop = g.loop;
  let seed = 1234;
  Math.random = () => ((seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296);
  g.time = 0;
  g.startMatch();
  g.player.spawnProtect = 1e9;
  g.match.scoreLimit = g.match.timeLeft = 1e6;
  const render = loop.render;
  window.playback = !!tape;
  const result = window.recording = { inputs: tape?.inputs ?? [], hashes: [] };
  let active = false;
  window.startReplay = () => { active = true; };
  window.endReplay = () => { active = false; };
  loop._advance = () => {
    if (!active) return 0;
    for (let i = 0; i < 2; i++) {
      loop.update(loop.fixedDt, loop.elapsed);
      loop.elapsed += loop.fixedDt;
    }
    return 2;
  };
  loop.elapsed = loop.accumulator = 0;
  loop.render = () => {
    if (!active) return;
    render(1/60, .5, loop.elapsed);
    let hash = 0;
    const mix = v => { hash = Math.imul(hash ^ Math.round(v*1e5), 16777619); };
    const point = p => { mix(p.x); mix(p.y); mix(p.z); };
    point(g.camera.position);
    point(g.camera.quaternion);
    mix(g.camera.quaternion.w);
    mix(g.weapon.totalShots);
    for (const c of g.director.characters) { point(c.position); mix(c.health); }
    result.hashes.push(hash);
  };
}
