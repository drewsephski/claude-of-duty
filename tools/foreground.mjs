// Keep both the real window dimensions and the requested device-pixel
// workload. A fitted backing store is not evidence of physical 1:1 scanout.
export async function foreground(page, mode) {
  await page.bringToFront();
  if (mode === 'fullscreen') {
    await page.evaluate(() => document.documentElement.requestFullscreen());
    await page.waitForTimeout(1600);
  }
  const display = await page.evaluate(() => ({
    width: innerWidth, height: innerHeight, screen: [screen.width, screen.height],
    dpr: devicePixelRatio, fullscreen: !!document.fullscreenElement
  }));
  const scale = Math.min(1, display.width/1440, display.height/900);
  const client = await page.context().newCDPSession(page);
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 2, mobile: false, scale
  });
  await page.evaluate(info => { window.displayInfo = info; }, { ...display, scale });
}
