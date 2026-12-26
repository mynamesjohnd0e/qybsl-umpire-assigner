// Rainouts (light): a single game is marked rained out — it leaves play, the
// assigned umpires come off it (no pay), and exactly the right people hear.
// "Back on" reverses it and tells the same people. There is no field-closure UI.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const H = require('../helpers');
const { zonedToUtc } = require('../../lib/time');
H.setupEnv();

const et = (h, m = 0) => zonedToUtc(2027, 5, 1, h, m).toISOString(); // Sat May 1 2027, Eastern
const umpBody = (email, name, parentEmail) => ({
  role: 'umpire', email, pin: '1111', name, mobile: '6175559999',
  parentName: 'P', parentEmail, parentMobile: '6175558888', venmo: 'v'
});

let app;
before(async () => { app = await H.startApp(); });
after(() => app.close());
beforeEach(async () => {
  H.reset(); app.clearJars();
  await app.ok('john', 'POST', '/api/auth/signup', { role: 'admin', email: 'john@qybsl.test', pin: '4321', name: 'John' });
  await app.ok('john', 'PUT', '/api/admin/settings', { commsDirectorEmail: 'comms@x.test', directorEmail: 'dir@x.test' });
  await app.ok('john', 'POST', '/api/admin/roster/umpires', 'Name,Email\nAlice,alice@x.test\nBob,bob@x.test\n');
  await app.ok('john', 'POST', '/api/admin/roster/teams', 'team,division\nRed Sox,Farm 8\nYankees,Farm 8\n');
  await app.ok('alice', 'POST', '/api/auth/signup', umpBody('alice@x.test', 'Alice', 'pa@x.test'));
  await app.ok('bob', 'POST', '/api/auth/signup', umpBody('bob@x.test', 'Bob', 'pb@x.test'));
});

async function game(field, start, end, home = 'Red Sox', away = 'Yankees', division = 'Farm 8') {
  const { id } = await app.ok('john', 'POST', '/api/admin/games', { division, home, away, field, start, end });
  return id;
}
async function staffed() {
  const id = await game('Quarry Hills - Field A', et(10), et(12));
  await app.ok('john', 'POST', `/api/admin/games/${id}/assign`, { slot: 'plate', umpireId: 'alice@x.test', force: true });
  await app.ok('john', 'POST', `/api/admin/games/${id}/assign`, { slot: 'field', umpireId: 'bob@x.test', force: true });
  return id;
}
const statusOf = async id => (await app.ok('john', 'GET', '/api/admin/overview')).games.find(g => g.id === id).status;

test('marking a game rained out takes it off the schedule and leaves other games alone', async () => {
  const id = await staffed();
  const other = await game('Quarry Hills - Field B', et(10), et(12));
  const r = await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  assert.strictEqual(r.status, 'rainout');
  assert.strictEqual(await statusOf(id), 'rainout');
  assert.strictEqual(await statusOf(other), 'scheduled', 'a different game is untouched');
});

test('a rainout reaches the umpires and their parents, and one comms note — nobody else (no coaches)', async () => {
  const id = await staffed();
  await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });

  const out = await H.outbox();
  const to = new Set(out.filter(m => m.channel === 'email').map(m => m.to));
  for (const who of ['alice@x.test', 'bob@x.test', 'pa@x.test', 'pb@x.test', 'comms@x.test']) {
    assert(to.has(who), `expected a message to ${who}`);
  }
  // Families hear through SportsEngine: no coach or other address is messaged —
  // not even the Director of Umpires.
  const allowed = new Set(['alice@x.test', 'bob@x.test', 'pa@x.test', 'pb@x.test', 'comms@x.test']);
  for (const addr of to) assert(allowed.has(addr), `unexpected recipient ${addr}`);
  assert.strictEqual(out.filter(m => m.kind === 'comms-rainout').length, 1, 'one comms note');
});

test('a rained-out game is never paid', async () => {
  const id = await staffed();
  await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  // Even trying to confirm it is refused, so no "worked" spot is ever recorded.
  await app.fails(/.*/, 'john', 'POST', `/api/admin/games/${id}/confirm`, { results: { plate: 'worked' } });
  const slots = (await app.ok('john', 'GET', '/api/admin/overview')).games.find(g => g.id === id).slots;
  assert(!slots.plate.worked, 'the plate spot was never marked worked');
});

test('raining out an already rained-out game sends nothing new', async () => {
  const id = await staffed();
  await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  const n1 = (await H.outbox()).length;
  await app.fails(/already rained out/, 'john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'still raining' });
  assert.strictEqual((await H.outbox()).length, n1, 'no new messages');
});

test('putting a game back on restores it and tells the umpires, not coaches', async () => {
  const id = await staffed();
  await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  const back = await app.ok('john', 'POST', `/api/admin/games/${id}/back-on`, {});
  assert.strictEqual(back.status, 'scheduled');
  assert.strictEqual(await statusOf(id), 'scheduled', 'the game is back on');
  const out = await H.outbox();
  assert(out.some(m => m.kind === 'reopened' && m.to === 'alice@x.test'), 'the umpire is told it is back on');
  assert.strictEqual(out.filter(m => m.kind === 'comms-reopen').length, 1, 'one comms note');
});

test('putting a game that is not rained out back on is refused', async () => {
  const id = await staffed();
  await app.fails(/not rained out/, 'john', 'POST', `/api/admin/games/${id}/back-on`, {});
});

test('a division director can rain out their own division, but not another', async () => {
  const mine = await game('Quarry Hills - Field A', et(10), et(12));                 // Farm 8
  const other = await game('Quarry Hills - Field B', et(13), et(15), 'A', 'B', 'Farm 9');
  await app.ok('john', 'POST', '/api/admin/people', { role: 'director', email: 'd8@x.test', name: 'D8', division: 'Farm 8' });
  await app.ok('d8', 'POST', '/api/auth/signup', { role: 'director', email: 'd8@x.test', pin: '2222', name: 'D8' });
  await app.ok('d8', 'POST', `/api/admin/games/${mine}/rainout`, { reason: 'rain' });
  assert.strictEqual(await statusOf(mine), 'rainout');
  const refused = await app.call('d8', 'POST', `/api/admin/games/${other}/rainout`, { reason: 'rain' });
  assert.strictEqual(refused.status, 403, 'refused on another division');
});

test('an umpire cannot rain out a game', async () => {
  const id = await staffed();
  const r = await app.call('alice', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  assert.strictEqual(r.status, 403);
});

test('a rained-out game is no longer live: an umpire cannot sign up for it', async () => {
  const id = await game('Quarry Hills - Field A', et(10), et(12));  // both slots open
  await app.ok('john', 'POST', `/api/admin/games/${id}/rainout`, { reason: 'rain' });
  // Field spot is open to any umpire, so only "not live" should block the claim.
  await app.fails(/cancelled|rained|started/, 'alice', 'POST', '/api/umpire/claim', { gameId: id, slot: 'field' });
});
