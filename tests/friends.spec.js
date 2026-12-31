import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

// Opt in explicitly. This test uses public signaling and two independent
// browser profiles. No mocked game server or in-page message bridge.
test('friends connect, trade shots, respawn and leave a private room', async ({ browser, page }) => {
  test.skip(process.env.GAME_ONLINE !== '1', 'Requires access to the signaling service');
  const host = await boot(page);
  const guest = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  try {
    await page.getByRole('button', { name: 'Play a friend' }).click();
    const address = page.locator('.friends .address');
    await expect(address).toHaveText(/^[a-f0-9]{16}$/);
    const code = await address.textContent();
    const remote = await boot(guest, '#duel=bazaar-' + code);
    await guest.getByRole('button', { name: 'Join duel' }).click();
    await guest.locator('.friends [data-id="smg"]').click();
    const both = fn => Promise.all([page, guest].map(fn));
    await both(async p => {
      const ready = p.getByRole('button', { name: 'Ready up' });
      await expect(ready).toBeEnabled({ timeout: 42000 });
      await ready.click();
    });
    await expect(page.locator('#friend-state')).toHaveAttribute('data-loadout', /MK18.*VS.*VX-9/);
    await both(p => p.waitForFunction(() => window.__game.match.elapsed > 1.5));
    expect(await page.evaluate(() => {
      const { history, presented } = window.__game.online;
      return [history.hitboxes.length, presented.hitboxes.length];
    })).toEqual([11, 11]);
    expect(await both(p => p.evaluate(() => window.__game.online.room.route)))
      .toEqual([expect.stringMatching(/^(Direct|Relay)$/), expect.stringMatching(/^(Direct|Relay)$/)]);
    const links = await both(p => p.evaluate(() => {
      const { room, rival } = window.__game.online;
      return [room.motion?.readyState, room.motion?.ordered, room.motion?.maxRetransmits, room.binaryMotion, rival.rig.weaponId];
    }));
    expect(links).toEqual([['open', false, 0, true, 'smg'], ['open', false, 0, true, 'carbine']]);
    // Delay and drop some movement updates independently of reliable shots.
    await guest.evaluate(() => {
      const { room } = window.__game.online;
      const send = room.sendPose.bind(room);
      let n = 0;
      room.sendPose = pose => {
        n++;
        if (n % 9) setTimeout(() => send(pose), n % 3 ? 45 : 90);
      };
    });
    const state = p => p.evaluate(() => {
      const g = window.__game;
      return [g.match.scores.A, g.match.scores.B, g.director.agents.length, g.director.characters.length];
    });
    expect(await both(state)).toEqual([[0,0,0,1], [0,0,0,1]]);
    // Put both controllers in an open stretch and let normal aim and
    // trigger input travel through WebRTC and the host's world raycasts.
    const placePair = async () => {
      await both((p, i) => p.evaluate(i => {
        // The test deliberately relocates both peers. Move the receiving
        // validation anchor too, without bypassing any subsequent checks.
        const { online, player, match } = window.__game;
        online.position.set(i ? -1.5 : 1.5, .12, -18);
        online.motion.clear();
        online.poses.length = 0;
        online.poseStart = match.elapsed;
        window.__harness.teleport(i ? 1.5 : -1.5, .12, -18);
        player.yaw = i ? Math.PI / 2 : -Math.PI / 2;
        player.pitch = -.10;
      }, i));
      await both(p => p.waitForFunction(() => Math.abs(window.__game.online.rival.position.z + 18) < .05));
    };
    // A busy peer may finish its respawn before Playwright observes the
    // brief dead state. Player.deaths increments only on a lethal hit.
    const firstDeath = p => p.waitForFunction(() => window.__game.player.deaths === 1, null, { timeout: 5000 });
    await placePair();
    await guest.evaluate(() => window.__harness.fire(true));
    await firstDeath(page);
    await guest.evaluate(() => window.__harness.fire(false));
    await expect.poll(() => both(state)).toEqual([[0,1,0,1], [1,0,0,1]]);
    await both(p => p.waitForFunction(() => window.__game.player.alive && window.__game.online.rival.alive));
    // Reverse directions, then play to a real clock expiry and rematch.
    await page.waitForFunction(() => window.__game.player.spawnProtect <= 0);
    await placePair();
    await page.evaluate(() => window.__harness.fire(true));
    await firstDeath(guest);
    await page.evaluate(() => { window.__harness.fire(false); window.__game.match.timeLeft = .25; });
    await expect.poll(() => both(state)).toEqual([[1,1,0,1], [1,1,0,1]]);
    await both(p => expect(p.locator('.board .result')).toHaveText('Draw'));
    await both(p => p.locator('#board-again').click());
    await both(p => p.waitForFunction(() => window.__game.match.elapsed > .2));
    expect(await both(state)).toEqual([[0,0,0,1], [0,0,0,1]]);
    // A player cannot keep immunity while attacking on a fresh life.
    await expect(page.locator('#friend-protection')).toBeVisible();
    await page.evaluate(() => window.__harness.fire(true));
    await page.waitForFunction(() => window.__game.weapon.totalShots > 0);
    await page.evaluate(() => window.__harness.fire(false));
    await expect(page.locator('#friend-protection')).toBeHidden();
    await guest.waitForFunction(() => !window.__game.online.rival.spawnProtected);
    // A transient send failure drops movement without queuing it ahead
    // of a reliable shot. A lost channel can use a healthy ordered link.
    expect(await page.evaluate(() => {
      const { room } = window.__game.online;
      const fallback = [];
      let error = 'OperationError';
      const motion = {
        readyState: 'open', bufferedAmount: 0,
        send() { throw new DOMException('Stream unavailable', error); },
        close() { this.readyState = 'closed'; }
      };
      const transport = Object.assign(Object.create(Object.getPrototypeOf(room)), {
        motion, remoteMotion: true, connected: true, round: 4,
        connection: { open: true, dataChannel: { readyState: 'open', bufferedAmount: 0 },
          send: data => fallback.push(data.stamp) }
      });
      const busy = transport.sendPose({ stamp: 1 });
      error = 'InvalidStateError';
      const closed = transport.sendPose({ stamp: 2 });
      transport.connection.dataChannel = null;
      const offline = transport.sendPose({ stamp: 3 });
      return [busy, closed, offline, fallback];
    })).toEqual([false, true, false, [2]]);
    // Close the actual movement stream and observe both peers receiving
    // fresh poses via the surviving reliable link before testing pause.
    await page.evaluate(() => window.__game.online.room.motion.close());
    await both(p => p.waitForFunction(() => window.__game.online.room.motion.readyState === 'closed'));
    await both(async p => {
      const count = await p.evaluate(() => window.__game.online.metrics.received);
      await p.waitForFunction(n => window.__game.online.metrics.received > n + 5, count);
    });
    await page.keyboard.press('Escape');
    await guest.waitForFunction(() => window.__game.online.remotePaused);
    await page.keyboard.press('q');
    await expect(guest.locator('.friends .status')).toContainText(/left|disconnect|lost/i);
    host.assertClean();
    remote.assertClean();
  } finally {
    await guest.close();
  }
});
