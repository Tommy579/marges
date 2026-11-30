import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/calendarProxy.mjs — SSRF protection & proxy validation', () => {
  it('rejects non-http(s) URLs, localhost, loopback, RFC1918, link-local, metadata, and private IPv6', async () => {
    const { validateCalendarProxyTarget } = await loadProjectModule('src/utils/calendarProxy.mjs');

    const blocked = [
      '',
      'not a url',
      'file:///etc/passwd',
      'ftp://example.com/cal.ics',
      'gopher://127.0.0.1:6379/',
      'http://localhost/cal.ics',
      'http://localhost:4321/admin',
      'http://sub.localhost/cal.ics',
      'http://127.0.0.1/cal.ics',
      'http://127.1.2.3/cal.ics',
      'http://0.0.0.0/cal.ics',
      'http://10.0.0.1/cal.ics',
      'http://172.16.0.5/cal.ics',
      'http://172.31.255.254/cal.ics',
      'http://192.168.1.10/cal.ics',
      'http://169.254.169.254/latest/meta-data/',
      'http://[::1]/cal.ics',
      'http://[fe80::1]/cal.ics',
      'http://[fc00::1]/cal.ics',
      'http://[fd12:3456::1]/cal.ics',
      'http://[::ffff:127.0.0.1]/cal.ics',
      'http://[::ffff:169.254.169.254]/latest/meta-data/',
      'https://user:pass@calendar.example.edu/cal.ics',
    ];

    for (const candidate of blocked) {
      const res = await validateCalendarProxyTarget(candidate, {
        resolveHost: async () => ['93.184.216.34'],
      });
      assert.equal(res.ok, false, `Expected target to be blocked: ${candidate}`);
    }
  });

  it('blocks public hostnames that DNS-resolve to private or loopback IPs (DNS rebinding guard)', async () => {
    const { validateCalendarProxyTarget } = await loadProjectModule('src/utils/calendarProxy.mjs');
    const res = await validateCalendarProxyTarget('https://rebind.attacker.test/cal.ics', {
      resolveHost: async () => ['127.0.0.1'],
    });
    assert.equal(res.ok, false);

    const resV6 = await validateCalendarProxyTarget('https://rebind6.attacker.test/cal.ics', {
      resolveHost: async () => ['::1'],
    });
    assert.equal(resV6.ok, false);
  });

  it('allows public https/http calendar URLs whose DNS resolves to public IPs', async () => {
    const { validateCalendarProxyTarget } = await loadProjectModule('src/utils/calendarProxy.mjs');
    const res = await validateCalendarProxyTarget('https://ade.univ-lorraine.fr/jsp/custom/modules/plannings/anonymous_cal.jsp', {
      resolveHost: async () => ['193.50.135.10'],
    });
    assert.equal(res.ok, true);
    assert.equal(res.url.hostname, 'ade.univ-lorraine.fr');
  });

  it('proxyCalendarRequest blocks redirects to internal hosts and enforces response size cap', async () => {
    const { proxyCalendarRequest } = await loadProjectModule('src/utils/calendarProxy.mjs');

    // Redirect to metadata IP must be blocked
    const redirRes = await proxyCalendarRequest('https://cal.example.edu/ics', {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        }),
    });
    assert.equal(redirRes.status, 403);

    // Oversized response must be rejected with 413
    const hugeBody = 'A'.repeat(64 * 1024);
    const bigRes = await proxyCalendarRequest('https://cal.example.edu/ics', {
      maxBytes: 1024,
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () => new Response(hugeBody, { status: 200 }),
    });
    assert.equal(bigRes.status, 413);

    // Generic error message without leaking raw internal stack/message
    const errRes = await proxyCalendarRequest('https://cal.example.edu/ics', {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED 10.0.0.42:5432 secret-internal-host');
      },
    });
    assert.equal(errRes.status, 502);
    assert.ok(!errRes.body.includes('secret-internal-host'));
    assert.ok(!errRes.body.includes('10.0.0.42'));
  });
});
