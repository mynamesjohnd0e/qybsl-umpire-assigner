// Admin data & go-live screens: teams (from the schedule), and
// backup / health-check / restore.
import { $, esc, S, api, toast, modal, confirmBox, fmtStamp } from './core.js';

// ── Teams ─────────────────────────────────────────────────────────────────────
async function viewTeams(main) {
  const t = await api('GET', '/api/admin/teams');
  const teamsByDiv = {};
  (t.teams || []).forEach(tm => { (teamsByDiv[tm.division] || (teamsByDiv[tm.division] = [])).push(tm); });
  const divs = (t.divisions || []).filter(d => teamsByDiv[d]);
  main.innerHTML = `<div class="spread"><div><h2>Teams</h2><p class="sub">Teams come from the schedule — these are the names umpires sign up against.</p></div></div>
    ${(t.teams && t.teams.length) ? divs.map(d => `<h3>${esc(d)}</h3>${teamsByDiv[d].map(teamCard).join('')}`).join('') : '<div class="empty">No teams yet. Upload a schedule under Schedule sync.</div>'}`;
}
function teamCard(tm) {
  return `<div class="scrow static"><span class="scrow-main"><b>${esc(tm.name)}</b>${tm.headCoach ? `<span class="small muted block">Coach: ${esc(tm.headCoach)}</span>` : ''}</span></div>`;
}

// ── Backup, health check and restore ──────────────────────────────────────────
async function viewBackup(main) {
  let chk;
  try { chk = await api('GET', '/api/admin/selfcheck'); } catch (e) { main.innerHTML = `<div class="note bad">${esc(e.message)}</div>`; return; }
  const test = S.info.testMode;
  main.innerHTML = `<h2>Backup &amp; safety</h2><p class="sub">Download a full backup, check the app is healthy, and (on the test copy) restore from a backup file.</p>
    <h3>Backup</h3>
    <p class="small muted">Downloads every record as one JSON file. Keep it somewhere safe.</p>
    <div><a class="btn" href="/api/admin/backup" download="qybsl-backup.json">Download backup</a></div>
    <h3>Health check</h3>
    <div class="sclist mt">
      ${checkRow('Settings loaded', chk.settingsLoaded)}
      ${checkRow('Admins configured', chk.adminConfigured)}
      ${checkRow('Schedule feed set up', chk.feedConfigured)}
      <div class="scrow static"><span class="scrow-main"><b>Games in the system</b></span><span>${chk.games}</span></div>
      <div class="scrow static"><span class="scrow-main"><b>Storage</b></span><span>${esc(chk.storage)}</span></div>
      <div class="scrow static"><span class="scrow-main"><b>Last nightly sync</b></span><span class="small muted">${chk.lastSyncAt ? esc(fmtStamp(chk.lastSyncAt)) : 'never'}</span></div>
    </div>
    ${test ? `<h3>Restore (test copy)</h3><p class="small muted">Replaces all data on the test copy with a backup file. The live app can't be restored from here.</p>
      <input type="file" id="restore-file" accept="application/json,.json"><div class="mt"><button class="btn red" id="restore-btn">Restore from file</button></div>`
      : '<div class="note info mt">Restore is only available on the test copy.</div>'}`;
  const rb = $('#restore-btn');
  if (rb) rb.onclick = async () => {
    const file = $('#restore-file').files[0];
    if (!file) return toast('Choose a backup file first.', true);
    if (!(await confirmBox('Restore the test copy?', 'This replaces every record on the test copy with the backup. It cannot be undone.', 'Restore', true))) return;
    try { const data = JSON.parse(await file.text()); await api('POST', '/api/admin/restore', data); toast('Restored.'); viewBackup(main); }
    catch (e) { toast(e.message, true); }
  };
}
function checkRow(label, ok) {
  return `<div class="scrow static"><span class="scrow-main"><b>${esc(label)}</b></span><span class="badge ${ok ? 'b-green' : 'b-red'}">${ok ? 'OK' : 'Check'}</span></div>`;
}

export { viewTeams, viewBackup };
