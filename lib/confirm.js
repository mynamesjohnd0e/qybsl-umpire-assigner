// Confirm-worked: the division director (or an admin) marks which umpires
// actually worked each student game. A worked spot is paid; a no-show is not.
// Permission (director of the division, or admin) is checked at the route.
const store = require('./store');
const clock = require('./clock');
const G = require('./games');

// results: { plate: 'worked'|'noshow', field: 'worked'|'noshow' }
async function confirmGame(user, gameId, results) {
  return store.transact(async tx => {
    const game = await tx.get('games', gameId);
    if (!game || game.track !== 'student') throw new Error('Game not found.');
    if (!G.isLive(game)) throw new Error('This game was cancelled.');
    if (new Date(game.start) > clock.now()) throw new Error('You can confirm once the game has started.');
    for (const k of G.SLOTS) {
      const r = results?.[k];
      const sl = game.slots[k];
      if (!r || !sl.umpireId) continue;
      if (!['worked', 'noshow'].includes(r)) throw new Error('Choose Worked or No-show.');
      if (sl.paidPayoutId) continue; // already paid, locked
      sl.worked = r;
      sl.confirmedBy = user.email;
      sl.confirmedAt = clock.now().toISOString();
      G.addHistory(game, `${G.SLOT_LABEL[k]} marked ${r === 'worked' ? 'worked' : 'no-show'}`, user.email);
    }
    tx.set('games', gameId, game);
    return game;
  });
}

module.exports = { confirmGame };
