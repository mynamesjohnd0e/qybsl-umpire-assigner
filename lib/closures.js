// Rainouts (light). When a single game is off, a division director (or an admin)
// marks it rained out: the game drops out of play (G.isLive is false for a
// rainout, so it needs no umpires and is never paid), the assigned umpires come
// off it, and they and their parents are told. The Communications Director gets
// one ready-to-post note. Families hear through SportsEngine. "Back on" reverses
// it and tells the same people.
//
// There is no field-closure UI anymore: no closing a field or all of Quarry
// Hills for a window. A rainout is per game, triggered where the game is managed.
const store = require('./store');
const clock = require('./clock');
const notify = require('./notify');
const { getSettings } = require('./settings');
const G = require('./games');
const { fmtGame } = require('./time');

// Mark one game rained out: no pay, umpires off it, everyone affected told.
async function rainOutGame(user, gameId, reason) {
  const g = await store.get('games', gameId);
  if (!g) throw new Error('Game not found.');
  if (g.status === 'rainout') throw new Error('That game is already rained out.');
  if (!G.isLive(g)) throw new Error('That game is not on the schedule.');
  g.status = 'rainout';
  g.rainout = { reason: String(reason || 'rainout').trim() || 'rainout', by: user.email, at: clock.now().toISOString() };
  G.addHistory(g, `Rained out: ${g.rainout.reason}`, user.email);
  await store.set('games', gameId, g);
  await notifyClosure([g], { reopened: false });
  return { gameId, status: g.status };
}

// Put a rained-out game back on: restore it and tell the same people.
async function restoreGame(user, gameId) {
  const g = await store.get('games', gameId);
  if (!g) throw new Error('Game not found.');
  if (g.status !== 'rainout') throw new Error('That game is not rained out.');
  g.status = 'scheduled';
  delete g.rainout;
  G.addHistory(g, 'Back on after rainout', user.email);
  await store.set('games', gameId, g);
  await notifyClosure([g], { reopened: true });
  return { gameId, status: g.status };
}

const gameLine = g => `${g.division} · ${g.away && g.home ? `${g.away} at ${g.home}` : g.summary} — ${fmtGame(g.start)} · ${g.field || 'field TBD'}`;

// Notices: the assigned umpires (parents copied) and one note to the
// Communications Director listing each game once. No other address — families
// hear through SportsEngine.
async function notifyClosure(games, { reopened }) {
  if (!games.length) return;
  const s = await getSettings();
  const foot = await notify.footer();
  const verb = reopened ? 'is back on' : 'is rained out';
  for (const g of games) {
    const reason = g.rainout?.reason || 'rainout';
    const body = `This game ${verb}${reopened ? '' : ` (${reason})`}:\n\n${gameLine(g)}`;
    for (const k of G.SLOTS) {
      const email = g.slots?.[k]?.umpireId;
      if (!email) continue;
      const u = await store.get('people', email);
      if (u) await notify.toUmpire(u, {
        kind: reopened ? 'reopened' : 'rainout', gameId: g.id,
        subject: reopened ? `Back on: ${fmtGame(g.start)}` : `Rained out: ${fmtGame(g.start)} (no pay)`,
        text: `${body}\n\n${reopened ? 'You are on it again.' : 'You are off it (rained-out games are not paid).'}${foot}`,
        sms: reopened ? `QYBSL: your ${fmtGame(g.start)} game is back on.` : `QYBSL: your ${fmtGame(g.start)} game is rained out (no pay).`
      });
    }
  }
  if (s.commsDirectorEmail) {
    const lines = games.map(g => `• ${gameLine(g)}`).join('\n');
    await notify.sendEmail(
      s.commsDirectorEmail,
      reopened ? 'Games back on after rainout' : 'Rainout note to post in SportsEngine',
      `${reopened ? 'These games are back on:' : 'These games are rained out:'}\n\n${lines}\n\nPlease post this to families in SportsEngine.${foot}`,
      { kind: reopened ? 'comms-reopen' : 'comms-rainout' }
    );
  }
}

module.exports = { rainOutGame, restoreGame };
