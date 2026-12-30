// Use recent frame times in seconds. One hitch must not lower resolution,
// and climbing back up requires sustained headroom, even on a 60 Hz display.
export function chooseScale(scale, ceiling, samples) {
  const target = 1 / 60;
  const sorted = samples.slice().sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length * .5)];
  const p85 = sorted[Math.floor(sorted.length * .85)];
  const floor = Math.min(ceiling, .55);
  if (median > target * 1.055 || p85 > target * 1.18) {
    // Pixel cost scales with area. Leave room for work at fixed resolution.
    const estimate = scale * Math.sqrt(target * .90 / Math.max(median, p85 * .83));
    return Math.max(floor, Math.floor(Math.min(estimate, scale - .05) * 20 + .001) / 20);
  }
  if (scale < ceiling && p85 < target * .82) {
    return Math.min(ceiling, Math.round((scale + .05) * 20) / 20);
  }
  return scale;
}
