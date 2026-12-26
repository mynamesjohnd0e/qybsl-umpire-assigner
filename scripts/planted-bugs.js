// Proves the test suite actually bites. For each deliberately planted bug, this
// breaks one rule in the real code, runs the tests that cover it, and checks
// they go red — then restores the code. If a break does NOT turn a test red, the
// suite has a hole and this script fails the build. This is the Sprint 0
// promise: a pushed bug is blocked from deploying.
//
// Run: npm run planted-bugs
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const file = p => path.join(ROOT, p);

// Each bug: a single, surgical edit to a rule, and the tests that must catch it.
// Umpire-only scope (Dec 2026 slim-down): bugs for removed features (scores,
// standings, brackets, pitch counts, rosters, Snack Shack) left with those
// features; the coach role became the division director and field closures
// became per-game rainouts.
const BUGS = [
  // Sign-up rules.
  {
    name: 'weekly game limit off by one',
    file: 'lib/games.js',
    find: 'if (inWeek >= s.weeklyCap)',
    replace: 'if (inWeek > s.weeklyCap)',
    tests: ['test/unit/games-rules.test.js', 'test/api/claim.test.js']
  },
  {
    name: 'plate-qualified rule removed',
    file: 'lib/games.js',
    find: "if (slot === 'plate' && !u.plateQualified)",
    replace: "if (slot === 'plate' && false)",
    tests: ['test/unit/games-rules.test.js', 'test/api/claim.test.js']
  },
  {
    name: 'reconfirm expiry ignores game start',
    file: 'lib/jobs.js',
    find: 'if (new Date(cur.start) <= now) {',
    replace: 'if (false) {',
    tests: ['test/api/reconfirm.test.js', 'test/api/sync-csv.test.js']
  },
  // Confirm-worked and payouts.
  {
    name: 'confirming is allowed before the game has started',
    file: 'lib/confirm.js',
    find: 'if (new Date(game.start) > clock.now())',
    replace: 'if (false)',
    tests: ['test/api/confirm.test.js']
  },
  {
    name: 'payout includes no-shows',
    file: 'lib/payouts.js',
    find: "if (sl.worked === 'worked') {",
    replace: "if (sl.worked === 'worked' || sl.worked === 'noshow') {",
    tests: ['test/api/payouts.test.js']
  },
  // Messaging.
  {
    name: 'parent copy dropped from umpire messages',
    file: 'lib/notify.js',
    find: 'u.parentEmail ? sendEmail(u.parentEmail,',
    replace: 'false ? sendEmail(u.parentEmail,',
    tests: ['test/api/messaging.test.js']
  },
  // Division directors.
  {
    name: 'division director scope removed (can manage any division)',
    file: 'lib/auth.js',
    find: '(division && u.director && (u.director.divisions || []).includes(division))',
    replace: 'true',
    tests: ['test/api/director.test.js']
  },
  // Schedule import and teams.
  {
    name: 'unmatched team names never reported',
    file: 'lib/teams.js',
    find: 'if (!idx.has(key)) out.push(String(n).trim());',
    replace: 'if (false) out.push(String(n).trim());',
    tests: ['test/unit/teams.test.js', 'test/api/teams.test.js']
  },
  {
    name: 'makeups are not paired to their original',
    file: 'lib/sync.js',
    find: 'if (original) {',
    replace: 'if (false) {',
    tests: ['test/api/makeups.test.js']
  },
  // Rainouts (light, per game).
  {
    name: 'a rained-out game is still treated as live',
    file: 'lib/games.js',
    find: "const isLive = g => g.status !== 'cancelled' && g.status !== 'rainout';",
    replace: "const isLive = g => g.status !== 'cancelled';",
    tests: ['test/api/closures.test.js']
  },
  {
    name: 're-raining an already rained-out game re-notifies',
    file: 'lib/closures.js',
    find: "if (g.status === 'rainout') throw new Error('That game is already rained out.');",
    replace: "if (false) throw new Error('That game is already rained out.');",
    tests: ['test/api/closures.test.js']
  },
  // Go-live safety (preview truth, self-check, restore fidelity).
  {
    name: 'an upload preview is not a dry run — it saves',
    file: 'lib/sync.js',
    find: 'if (opts.preview) return summary;',
    replace: 'if (false) return summary;',
    tests: ['test/api/golive.test.js']
  },
  {
    name: 'the self-check reads ok even with no admin configured',
    file: 'lib/backup.js',
    find: 'checks.ok = checks.settingsLoaded && checks.adminConfigured;',
    replace: 'checks.ok = checks.settingsLoaded;',
    tests: ['test/api/golive.test.js']
  },
  {
    name: 'restore writes blank records instead of the backed-up ones',
    file: 'lib/backup.js',
    find: 'await store.set(c, id, doc); n++;',
    replace: 'await store.set(c, id, {}); n++;',
    tests: ['test/api/golive.test.js']
  }
];

// Returns true if the test run passed (exit 0), false if it failed (red).
function testsPass(tests) {
  try {
    execFileSync('node', ['--test', ...tests], { cwd: ROOT, stdio: 'ignore' });
    return true;
  } catch (_) {
    return false;
  }
}

let gaps = 0;
for (const bug of BUGS) {
  const full = file(bug.file);
  const original = fs.readFileSync(full, 'utf8');
  if (!original.includes(bug.find)) {
    console.error(`SETUP ERROR: could not find the line to break for "${bug.name}" in ${bug.file}.`);
    console.error('  The code changed; update scripts/planted-bugs.js to match.');
    process.exit(2);
  }
  let caught;
  try {
    fs.writeFileSync(full, original.replace(bug.find, bug.replace));
    caught = !testsPass(bug.tests); // broken code should make the tests fail
  } finally {
    fs.writeFileSync(full, original); // always restore
  }
  if (caught) {
    console.log(`  caught: ${bug.name}`);
  } else {
    gaps++;
    console.error(`  MISSED: ${bug.name} — the tests stayed green with the rule broken!`);
  }
}

if (gaps) {
  console.error(`\n${gaps} planted bug(s) slipped past the tests. Add coverage before closing the sprint.`);
  process.exit(1);
}
console.log(`\nAll ${BUGS.length} planted bugs were caught. The suite blocks a broken rule from deploying.`);
