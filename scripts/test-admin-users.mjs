import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import path from 'node:path';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { MySqlDialect } from 'drizzle-orm/mysql-core';

// Only the external database is replaced. The actual router, authorization,
// validation, password hashing and Drizzle query generation run unchanged.
const compiled = await build({
  stdin: { contents: 'export { adminRoutes } from "./worker/routes/admin"; export { authRoutes } from "./worker/routes/auth"; export { learningRoutes } from "./worker/routes/learning"; export { hashPassword } from "./worker/services/crypto";', resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node',
  format: 'esm', write: false, alias: { '@shared': path.resolve('shared') },
  plugins: [{ name: 'test-database', setup(builder) {
    builder.onResolve({ filter: /^\.\.\/db$/ }, () => ({ path: 'database', namespace: 'test' }));
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({
      contents: 'export const getDb = () => globalThis.__adminTestDb;', loader: 'js',
    }));
  } }],
});
const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'cadence-admin-test-'));
const modulePath = path.join(temporaryDirectory, 'admin-routes.mjs');
await writeFile(modulePath, compiled.outputFiles[0].text);
after(async () => { await unlink(modulePath); await rmdir(temporaryDirectory); });
const { adminRoutes, authRoutes, learningRoutes, hashPassword } = await import(pathToFileURL(modulePath).href);
const dialect = new MySqlDialect();
const tableName = table => table[Symbol.for('drizzle:Name')];
const queryParams = expression => dialect.sqlToQuery(expression).params;

function fixture({ role = 'admin', failSessionDelete = false, onUserRead } = {}) {
  let state = {
    users: [
      { id: 'admin-id', username: 'Admin', role, isEnabled: true, allowedMenus: '[]', passwordHash: 'original-admin-hash' },
      { id: 'member-id', username: 'Member', role: 'member', isEnabled: true, allowedMenus: '[]', passwordHash: 'original-member-hash' },
    ],
    sessions: [{ id: 'session-id', userId: 'admin-id', lastUsedAt: new Date(0) }],
  };
  const db = {
    select() {
      let joined = false;
      let params = [];
      return {
        from() { return this; },
        innerJoin() { joined = true; return this; },
        where(condition) { params = queryParams(condition); return this; },
        limit() { return this; },
        for() { return this; },
        then(resolve, reject) {
          if (joined) return Promise.resolve([{ ...state.users[0], userId: 'admin-id', sessionId: 'session-id', lastUsedAt: state.sessions[0].lastUsedAt }]).then(resolve,reject);
          const rows=state.users.filter(row => row.id === params[0] || row.username.toLowerCase() === params[0]).map(row => ({ ...row }));
          onUserRead?.();
          return Promise.resolve(rows).then(resolve,reject);
        },
      };
    },
    update(table) {
      return { set(values) { return { async where(condition) {
        const params = queryParams(condition);
        const rows = state[tableName(table)];
        const row = rows.find(row => row.id === params[0]);
        if (row) Object.assign(row, values);
      } }; } };
    },
    delete(table) {
      return { async where(condition) {
        if (tableName(table) === 'sessions' && failSessionDelete) throw new Error('simulated session storage failure');
        const [id] = queryParams(condition);
        state.sessions = state.sessions.filter(row => row.userId !== id);
      } };
    },
    insert(table) {
      return { values(value) {
        const save=()=>{ (state[tableName(table)]??=[]).push(value); };
        return { then(resolve,reject){return Promise.resolve().then(save).then(resolve,reject);},onDuplicateKeyUpdate(){return Promise.resolve().then(save);} };
      } };
    },
    async transaction(operation) {
      const before = structuredClone(state);
      try { return await operation(db); }
      catch (error) { state = before; throw error; }
    },
  };
  globalThis.__adminTestDb = db;
  return { get state() { return state; } };
}

const update = (body, id = 'member-id') => adminRoutes.request(`http://localhost/users/${id}`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: 'english_session=test-session' },
  body: JSON.stringify(body),
});

test('anonymous callers cannot list registered users', async () => {
  fixture();
  assert.equal((await adminRoutes.request('http://localhost/users')).status, 401);
});

test('ordinary members cannot change another user', async () => {
  const data = fixture({ role: 'member' });
  assert.equal((await update({ isEnabled: false })).status, 403);
  assert.equal(data.state.users[1].isEnabled, true);
});

test('an administrator cannot disable or demote their own current account', async () => {
  const data = fixture();
  assert.equal((await update({ isEnabled: false }, 'admin-id')).status, 400);
  assert.equal((await update({ role: 'member' }, 'admin-id')).status, 400);
  assert.equal(data.state.users[0].role, 'admin');
  assert.equal(data.state.users[0].isEnabled, true);
});

test('empty or unrecognized user updates are rejected without changing a user', async () => {
  const data = fixture();
  assert.equal((await update({})).status, 400);
  assert.equal((await update({ username: 'Renamed' })).status, 400);
  assert.equal(data.state.users[1].updatedAt, undefined);
});

test('an authenticated request refreshes the last active time shown to administrators', async () => {
  const data = fixture();
  const before = Date.now();
  assert.equal((await update({ isEnabled: false })).status, 200);
  assert.ok(data.state.sessions[0].lastUsedAt.getTime() >= before);
});

test('a password reset is rolled back when invalidating existing sessions fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  const data = fixture({ failSessionDelete: true });
  const response = await update({ password: 'replacement-test-password' });
  assert.equal(response.status, 500);
  assert.equal(data.state.users[1].passwordHash, 'original-member-hash');
});

test('a successful password reset stores a hash and invalidates all target sessions', async () => {
  const data = fixture();
  data.state.sessions.push({ id: 'member-session', userId: 'member-id', lastUsedAt: new Date() });
  assert.equal((await update({ password: 'replacement-test-password' })).status, 200);
  assert.match(data.state.users[1].passwordHash, /^pbkdf2:/);
  assert.equal(data.state.sessions.filter(row => row.userId === 'member-id').length, 0);
});

test('a password reset racing with an old-password login cannot create a new valid session', async () => {
  let read;
  const selected = new Promise(resolve => { read = resolve; });
  const data = fixture({ onUserRead: () => read() });
  data.state.users[1].passwordHash = await hashPassword('previous-test-password');
  const loggingIn = authRoutes.request('http://localhost/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Member', password: 'previous-test-password' }),
  });
  await selected;
  // The reset commits after the login's initial read but before its PBKDF2
  // check finishes, reproducing the real request interleaving.
  data.state.users[1].passwordHash = 'different-password-after-reset';
  const response = await loggingIn;
  assert.equal(response.status, 401);
  assert.equal(data.state.sessions.filter(row => row.userId === 'member-id').length, 0);
});

const learningPost=body=>learningRoutes.request('http://localhost/events',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'english_session=test-session'},body:JSON.stringify(body)});
const sampleEvent=()=>({id:'learning-test',kind:'assessment',module:'translation',contentId:'sentence',title:'A sentence',occurredAt:Date.now(),score:70,verdict:'acceptable'});
test('learning records require an authenticated session',async()=>{
 fixture();assert.equal((await learningRoutes.request('http://localhost/events?from=0&until=1000')).status,401);
});
test('a stale tab cannot upload its learning to a different signed-in account',async()=>{
 fixture();assert.equal((await learningPost({actorId:'old-account',events:[sampleEvent()]})).status,409);
});
test('learning API rejects invalid grades, hidden user IDs and fabricated long intervals',async()=>{
 fixture();
 for(const event of [{...sampleEvent(),score:101},{...sampleEvent(),userId:'another-user'},
   {id:'interval',kind:'activity',module:'novel',contentId:'chapter',title:'Chapter',occurredAt:1000,endedAt:100000}]){
  assert.equal((await learningPost({actorId:'admin-id',events:[event]})).status,400);
 }
});
test('learning API assigns ownership from the session and saves an assessment',async()=>{
 const data=fixture();assert.equal((await learningPost({actorId:'admin-id',events:[sampleEvent()]})).status,200);
 assert.equal(data.state.learning_events[0].userId,'admin-id');assert.equal(data.state.learning_events[0].score,70);
});
test('reading cloud learning requires the current account header',async()=>{
 fixture();assert.equal((await learningRoutes.request('http://localhost/events?from=0&until=1000',{headers:{Cookie:'english_session=test-session','X-Learning-User':'another-user'}})).status,409);
});
