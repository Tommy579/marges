import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadProjectModule, closeAllViteServers, PROJECT_ROOT } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/reminders.ts — scheduling math & midnight wraparound', () => {
  it('isReminderSlotDue fires within window on same day and across midnight boundary', async () => {
    const { isReminderSlotDue } = await loadProjectModule('src/utils/reminders.ts');

    // Same-day inside 120-min window
    assert.equal(isReminderSlotDue('09:00', 9 * 60 + 15, 120), true);
    // Before slot
    assert.equal(isReminderSlotDue('09:00', 8 * 60 + 59, 120), false);
    // After window expired
    assert.equal(isReminderSlotDue('09:00', 11 * 60 + 1, 120), false);
    // Midnight wraparound: slot at 23:30 checked at 00:15 (45 min later)
    assert.equal(isReminderSlotDue('23:30', 15, 120), true);
    // Midnight wraparound outside window: slot at 22:00 checked at 00:30 (150 min later)
    assert.equal(isReminderSlotDue('22:00', 30, 120), false);
    // Invalid time format
    assert.equal(isReminderSlotDue('invalid', 600, 120), false);
    assert.equal(isReminderSlotDue('25:99', 600, 120), false);
  });

  it('parseTimeToMinutes compares single-digit hours like 9:00 vs 10:00 numerically', async () => {
    const { parseTimeToMinutes } = await loadProjectModule('src/utils/reminders.ts');
    assert.equal(parseTimeToMinutes('9:00'), 540);
    assert.equal(parseTimeToMinutes('10:00'), 600);
    assert.ok(parseTimeToMinutes('9:00') < parseTimeToMinutes('10:00'));
    assert.equal(parseTimeToMinutes('24:00'), null);
  });

  it('sendCrossPlatformNotification sanitizes unsafe URLs before storing in history or dispatching', async () => {
    const env = installBrowserEnv();
    try {
      const remMod = await loadProjectModule('src/utils/reminders.ts', { fresh: true });
      const { loadPersistentJSON, STORAGE_KEYS } = await loadProjectModule('src/utils/persistence.ts', { fresh: true });

      await remMod.sendCrossPlatformNotification({
        title: 'Test',
        body: 'Body',
        url: 'javascript:alert(1)',
        type: 'cours',
      });
      await remMod.sendCrossPlatformNotification({
        title: 'Test2',
        body: 'Body2',
        url: '//evil.com/phish',
        type: 'philo',
      });

      const history = loadPersistentJSON(STORAGE_KEYS.NOTIFICATIONS_HISTORY, []);
      assert.equal(history.length, 2);
      for (const item of history) {
        assert.ok(!item.url.startsWith('javascript:'), `Unsafe url persisted: ${item.url}`);
        assert.ok(!item.url.startsWith('//'), `Protocol-relative url persisted: ${item.url}`);
        assert.ok(item.url.startsWith('/'), `Expected safe same-origin path, got: ${item.url}`);
      }
    } finally {
      env.restore();
    }
  });
});

describe('public/sw.js — origin & scope safety', () => {
  it('validates notification URLs against self.location.origin and derives fallback from registration.scope', () => {
    const swSrc = fs.readFileSync(path.join(PROJECT_ROOT, 'public/sw.js'), 'utf-8');
    // Must derive scope dynamically instead of hardcoding '/marges/' everywhere
    assert.ok(swSrc.includes('registration.scope') || swSrc.includes('self.registration'), 'sw.js should use registration.scope');
    // Must check same-origin before opening/navigating URLs
    assert.ok(swSrc.includes('self.location.origin'), 'sw.js must validate same-origin URLs');
  });
});
