import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { MySqlDialect } from 'drizzle-orm/mysql-core';

// Exercise the real app, middleware, validation and crypto. Only database I/O
// is replaced; no website, credentials or external service is accessed.
const compiled = await build({
  stdin: {
    contents: 'export { default as app } from "./worker/index"; export { hashPassword, sha256Hex } from "./worker/services/crypto";',
    resolveDir: process.cwd(), loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  alias: { '@shared': path.resolve('shared') },
  plugins: [{ name: 'native-auth-test-database', setup(builder) {
    builder.onResolve({ filter: /^\.\.\/db$/ }, () => ({ path: 'database', namespace: 'native-auth-test' }));
    builder.onLoad({ filter: /.*/, namespace: 'native-auth-test' }, () => ({
      contents: 'export const getDb = () => globalThis.__nativeAuthTestDb;', loader: 'js',
    }));
  } }],
});
const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'cadence-native-auth-test-'));
const modulePath = path.join(temporaryDirectory, 'app.mjs');
await writeFile(modulePath, compiled.outputFiles[0].text);
after(async () => { delete globalThis.__nativeAuthTestDb; await unlink(modulePath); await rmdir(temporaryDirectory); });
const { app, hashPassword, sha256Hex } = await import(pathToFileURL(modulePath).href);
const dialect = new MySqlDialect();
const tableName = table => table[Symbol.for('drizzle:Name')];
const password = 'native-regression-password';
const passwordHash = await hashPassword(password);
const nativeOrigins = ['https://localhost', 'http://localhost', 'capacitor://localhost'];
const apiOrigin = 'https://english.test';

function fixture() {
  const state = {
    users: [{ id: 'member-id', username: 'Member', usernameNormalized: 'member',
      passwordHash, role: 'member', isEnabled: true, allowedMenus: '["cards","practice"]' }],
    sessions: [],
  };
  const db = {
    select() {
      let table;
      let joined = false;
      let query;
      return {
        from(value) { table = tableName(value); return this; },
        innerJoin() { joined = true; return this; },
        where(condition) { query = dialect.sqlToQuery(condition); return this; },
        limit() { return this; },
        for() { return this; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            if (table === 'sessions' && joined) {
              // Fail closed if production changes this predicate: never return
              // an arbitrary user merely because a session query was made.
              assert.match(query.sql, /`sessions`\.`token_hash` = \?/);
              assert.match(query.sql, /`sessions`\.`expires_at` > \?/);
              const [wantedHash, now] = query.params;
              return state.sessions.filter(row => row.tokenHash === wantedHash && row.expiresAt > new Date(now))
                .flatMap(session => state.users.filter(user => user.id === session.userId).map(user => ({
                  ...user, userId: user.id, sessionId: session.id, lastUsedAt: session.lastUsedAt,
                })));
            }
            assert.equal(table, 'users');
            const [value] = query.params;
            const key = query.sql.includes('`username_normalized`') ? 'usernameNormalized' : 'id';
            return state.users.filter(user => user[key] === value).map(user => ({ ...user }));
          }).then(resolve, reject);
        },
      };
    },
    insert(table) {
      return { async values(value) { state[tableName(table)].push({ ...value }); } };
    },
    delete(table) {
      return { async where(condition) {
        assert.equal(tableName(table), 'sessions');
        const query = dialect.sqlToQuery(condition);
        const [value] = query.params;
        if (query.sql.includes('`expires_at` < ?')) {
          state.sessions = state.sessions.filter(row => row.expiresAt >= new Date(value));
        } else {
          assert.match(query.sql, /`sessions`\.`id` = \?/);
          state.sessions = state.sessions.filter(row => row.id !== value);
        }
      } };
    },
    update(table) {
      return { set(values) { return { async where(condition) {
        assert.equal(tableName(table), 'sessions');
        const query = dialect.sqlToQuery(condition);
        const [id, cutoff] = query.params;
        const session = state.sessions.find(row => row.id === id && row.lastUsedAt <= new Date(cutoff));
        if (session) Object.assign(session, values);
      } }; } };
    },
    async transaction(operation) { return operation(db); },
  };
  globalThis.__nativeAuthTestDb = db;
  return state;
}

const request = (route, init = {}) => app.request(`${apiOrigin}/api/auth${route}`, init, {});
const login = (origin, credentials = {}) => request('/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
  body: JSON.stringify({ username: 'Member', password, ...credentials }),
});
const cookieFrom = response => {
  const cookie = response.headers.get('Set-Cookie');
  assert.ok(cookie?.startsWith('english_session='), 'login must set the session cookie');
  return cookie.split(';')[0];
};
async function seedSession(state) {
  const token = 'local-fixture-session-only';
  state.sessions.push({ id: 'seed-session', userId: 'member-id', tokenHash: await sha256Hex(token),
    expiresAt: new Date(Date.now() + 60_000), lastUsedAt: new Date(), createdAt: new Date() });
  return token;
}

for (const origin of nativeOrigins) {
  test(`native preflight allows required headers from ${origin}`, async () => {
    const response = await request('/login', { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'Content-Type,Authorization,X-Learning-User',
    } });
    assert.ok(response.ok, 'native preflight must succeed');
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(response.headers.get('Access-Control-Allow-Credentials'), 'true');
    const allowed = response.headers.get('Access-Control-Allow-Headers')?.toLowerCase().split(/\s*,\s*/) ?? [];
    for (const header of ['content-type', 'authorization', 'x-learning-user']) assert.ok(allowed.includes(header), `${header} must be allowed`);
  });

  test(`native login and Bearer session lifecycle work from ${origin}`, async () => {
    const state = fixture();
    const response = await login(origin);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.ok(typeof body.token === 'string' && body.token.length > 0, 'native login must return a session token');
    assert.equal(body.user.id, 'member-id');
    assert.equal(state.sessions.length, 1);
    assert.ok(state.sessions[0].tokenHash === await sha256Hex(body.token), 'database must store only the matching token hash');
    assert.ok(state.sessions[0].tokenHash !== body.token, 'raw token must not be stored');
    const headers = { Origin: origin, Authorization: `Bearer ${body.token}` };
    const restored = await request('/me', { headers });
    assert.equal(restored.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal((await restored.json()).user?.id, 'member-id');
    assert.equal((await request('/logout', { method: 'POST', headers })).status, 200);
    assert.equal(state.sessions.length, 0);
    assert.equal((await (await request('/me', { headers })).json()).user, null);
  });
}

test('untrusted origins do not receive CORS permission or session tokens', async () => {
  for (const origin of ['https://evil.test', 'https://localhost.evil.test', 'null']) {
    const response = await request('/login', { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization',
    } });
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
  fixture();
  const body = await (await login('https://evil.test')).json();
  assert.equal(Object.hasOwn(body, 'token'), false);
});

test('Bearer authentication requires a matching unexpired session and enabled user', async () => {
  const state = fixture();
  const token = await seedSession(state);
  const me = value => request('/me', { headers: { Authorization: value } }).then(response => response.json());
  assert.equal((await me(`Bearer ${token}`)).user?.id, 'member-id');
  assert.equal((await me('Bearer invalid-session')).user, null);
  assert.equal((await me(`Basic ${token}`)).user, null);
  state.sessions[0].expiresAt = new Date(0);
  assert.equal((await me(`Bearer ${token}`)).user, null);
  state.sessions[0].expiresAt = new Date(Date.now() + 60_000);
  state.users[0].isEnabled = false;
  assert.equal((await me(`Bearer ${token}`)).user, null);
});

test('invalid Authorization cannot fall back to a valid cookie', async () => {
  const state = fixture();
  const token = await seedSession(state);
  for (const authorization of ['Bearer invalid-session', 'Basic invalid-session', 'Bearer']) {
    const response = await request('/me', { headers: { Authorization: authorization, Cookie: `english_session=${token}` } });
    assert.equal((await response.json()).user, null);
  }
});

test('web same-origin cookie login, restoration and logout still work without a response token', async () => {
  const state = fixture();
  const response = await login(apiOrigin);
  assert.equal(response.status, 200);
  assert.equal(Object.hasOwn(await response.json(), 'token'), false);
  const headers = { Cookie: cookieFrom(response) };
  assert.equal((await (await request('/me', { headers })).json()).user?.id, 'member-id');
  assert.equal((await request('/logout', { method: 'POST', headers })).status, 200);
  assert.equal(state.sessions.length, 0);
  assert.equal((await (await request('/me', { headers })).json()).user, null);
});

test('wrong native password cannot create a session', async () => {
  const state = fixture();
  const response = await login(nativeOrigins[0], { password: 'incorrect-password' });
  assert.equal(response.status, 401);
  assert.equal(Object.hasOwn(await response.json(), 'token'), false);
  assert.equal(state.sessions.length, 0);
});

test('native registration returns a hashed session usable by Bearer authentication', async () => {
  const state = fixture();
  const response = await request('/register', { method: 'POST',
    headers: { Origin: nativeOrigins[0], 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Registered', password }),
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.ok(typeof body.token === 'string' && body.token.length > 0, 'native registration must return a session token');
  assert.ok(state.sessions[0].tokenHash === await sha256Hex(body.token), 'registration must persist the token hash');
  assert.ok(state.users[1].passwordHash.startsWith('pbkdf2:'), 'registration must persist a password hash');
  const me = await request('/me', { headers: { Authorization: `Bearer ${body.token}` } });
  assert.equal((await me.json()).user?.id, body.user.id);
});
