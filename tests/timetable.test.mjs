import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/timetable.ts — RSS to ICS conversion', () => {
  it('handles invalid pubDate gracefully instead of throwing RangeError', async () => {
    const { convertRssToIcs } = await loadProjectModule('src/utils/timetable.ts');
    const rss = `<rss><channel><item><title>Cours Test</title><pubDate>not-a-valid-date</pubDate><description>Salle A</description></item></channel></rss>`;
    assert.doesNotThrow(() => convertRssToIcs(rss));
    const ics = convertRssToIcs(rss);
    assert.ok(ics.includes('BEGIN:VCALENDAR'));
    assert.ok(ics.includes('END:VCALENDAR'));
  });

  it('escapes RFC 5545 special characters (backslash, comma, semicolon, newlines) in SUMMARY/DESCRIPTION', async () => {
    const { convertRssToIcs } = await loadProjectModule('src/utils/timetable.ts');
    const rss = `<rss><channel><item><title>Math, Algèbre; Partie 1\\2</title><pubDate>Mon, 02 Feb 2026 09:00:00 GMT</pubDate><description>Ligne 1\nLigne 2; Salle B, 2e</description></item></channel></rss>`;
    const ics = convertRssToIcs(rss);
    assert.ok(ics.includes('SUMMARY:Math\\, Algèbre\\; Partie 1\\\\2'), `Unexpected ICS: ${ics}`);
    assert.ok(!ics.includes('\nBEGIN:VEVENT\r\nSUMMARY:Math, '));
    assert.ok(ics.includes('DESCRIPTION:Ligne 1\\nLigne 2\\; Salle B\\, 2e'));
  });
});

describe('src/utils/timetable.ts — extractValidCalendarContent', () => {
  it('wraps bare VEVENT payloads into a valid VCALENDAR or extracts complete VCALENDAR', async () => {
    const { extractValidCalendarContent, parseIcsEvents } = await loadProjectModule('src/utils/timetable.ts');
    const bare = 'BEGIN:VEVENT\r\nUID:1\r\nDTSTART:20260202T090000Z\r\nDTEND:20260202T100000Z\r\nSUMMARY:CM Philo\r\nEND:VEVENT';
    const extracted = extractValidCalendarContent(bare);
    assert.ok(extracted);
    assert.ok(extracted.includes('BEGIN:VCALENDAR'));
    assert.ok(extracted.includes('END:VCALENDAR'));

    const events = parseIcsEvents(extracted, new Date('2026-02-01T00:00:00Z'), new Date('2026-02-05T00:00:00Z'));
    assert.equal(events.length, 1);
    assert.equal(events[0].title, 'CM Philo');
  });

  it('rejects HTML error pages', async () => {
    const { extractValidCalendarContent } = await loadProjectModule('src/utils/timetable.ts');
    assert.equal(extractValidCalendarContent('<!doctype html><html><body>404</body></html>'), null);
  });
});

describe('src/utils/timetable.ts — parseIcsEvents resilience & classification', () => {
  it('continues parsing remaining events when one VEVENT is malformed', async () => {
    const { parseIcsEvents } = await loadProjectModule('src/utils/timetable.ts');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:bad',
      'SUMMARY:Broken without dates',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:good',
      'DTSTART:20260202T100000Z',
      'DTEND:20260202T120000Z',
      'SUMMARY:CM Analyse',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsEvents(ics, new Date('2026-02-01T00:00:00Z'), new Date('2026-02-10T00:00:00Z'));
    assert.equal(events.length, 1);
    assert.equal(events[0].title, 'CM Analyse');
  });

  it('caps RRULE expansion iterations to prevent infinite loops or DoS on extreme frequencies', async () => {
    const { parseIcsEvents } = await loadProjectModule('src/utils/timetable.ts');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:spam',
      'DTSTART:20200101T080000Z',
      'DTEND:20200101T080100Z',
      'RRULE:FREQ=MINUTELY',
      'SUMMARY:Infinite Spam',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const t0 = Date.now();
    const events = parseIcsEvents(ics, new Date('2026-02-01T00:00:00Z'), new Date('2026-02-05T00:00:00Z'));
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 2000, `RRULE expansion took too long: ${elapsed}ms`);
    assert.ok(events.length <= 2000);
  });

  it('uses word boundaries for TD/TP classification so HTTP or ÉTUDE is not misclassified', async () => {
    const { parseIcsEvents } = await loadProjectModule('src/utils/timetable.ts');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:1',
      'DTSTART:20260202T090000Z',
      'DTEND:20260202T100000Z',
      'SUMMARY:Protocole HTTP et Réseaux',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:2',
      'DTSTART:20260202T110000Z',
      'DTEND:20260202T120000Z',
      'SUMMARY:Étude de cas',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:3',
      'DTSTART:20260202T140000Z',
      'DTEND:20260202T160000Z',
      'SUMMARY:TD Algèbre linéaire',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:4',
      'DTSTART:20260202T160000Z',
      'DTEND:20260202T180000Z',
      'SUMMARY:TP Chimie',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseIcsEvents(ics, new Date('2026-02-01T00:00:00Z'), new Date('2026-02-05T00:00:00Z'));
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    assert.equal(byId['1'].category, 'cm');
    assert.equal(byId['2'].category, 'cm');
    assert.equal(byId['3'].category, 'td');
    assert.equal(byId['4'].category, 'tp');
  });
});

describe('src/utils/timetable.ts — fetchCalendarFromUrl scheme validation', () => {
  it('rejects non-http(s)/webcal URLs before performing any network fetch', async () => {
    const env = installBrowserEnv();
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls++;
      return new Response('', { status: 200 });
    };
    try {
      const { fetchCalendarFromUrl } = await loadProjectModule('src/utils/timetable.ts', { fresh: true });
      await assert.rejects(() => fetchCalendarFromUrl('javascript:alert(1)'));
      await assert.rejects(() => fetchCalendarFromUrl('file:///etc/passwd'));
      await assert.rejects(() => fetchCalendarFromUrl('ftp://example.com/cal.ics'));
      assert.equal(fetchCalls, 0);
    } finally {
      env.restore();
    }
  });
});
