// End-to-end umpire-season walk — the dress rehearsal for the umpire-only app.
// It drives the whole lifecycle as real roles through the HTTP API and checks the
// invariants that matter most, the way the deleted league-wide season walk used
// to, but for the slim-down scope:
//
//   - sign-up rules hold (plate-only, one slot per game, approval required);
//   - swaps and urgent openings work;
//   - the division director (not a coach) confirms who worked, only in their
//     division;
//   - a worked spot is paid exactly once; a no-show is never paid; a rained-out
//     game is never paid;
//   - messaging stays in bounds: only umpires, their parents, the director, the
//     comms director and admins are ever emailed — no coach or other family
//     address, because coaches are gone and families hear through SportsEngine.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const H = require('../helpers');
const { etDateKey, addDaysToKey } = require('../../lib/time');
H.setupEnv();

let app, W;
before(async () => { app = await H.startApp(); });
after(() => app.close());
beforeEach(async () => {
  H.reset(); app.clearJars();
  W = await H.world(app);
  // A comms director so the rainout note has somewhere to go, and two division
  // directors (Farm 8 and Farm 9) who will confirm who worked.
  await app.ok('john', 'PUT', '/api/admin/settings', { commsDirectorEmail: 'comms@qybsl.test' });
  await app.ok('john', 'POST', '/api/admin/people', { role: 'director', email: 'f8@qybsl.test', name: 'Dana Farm8', division: 'Farm 8' });
  await app.ok('john', 'POST', '/api/admin/people', { role: 'director', email: 'f9@qybsl.test', name: 'Dee Farm9', division: 'Farm 9' });
  await app.ok('f8', 'POST', '/api/auth/signup', { role: 'director', email: 'f8@qybsl.test', pin: '2222', name: 'Dana Farm8' });
  await app.ok('f9', 'POST', '/api/auth/signup', { role: 'director', email: 'f9@qybsl.test', pin: '2222', name: 'Dee Farm9' });
});

const overview = () => app.ok('john', 'GET', '/api/admin/overview');
const gameById = async id => (await overview()).games.find(g => g.id === id);
async function pastGame(home, away, division = 'Farm 8') {
  const start = new Date(Date.now() - 3 * 3600e3).toISOString();
  const { id } = await app.ok('john', 'POST', '/api/admin/games', { start, division, home, away, field: 'Quarry Hills Field A' });
  return id;
}
const assign = (id, slot, umpireId) => app.ok('john', 'POST', `/api/admin/games/${id}/assign`, { slot, umpireId, force: true });

test('sign-up rules hold as umpires claim upcoming games', async () => {
  // A walk-in waiting for approval cannot claim anything.
  await app.fails(/approv/i, 'carl', 'POST', '/api/umpire/claim', { gameId: W.games.redSox, slot: 'field' });

  // Alice (plate-qualified) takes the plate; Bob (field only) is refused the plate.
  await app.ok('alice', 'POST', '/api/umpire/claim', { gameId: W.games.redSox, slot: 'plate' });
  await app.fails(/plate/i, 'bob', 'POST', '/api/umpire/claim', { gameId: W.games.cubs, slot: 'plate' });
  await app.ok('bob', 'POST', '/api/umpire/claim', { gameId: W.games.cubs, slot: 'field' });

  // One umpire, one slot per game: Alice cannot also take the field on her game.
  await app.fails(/already|one/i, 'alice', 'POST', '/api/umpire/claim', { gameId: W.games.redSox, slot: 'field' });

  // Dan (plate-qualified) takes the plate on the Cubs game.
  await app.ok('dan', 'POST', '/api/umpire/claim', { gameId: W.games.cubs, slot: 'plate' });

  const red = await gameById(W.games.redSox), cubs = await gameById(W.games.cubs);
  assert.strictEqual(red.slots.plate.umpireId, 'alice@x.test');
  assert.strictEqual(cubs.slots.plate.umpireId, 'dan@x.test');
  assert.strictEqual(cubs.slots.field.umpireId, 'bob@x.test');
});

test('a swap opens the spot and an urgent opening blasts eligible umpires', async () => {
  await app.ok('bob', 'POST', '/api/umpire/claim', { gameId: W.games.cubs, slot: 'field' });
  await app.ok('bob', 'POST', '/api/umpire/swap', { gameId: W.games.cubs, slot: 'field' });
  assert((await overview()).swaps.some(s => s.gameId === W.games.cubs && s.slot === 'field'), 'an open swap is listed');

  const before = (await H.outbox()).length;
  await app.ok('john', 'POST', `/api/admin/games/${W.games.redSox}/urgent`, { slot: 'field' });
  const blast = (await H.outbox()).slice(before).filter(m => m.kind === 'urgent');
  assert(blast.length >= 1, 'the urgent opening emails/texts eligible umpires');
});

test('the division director confirms worked; payouts pay a worked spot once and never a no-show or a rainout', async () => {
  const payRate = (await app.ok('john', 'GET', '/api/admin/settings')).payRate;

  // Three finished games. Alice works two; Bob no-shows one; Dan's Farm 9 game
  // is rained out so it is never paid even though Dan was assigned.
  const a = await pastGame('Red Sox', 'Yankees', 'Farm 8');
  const b = await pastGame('Cubs', 'Mets', 'Farm 8');
  const c = await pastGame('Orioles', 'Rays', 'Farm 9');
  await assign(a, 'plate', 'alice@x.test'); await assign(a, 'field', 'bob@x.test');
  await assign(b, 'plate', 'dan@x.test');   await assign(b, 'field', 'alice@x.test');
  await assign(c, 'plate', 'dan@x.test');

  // A Farm 9 director cannot confirm a Farm 8 game.
  await app.fails(/only your division/, 'f9', 'POST', `/api/admin/games/${a}/confirm`, { results: { plate: 'worked' } });

  await app.ok('f8', 'POST', `/api/admin/games/${a}/confirm`, { results: { plate: 'worked', field: 'noshow' } });
  await app.ok('f8', 'POST', `/api/admin/games/${b}/confirm`, { results: { plate: 'worked', field: 'worked' } });
  // Game C is rained out (Dan comes off it, no pay).
  await app.ok('f9', 'POST', `/api/admin/games/${c}/rainout`, { reason: 'rain' });

  const end = addDaysToKey(etDateKey(new Date()), 14);
  const pv = await app.ok('john', 'GET', `/api/admin/payouts/preview?end=${end}`);
  const line = n => pv.lines.find(l => l.name === n);

  // No-show never paid: Bob has no line at all.
  assert(!line('Bob Ump'), 'a no-show umpire is never paid');
  // Worked spots paid once each: Alice worked two spots (a-plate, b-field).
  assert.strictEqual(line('Alice Ump').amount, payRate * 2, 'two worked spots, paid once each');
  // Rained-out never paid: Dan worked only b-plate; his c-plate is rained out.
  assert.strictEqual(line('Dan Ump').amount, payRate, 'the rained-out game is not paid');

  // Pay, then the same games never pay again (paid exactly once).
  await app.ok('john', 'POST', '/api/admin/payouts/pay', { end });
  const after = await app.ok('john', 'GET', `/api/admin/payouts/preview?end=${end}`);
  assert.strictEqual(after.lines.length, 0, 'a worked spot is paid exactly once');
  const alicePay = (await app.ok('alice', 'GET', '/api/umpire/board')).pay;
  assert(alicePay.some(p => p.status === 'Paid'), 'the umpire sees the game as Paid');
});

test('across the whole walk, only umpires, parents, the director, comms and admins are ever emailed', async () => {
  // Drive a representative slice that sends mail: claims, an urgent opening, a
  // confirm (no mail) and a rainout (umpires + parents + comms note).
  await app.ok('alice', 'POST', '/api/umpire/claim', { gameId: W.games.redSox, slot: 'plate' });
  await app.ok('john', 'POST', `/api/admin/games/${W.games.redSox}/urgent`, { slot: 'field' });
  const past = await pastGame('Red Sox', 'Yankees', 'Farm 8');
  await assign(past, 'plate', 'alice@x.test');
  await assign(past, 'field', 'bob@x.test');
  await app.ok('f8', 'POST', `/api/admin/games/${past}/rainout`, { reason: 'rain' });

  // Allowed email addresses: every person on file, each umpire's parent, plus the
  // configured director and comms director. No coach or other family address.
  const [people, settings] = await Promise.all([
    overview().then(o => o.people),
    app.ok('john', 'GET', '/api/admin/settings')
  ]);
  const allowed = new Set();
  for (const p of people) {
    allowed.add(p.email);
    if (p.umpire?.parentEmail) allowed.add(p.umpire.parentEmail);
  }
  if (settings.directorEmail) allowed.add(settings.directorEmail);
  if (settings.commsDirectorEmail) allowed.add(settings.commsDirectorEmail);

  const emails = (await H.outbox()).filter(m => m.channel === 'email');
  assert(emails.length > 0, 'the walk actually sent some email');
  for (const m of emails) assert(allowed.has(m.to), `unexpected email recipient: ${m.to}`);
});
