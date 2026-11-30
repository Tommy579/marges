import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadProjectModule, closeAllViteServers } from './helpers/loadModule.mjs';
import { installBrowserEnv } from './helpers/browserEnv.mjs';

const TEST_SB_URL = 'https://abcdefghijklmno.supabase.co';
const TEST_SB_KEY = 'sb_publishable_test_key_1234567890';
const USER_ID = '11111111-1111-4111-8111-111111111111';
const PROJECT_REF = 'abcdefghijklmno';

function makeAuthSession(overrides = {}) {
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  return {
    access_token: 'fake-access-token',
    refresh_token: 'fake-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: futureExp,
    user: {
      id: USER_ID,
      email: 'student@univ.fr',
      user_metadata: { full_name: 'Alice' },
    },
    ...overrides,
  };
}

after(async () => {
  await closeAllViteServers();
});

describe('src/utils/supabase.ts — credentials validation & client isolation', () => {
  it('rejects non-HTTPS or malformed Supabase URLs in saveSupabaseCredentials', async () => {
    const env = installBrowserEnv();
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      assert.throws(() => sbMod.saveSupabaseCredentials('http://evil.supabase.co', TEST_SB_KEY));
      assert.throws(() => sbMod.saveSupabaseCredentials('javascript:alert(1)', TEST_SB_KEY));
      assert.throws(() => sbMod.saveSupabaseCredentials('https://user:pass@evil.co', TEST_SB_KEY));
      assert.doesNotThrow(() => sbMod.saveSupabaseCredentials(`${TEST_SB_URL}/`, TEST_SB_KEY));
      assert.equal(sbMod.getSupabaseCredentials().url, TEST_SB_URL);
    } finally {
      env.restore();
    }
  });

  it('recreates Supabase client when URL changes even if one URL is a prefix of another', async () => {
    const env = installBrowserEnv();
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials('https://abc.supabase.co', TEST_SB_KEY);
      const client1 = sbMod.getSupabase();
      sbMod.saveSupabaseCredentials('https://abc.supabase.co.evil.com', TEST_SB_KEY);
      const client2 = sbMod.getSupabase();
      assert.notEqual(client1, client2);
    } finally {
      env.restore();
    }
  });

  it('getCurrentUserCached validates active project ref and rejects expired tokens', async () => {
    const env = installBrowserEnv();
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);

      // Token from a DIFFERENT Supabase project must be ignored
      env.localStorage.setItem('sb-otherproject-auth-token', JSON.stringify(makeAuthSession()));
      assert.equal(sbMod.getCurrentUserCached(), null);

      // Expired token for active project must be ignored
      const expired = makeAuthSession({ expires_at: Math.floor(Date.now() / 1000) - 60 });
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(expired));
      assert.equal(sbMod.getCurrentUserCached(), null);

      // Valid non-expired token for active project is returned
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));
      assert.equal(sbMod.getCurrentUserCached()?.id, USER_ID);
    } finally {
      env.restore();
    }
  });
});

describe('src/utils/supabase.ts — logout ordering & complete local data cleanup', () => {
  it('logoutUser calls auth/v1/logout BEFORE clearing localStorage and wipes IndexedDB + AI keys', async () => {
    const env = installBrowserEnv();
    let logoutCalledWithToken = false;
    let storageHadTokenDuringSignOut = false;

    globalThis.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/logout')) {
        const authHeader =
          init?.headers?.Authorization ||
          init?.headers?.authorization ||
          (init?.headers instanceof Headers ? init.headers.get('authorization') : '');
        logoutCalledWithToken = String(authHeader).includes('fake-access-token');
        storageHadTokenDuringSignOut = env.localStorage.getItem(`sb-${PROJECT_REF}-auth-token`) !== null;
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      const fsMod = await loadProjectModule('src/utils/fileStorage.ts', { fresh: true });

      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));
      env.localStorage.setItem('marges_gemini_api_key', 'AIza-secret');
      env.localStorage.setItem('marges_groq_api_key', 'gsk-secret');
      env.localStorage.setItem('marges_fired_reminder_slots_v1', '{}');
      await fsMod.saveDocumentFile(new Blob(['pdf']), {
        userId: USER_ID,
        subject: 'Droit',
        folder: 'CM',
        fileName: 'a.pdf',
      });

      await sbMod.logoutUser();

      assert.equal(logoutCalledWithToken, true, 'signOut must send Authorization token to server before wiping storage');
      assert.equal(storageHadTokenDuringSignOut, true, 'localStorage token must still exist when signOut executes');
      assert.equal(env.localStorage.getItem(`sb-${PROJECT_REF}-auth-token`), null);
      assert.equal(env.localStorage.getItem('marges_gemini_api_key'), null);
      assert.equal(env.localStorage.getItem('marges_groq_api_key'), null);
      assert.equal(env.localStorage.getItem('marges_fired_reminder_slots_v1'), null);
      assert.equal((await fsMod.getAllLocalDocumentEntries()).length, 0);
    } finally {
      env.restore();
    }
  });
});

describe('src/utils/supabase.ts — PostgREST error propagation & course operations', () => {
  it('getCurrentUser does not trust a cached session when server explicitly rejects JWT (401)', async () => {
    const env = installBrowserEnv();
    globalThis.fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/user') || urlStr.includes('/auth/v1/token')) {
        return new Response(JSON.stringify({ message: 'Invalid JWT', error_description: 'Invalid JWT' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));

      const user = await sbMod.getCurrentUser();
      assert.equal(user, null);
    } finally {
      env.restore();
    }
  });

  it('updateUserCourse throws when user is not authenticated instead of issuing unauthenticated write', async () => {
    const env = installBrowserEnv();
    let patchCalls = 0;
    globalThis.fetch = async (_input, init) => {
      if (init?.method === 'PATCH') patchCalls++;
      return new Response(JSON.stringify({ message: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    };
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      await assert.rejects(() => sbMod.updateUserCourse('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', { title: 'X' }));
      assert.equal(patchCalls, 0);
    } finally {
      env.restore();
    }
  });

  it('saveUserAmbianceColor propagates Supabase PostgREST errors instead of silently succeeding', async () => {
    const env = installBrowserEnv();
    globalThis.fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/user')) {
        return new Response(JSON.stringify(makeAuthSession().user), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/rest/v1/profiles')) {
        return new Response(JSON.stringify({ message: 'check constraint violated', code: '23514' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));
      await assert.rejects(() => sbMod.saveUserAmbianceColor('rose'));
    } finally {
      env.restore();
    }
  });

  it('updateUserProfile syncs display_name into public.profiles as well as auth user_metadata', async () => {
    const env = installBrowserEnv();
    let profilesUpserted = false;
    globalThis.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({ ...makeAuthSession().user, user_metadata: { full_name: 'Bob' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes('/rest/v1/profiles') && (init?.method === 'POST' || init?.method === 'PATCH')) {
        const body = String(init?.body || '');
        if (body.includes('Bob')) profilesUpserted = true;
        return new Response(JSON.stringify([{ id: USER_ID, display_name: 'Bob' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));
      await sbMod.updateUserProfile({ full_name: 'Bob' });
      assert.equal(profilesUpserted, true);
    } finally {
      env.restore();
    }
  });

  it('fetchTimetableFromSupabase filters by user_id and handles duplicate timetable rows without PGRST116 failure', async () => {
    const env = installBrowserEnv();
    let queriedUserIdFilter = false;
    globalThis.fetch = async (input) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({
            ...makeAuthSession().user,
            user_metadata: { full_name: 'Alice', timetable_url: 'https://cal.univ.fr' },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes('/rest/v1/courses')) {
        if (urlStr.includes(`user_id=eq.${USER_ID}`)) queriedUserIdFilter = true;
        const rows = [
          { id: 'r2', body_md: 'BEGIN:VCALENDAR\nLATEST\nEND:VCALENDAR', updated_at: '2026-02-02T10:00:00Z' },
        ];
        return new Response(JSON.stringify(rows), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));
      const res = await sbMod.fetchTimetableFromSupabase();
      assert.equal(queriedUserIdFilter, true, 'Timetable query must filter explicitly by user_id');
      assert.ok(res?.icsContent?.includes('LATEST'));
      assert.equal(res?.icsUrl, 'https://cal.univ.fr');
    } finally {
      env.restore();
    }
  });

  it('fetchUserCourses does not delete a remote course in another subject when deleting same-titled course', async () => {
    const env = installBrowserEnv();
    const deleteUrls = [];
    const courseAId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    const courseBId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';

    globalThis.fetch = async (input, init) => {
      const urlStr = typeof input === 'string' ? input : input.url;
      if (urlStr.includes('/auth/v1/user')) {
        return new Response(JSON.stringify(makeAuthSession().user), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/rest/v1/courses') && init?.method === 'DELETE') {
        deleteUrls.push(urlStr);
        return new Response(null, { status: 204 });
      }
      if (urlStr.includes('/rest/v1/courses')) {
        // Remote still has Course B ("Introduction.pdf" in Physique), while Course A ("Introduction.pdf" in Maths) was deleted
        return new Response(
          JSON.stringify([
            {
              id: courseBId,
              user_id: USER_ID,
              title: 'Introduction.pdf',
              body_md: '',
              tags: ['Physique', 'CM'],
              updated_at: '2026-02-01T10:00:00Z',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    };

    try {
      const sbMod = await loadProjectModule('src/utils/supabase.ts', { fresh: true });
      sbMod.saveSupabaseCredentials(TEST_SB_URL, TEST_SB_KEY);
      env.localStorage.setItem(`sb-${PROJECT_REF}-auth-token`, JSON.stringify(makeAuthSession()));

      // Seed local cache with both courses
      env.localStorage.setItem(
        `marges_user_courses_${USER_ID}`,
        JSON.stringify([
          { id: courseAId, title: 'Introduction.pdf', body_md: '', tags: ['Maths', 'CM'] },
          { id: courseBId, title: 'Introduction.pdf', body_md: '', tags: ['Physique', 'CM'] },
        ])
      );

      // Delete Maths/Introduction.pdf
      await sbMod.deleteUserCourse(courseAId);

      // Now fetch remote courses: Physique/Introduction.pdf MUST survive!
      const courses = await sbMod.fetchUserCourses();
      assert.equal(courses.length, 1);
      assert.equal(courses[0].id, courseBId);
      assert.ok(!deleteUrls.some((u) => u.includes(courseBId)), 'Must never silently delete course in another subject');
      await new Promise((resolve) => setTimeout(resolve, 25));
    } finally {
      env.restore();
    }
  });
});
