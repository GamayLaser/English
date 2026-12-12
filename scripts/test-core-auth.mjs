import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { MySqlDialect } from 'drizzle-orm/mysql-core';

// Real app, middleware, signing and validation; only database I/O is replaced.
// No website, credential or external service is touched.
const compiled = await build({
  stdin: {
    contents: [
      'export { default as app } from "./worker/index";',
      'export { sha256Hex, hashPassword } from "./worker/services/crypto";',
      'export * from "./worker/services/mediaSigning";',
      'export { getClientIp } from "./worker/services/clientIp";',
      'export { isSecureRequest, shouldRenewSession, SESSION_TTL_MS } from "./worker/services/sessionCookie";',
      'export { registrationPolicy, generateInviteCode, matchesSharedInvite } from "./worker/services/invites";',
      'export * from "./shared/menus";',
    ].join('\n'),
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  alias: { '@shared': path.resolve('shared') },
  plugins: [{ name: 'core-auth-test-db', setup(builder) {
    builder.onResolve({ filter: /^\.\.?\/db$/ }, () => ({ path: 'database', namespace: 'core-auth-test' }));
    builder.onLoad({ filter: /.*/, namespace: 'core-auth-test' }, () => ({
      contents: 'export const getDb = () => globalThis.__coreAuthTestDb ?? null;', loader: 'js',
    }));
  } }],
});
const dir = await mkdtemp(path.join(tmpdir(), 'cadence-core-auth-'));
const modulePath = path.join(dir, 'app.mjs');
await writeFile(modulePath, compiled.outputFiles[0].text);
const mediaRoot = path.join(dir, 'media');
await mkdir(path.join(mediaRoot, 'podcasts'), { recursive: true });
await writeFile(path.join(mediaRoot, 'podcasts', 'demo.mp3'), Buffer.alloc(4096, 7));
after(async () => { delete globalThis.__coreAuthTestDb; await rm(dir, { recursive: true, force: true }); });

const m = await import(pathToFileURL(modulePath).href);
const { app } = m;
const dialect = new MySqlDialect();
const tableName = table => table[Symbol.for('drizzle:Name')];
const SECRET = 'unit-test-media-secret-0123456789';
const baseEnv = { MEDIA_ROOT: mediaRoot, MEDIA_SIGNING_SECRET: SECRET };

function fixture({ sessionExpiresInMs = 20 * 86_400_000, invites = [] } = {}) {
  const state = {
    users: [{ id: 'member-id', username: 'Member', usernameNormalized: 'member', passwordHash: 'x', role: 'member', isEnabled: true, allowedMenus: '["*"]' }],
    sessions: [],
    invite_codes: invites.map(i => ({ maxUses: 1, usedCount: 0, disabled: false, expiresAt: null, ...i })),
    updates: [],
  };
  const db = {
    select() {
      let table; let joined = false; let query;
      return {
        from(v) { table = tableName(v); return this; }, innerJoin() { joined = true; return this; },
        where(cond) { query = dialect.sqlToQuery(cond); return this; }, limit() { return this; }, for() { return this; }, orderBy() { return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (table === 'sessions' && joined) {
              const [hash, now] = query.params;
              return state.sessions.filter(s => s.tokenHash === hash && s.expiresAt > new Date(now)).map(s => {
                const u = state.users.find(x => x.id === s.userId);
                return { ...u, userId: u.id, sessionId: s.id, lastUsedAt: s.lastUsedAt, expiresAt: s.expiresAt };
              });
            }
            if (table === 'users') {
              const [value] = query.params;
              return state.users.filter(u => u.usernameNormalized === value || u.id === value);
            }
            return [];
          }).then(resolve, reject);
        },
      };
    },
    insert(table) { return { async values(v) { for (const row of [v].flat()) state[tableName(table)].push({ ...row }); } }; },
    update(table) {
      return { set(values) { return { where(cond) {
        const name = tableName(table);
        const query = dialect.sqlToQuery(cond);
        state.updates.push({ name, values, query });
        if (name === 'sessions') {
          const s = state.sessions.find(x => x.id === query.params[0]);
          if (s) { if (values.expiresAt) s.expiresAt = values.expiresAt; if (values.lastUsedAt) s.lastUsedAt = values.lastUsedAt; }
          return Promise.resolve([{ affectedRows: s ? 1 : 0 }]);
        }
        if (name === 'invite_codes') {
          const code = query.params[0];
          const now = Date.now();
          const inv = state.invite_codes.find(i => i.code === code && !i.disabled && i.usedCount < i.maxUses && (!i.expiresAt || i.expiresAt.getTime() > now));
          if (inv && 'usedCount' in values) inv.usedCount += 1;
          return Promise.resolve([{ affectedRows: inv ? 1 : 0 }]);
        }
        return Promise.resolve([{ affectedRows: 0 }]);
      } }; } };
    },
    delete() { return { async where() {} }; },
    async transaction(op) { return op(db); },
  };
  globalThis.__coreAuthTestDb = db;
  return state;
}

async function seedSession(state, expiresInMs) {
  const token = 'fixture-token-only-for-tests';
  state.sessions.push({ id: 's1', userId: 'member-id', tokenHash: await m.sha256Hex(token), expiresAt: new Date(Date.now() + expiresInMs), lastUsedAt: new Date(), createdAt: new Date() });
  return token;
}

test('client IP ignores the forgeable left-most X-Forwarded-For entry', () => {
  const h = obj => name => obj[name];
  assert.equal(m.getClientIp(h({ 'x-forwarded-for': '6.6.6.6, 10.0.0.2' })), '10.0.0.2');
  assert.equal(m.getClientIp(h({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '6.6.6.6' })), '1.2.3.4');
  assert.equal(m.getClientIp(h({ 'x-real-ip': ' 9.9.9.9 ', 'x-forwarded-for': '6.6.6.6' })), '9.9.9.9');
  assert.equal(m.getClientIp(h({})), 'unknown');
});

test('cookie Secure flag honours reverse-proxy HTTPS headers', () => {
  const h = obj => name => obj[name];
  assert.equal(m.isSecureRequest('https://a.test/x', h({})), true);
  assert.equal(m.isSecureRequest('http://a.test/x', h({ 'x-forwarded-proto': 'https' })), true);
  assert.equal(m.isSecureRequest('http://a.test/x', h({ 'x-forwarded-proto': 'https, http' })), true);
  assert.equal(m.isSecureRequest('http://a.test/x', h({ 'cf-visitor': '{"scheme":"https"}' })), true);
  assert.equal(m.isSecureRequest('http://a.test/x', h({ 'x-forwarded-proto': 'http' })), false);
});

test('login over a TLS-terminating proxy sets a Secure cookie', async () => {
  const state = fixture();
  state.users[0].passwordHash = await m.hashPassword('member-password-ok');
  const res = await app.request('http://english.test/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' },
    body: JSON.stringify({ username: 'Member', password: 'member-password-ok' }),
  }, baseEnv);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('Set-Cookie') ?? '', /;\s*Secure/i);
});

test('session renewal threshold is 15 days', () => {
  const now = new Date();
  assert.equal(m.shouldRenewSession(new Date(now.getTime() + 14 * 86_400_000), now), true);
  assert.equal(m.shouldRenewSession(new Date(now.getTime() + 16 * 86_400_000), now), false);
  assert.equal(m.shouldRenewSession(undefined, now), false);
});

test('an active cookie session near expiry is extended to 30 days and the cookie refreshed', async () => {
  const state = fixture();
  const token = await seedSession(state, 5 * 86_400_000);
  const res = await app.request('https://english.test/api/auth/me', { headers: { Cookie: 'english_session=' + token } }, baseEnv);
  assert.equal((await res.json()).user?.id, 'member-id');
  const left = state.sessions[0].expiresAt.getTime() - Date.now();
  assert.ok(left > 29 * 86_400_000, 'expiry must be pushed to ~30 days');
  assert.match(res.headers.get('Set-Cookie') ?? '', /english_session=/);
});

test('a fresh session is not rewritten on every request', async () => {
  const state = fixture();
  const token = await seedSession(state, 25 * 86_400_000);
  const res = await app.request('https://english.test/api/auth/me', { headers: { Cookie: 'english_session=' + token } }, baseEnv);
  assert.equal((await res.json()).user?.id, 'member-id');
  assert.equal(res.headers.get('Set-Cookie'), null);
  assert.equal(state.updates.filter(u => u.values.expiresAt).length, 0);
});

test('media tickets verify, expire and resist tampering', async () => {
  const now = Date.now();
  const t = await m.createMediaTicket(SECRET, 'user-1', now);
  assert.equal(await m.verifyMediaTicket(SECRET, t, now), true);
  assert.equal(await m.verifyMediaTicket(SECRET, { ...t, uid: 'user-2' }, now), false);
  assert.equal(await m.verifyMediaTicket(SECRET, { ...t, exp: t.exp + 60 }, now), false);
  assert.equal(await m.verifyMediaTicket('another-secret-0123456789', t, now), false);
  assert.equal(await m.verifyMediaTicket(SECRET, t, (t.exp + 1) * 1000), false);
  assert.equal(await m.verifyMediaTicket(SECRET, { uid: 'u', exp: 'x', sig: '' }, now), false);
  assert.equal(m.isMediaAuthRequired(undefined), false);
  assert.equal(m.isMediaAuthRequired('true'), true);
  assert.equal(m.isMediaAuthRequired('false'), false);
});

test('media stays public by default so installed 1.3.8 apps keep playing', async () => {
  fixture();
  const res = await app.request('https://english.test/api/media/podcasts/demo.mp3', { headers: { Range: 'bytes=0-99' } }, baseEnv);
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Content-Range'), 'bytes 0-99/4096');
  assert.match(res.headers.get('Cache-Control'), /public/);
});

test('REQUIRE_MEDIA_AUTH=true rejects anonymous media but accepts signed tickets with Range', async () => {
  fixture();
  const env = { ...baseEnv, REQUIRE_MEDIA_AUTH: 'true' };
  const anon = await app.request('https://english.test/api/media/podcasts/demo.mp3', {}, env);
  assert.equal(anon.status, 401);
  const t = await m.createMediaTicket(SECRET, 'member-id');
  const qs = '?uid=' + t.uid + '&exp=' + t.exp + '&sig=' + t.sig;
  const signed = await app.request('https://english.test/api/media/podcasts/demo.mp3' + qs, { headers: { Range: 'bytes=100-' } }, env);
  assert.equal(signed.status, 206);
  assert.equal(signed.headers.get('Content-Range'), 'bytes 100-4095/4096');
  assert.match(signed.headers.get('Cache-Control'), /private/);
  const bad = await app.request('https://english.test/api/media/podcasts/demo.mp3' + qs.replace(/sig=(.)/, (_, ch) => 'sig=' + (ch === 'A' ? 'B' : 'A')), {}, env);
  assert.equal(bad.status, 401);
});

test('REQUIRE_MEDIA_AUTH=true accepts a logged-in session cookie', async () => {
  const state = fixture();
  const token = await seedSession(state, 25 * 86_400_000);
  const res = await app.request('https://english.test/api/media/podcasts/demo.mp3', { method: 'HEAD', headers: { Cookie: 'english_session=' + token } }, { ...baseEnv, REQUIRE_MEDIA_AUTH: 'true' });
  assert.equal(res.status, 200);
});

test('media-ticket endpoint requires a session and returns a verifiable ticket', async () => {
  const state = fixture();
  assert.equal((await app.request('https://english.test/api/media-ticket', {}, baseEnv)).status, 401);
  const token = await seedSession(state, 25 * 86_400_000);
  const res = await app.request('https://english.test/api/media-ticket', { headers: { Authorization: 'Bearer ' + token } }, baseEnv);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ticket.uid, 'member-id');
  assert.equal(await m.verifyMediaTicket(SECRET, body.ticket), true);
});

test('health and auth config expose the login gate state', async () => {
  delete globalThis.__coreAuthTestDb;
  assert.equal((await (await app.request('https://e.test/api/health', {}, baseEnv)).json()).authRequired, false);
  fixture();
  assert.equal((await (await app.request('https://e.test/api/health', {}, baseEnv)).json()).authRequired, true);
  assert.equal((await (await app.request('https://e.test/api/health', {}, { ...baseEnv, AUTH_REQUIRED: 'false' })).json()).authRequired, false);
  const cfg = await (await app.request('https://e.test/api/auth/config', {}, { ...baseEnv, ALLOW_OPEN_REGISTRATION: '0' })).json();
  assert.deepEqual(cfg, { authRequired: true, registrationOpen: false, inviteRequired: true });
});

test('registration policy and invite code format', () => {
  assert.deepEqual(m.registrationPolicy({}), { open: true, inviteRequired: false });
  assert.deepEqual(m.registrationPolicy({ ALLOW_OPEN_REGISTRATION: '0' }), { open: false, inviteRequired: true });
  assert.deepEqual(m.registrationPolicy({ REGISTRATION_INVITE_CODE: 'abc' }), { open: false, inviteRequired: true });
  assert.match(m.generateInviteCode(), /^CAD-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(m.matchesSharedInvite({ REGISTRATION_INVITE_CODE: 'team-2026' }, 'team-2026'), true);
  assert.equal(m.matchesSharedInvite({ REGISTRATION_INVITE_CODE: 'team-2026' }, 'team-2025'), false);
});

const register = (body, env) => app.request('https://english.test/api/auth/register', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.' + Math.floor(Math.random() * 250) },
  body: JSON.stringify({ password: 'a-strong-password-1', ...body }),
}, { ...baseEnv, ...env });

test('invite-only registration requires and consumes an admin-issued code exactly once', async () => {
  const state = fixture({ invites: [{ code: 'CAD-AAAA-BBBB', maxUses: 1 }] });
  const env = { ALLOW_OPEN_REGISTRATION: '0' };
  assert.equal((await register({ username: 'nocode' }, env)).status, 403);
  assert.equal((await register({ username: 'wrongcode', inviteCode: 'CAD-XXXX-YYYY' }, env)).status, 403);
  const ok = await register({ username: 'invited', inviteCode: 'cad-aaaa-bbbb' }, env);
  assert.equal(ok.status, 201);
  assert.equal(state.invite_codes[0].usedCount, 1);
  assert.equal((await register({ username: 'second', inviteCode: 'CAD-AAAA-BBBB' }, env)).status, 403, 'a single-use code cannot be reused');
});

test('the shared REGISTRATION_INVITE_CODE still works', async () => {
  fixture();
  assert.equal((await register({ username: 'shared1', inviteCode: 'family-code-1' }, { REGISTRATION_INVITE_CODE: 'family-code-1' })).status, 201);
  assert.equal((await register({ username: 'shared2' }, { REGISTRATION_INVITE_CODE: 'family-code-1' })).status, 403);
});

test('open registration keeps working without a code', async () => {
  fixture();
  assert.equal((await register({ username: 'openuser' }, {})).status, 201);
});

test('private record writes over the body limit are rejected with 413', async () => {
  const state = fixture();
  const token = await seedSession(state, 25 * 86_400_000);
  const big = JSON.stringify({ version: 0, value: 'x'.repeat(1024 * 1024 + 10) });
  const res = await app.request('https://english.test/api/private-records/workspace/english:big', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Content-Length': String(big.length) }, body: big,
  }, baseEnv);
  assert.equal(res.status, 413);
});

test('menu permissions: admins and legacy/unconfigured accounts get everything', () => {
  const all = m.ALL_MENU_IDS.length;
  assert.equal(m.resolveAllowedModules({ role: 'admin', allowedMenus: ['shows'] }).size, all);
  assert.equal(m.resolveAllowedModules({ role: 'member', allowedMenus: [...m.LEGACY_DEFAULT_MENUS] }).size, all);
  assert.equal(m.resolveAllowedModules({ role: 'member', allowedMenus: [] }).size, all);
  assert.equal(m.resolveAllowedModules({ role: 'member', allowedMenus: ['*'] }).size, all);
  const limited = { role: 'member', allowedMenus: ['shows', 'cards'] };
  assert.deepEqual([...m.resolveAllowedModules(limited)].sort(), ['shows', 'vocab']);
  assert.equal(m.canAccessPath(limited, '/shows'), true);
  assert.equal(m.canAccessPath(limited, '/words'), true);
  assert.equal(m.canAccessPath(limited, '/podcasts'), false);
  assert.equal(m.canAccessPath(limited, '/today'), true);
  assert.equal(m.canAccessPath(limited, '/wrongbook'), true);
  // Daily review (/review) is open to every signed-in account, never blocked by allowedMenus.
  assert.equal(m.canAccessPath(limited, '/review'), true);
  assert.equal(m.canAccessPath({ role: 'member', allowedMenus: ['podcasts'] }, '/review'), true);
  assert.equal(m.canAccessPath(null, '/review'), false);
  assert.equal(m.canAccessPath(limited, '/admin'), false);
  assert.equal(m.canAccessPath(null, '/today'), false);
  assert.deepEqual(m.normalizeMenuSelection(['shows', 'bogus']), ['shows']);
  assert.deepEqual(m.normalizeMenuSelection([...m.ALL_MENU_IDS]), ['*']);
});
