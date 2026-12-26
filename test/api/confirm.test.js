// Confirm-worked: the division director (or an admin) marks who worked each
// student game. A worked spot is paid; a no-show is logged and never paid.
// The coach role is gone, so the director is the only non-admin who can confirm,
// and only for their own division. Ratings are dropped for v1 — those endpoints
// no longer exist.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const H = require('../helpers');
H.setupEnv();

let app, W;
before(async () => { app = await H.startApp(); });
after(() => app.close());
beforeEach(async () => { H.reset(); app.clearJars(); W = await H.world(app); });

// A Farm 8 game three hours in the past, Alice on plate and Bob on field.
async function pastGame() {
  const start = new Date(Date.now() - 3 * 3600e3).toISOString();
  const { id } = await app.ok('john', 'POST', '/api/admin/games',
    { start, division: 'Farm 8', home: 'Red Sox', away: 'Yankees', field: 'Quarry Hills Field A' });
  await app.ok('john', 'POST', `/api/admin/games/${id}/assign`, { slot: 'plate', umpireId: 'alice@x.test', force: true });
  await app.ok('john', 'POST', `/api/admin/games/${id}/assign`, { slot: 'field', umpireId: 'bob@x.test', force: true });
  return id;
}

// A division director for Farm 8, and one for Farm 9 (the wrong division).
async function signInDirectors() {
  await app.ok('john', 'POST', '/api/admin/people', { role: 'director', email: 'farm8@x.test', name: 'Dana Farm8', division: 'Farm 8' });
  await app.ok('john', 'POST', '/api/admin/people', { role: 'director', email: 'farm9@x.test', name: 'Dee Farm9', division: 'Farm 9' });
  await app.ok('f8', 'POST', '/api/auth/signup', { role: 'director', email: 'farm8@x.test', pin: '2222', name: 'Dana Farm8' });
  await app.ok('f9', 'POST', '/api/auth/signup', { role: 'director', email: 'farm9@x.test', pin: '2222', name: 'Dee Farm9' });
}

test('the division director confirms who worked and who was a no-show', async () => {
  const PG = await pastGame();
  await signInDirectors();
  await app.ok('f8', 'POST', `/api/admin/games/${PG}/confirm`, { results: { plate: 'worked', field: 'noshow' } });
  const slots = (await app.ok('john', 'GET', '/api/admin/overview')).games.find(g => g.id === PG).slots;
  assert.strictEqual(slots.plate.worked, 'worked');
  assert.strictEqual(slots.field.worked, 'noshow');
  assert.strictEqual(slots.plate.confirmedBy, 'farm8@x.test', 'records who confirmed it');
});

test('an admin can confirm any division', async () => {
  const PG = await pastGame();
  await app.ok('john', 'POST', `/api/admin/games/${PG}/confirm`, { results: { plate: 'worked' } });
  const slots = (await app.ok('john', 'GET', '/api/admin/overview')).games.find(g => g.id === PG).slots;
  assert.strictEqual(slots.plate.worked, 'worked');
});

test('a director cannot confirm a game outside their division', async () => {
  const PG = await pastGame();
  await signInDirectors();
  await app.fails(/only your division/, 'f9', 'POST', `/api/admin/games/${PG}/confirm`, { results: { plate: 'worked' } });
});

test('confirming is refused before the game has started', async () => {
  await signInDirectors();
  await app.fails(/once the game has started/, 'f8', 'POST', `/api/admin/games/${W.games.redSox}/confirm`, { results: { plate: 'worked' } });
});

test('an umpire cannot confirm games', async () => {
  const PG = await pastGame();
  await app.fails(/.*/, 'alice', 'POST', `/api/admin/games/${PG}/confirm`, { results: { plate: 'worked' } });
});

test('the dropped ratings endpoints are gone', async () => {
  await app.fails(/.*/, 'john', 'GET', '/api/admin/ratings');
});
