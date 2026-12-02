/* 1 Little Story — टीम सिंक (v2)
   index.html में </body> से ठीक पहले यह एक लाइन जोड़ें:  <script src="sync.js"></script>
   यह फ़ाइल पुराने सिंक की जगह लेती है: हमेशा सिर्फ़ 30 दिन, और हर बदलाव सिर्फ़ उसी पंक्ति में। */

var TEAM_WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbzvAn_nArF_tuX1G8YXsysTDdsROiM5Os1W0RGYcP8bw7BnMwzBT5ai4_44exS5_-A/exec';

var writeChain = Promise.resolve(), pendingWrites = 0, writeSeq = 0, fetchInFlight = false;

/* कोई भी डेटा (शीट या ब्राउज़र) हमेशा 1–30 दिन में ही बदल जाता है: 523 जैसी गड़बड़ नहीं होगी */
function normalizeRows(rows) {
  var base = createDefaultSchedule(), byId = {};
  (rows || []).forEach(function (r) { if (r) byId[Number(r.id)] = r; });
  base.forEach(function (row) {
    var r = byId[row.id];
    if (!r) return;
    if (TEAM_MEMBERS.some(function (m) { return m.name === r.person; })) row.person = r.person;
    row.title = r.title || '';
    row.yt = !!r.yt;
    row.meta = !!r.meta;
    row.ytLink = r.ytLink || '';
    row.metaLink = r.metaLink || '';
    row.notes = r.notes || '';
  });
  return base;
}

function loadState() {
  var cached = null;
  try { cached = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) {}
  scheduleData = normalizeRows(Array.isArray(cached) ? cached : []);
  sheetSettings = { sheetUrl: DEFAULT_SHEET_URL, webAppUrl: TEAM_WEBAPP_URL };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(sheetSettings));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scheduleData));
  } catch (e) {}
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(scheduleData)); } catch (e) { console.error(e); }
}

function applyRemoteRows(rows) {
  scheduleData = normalizeRows(rows);
  saveState();
  updateDashboard();
}

async function callSheet(method, body) {
  var res;
  if (method === 'GET') {
    res = await fetch(TEAM_WEBAPP_URL + '?t=' + Date.now());
  } else {
    res = await fetch(TEAM_WEBAPP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  }
  var data = await res.json();
  if (data.status !== 'success') throw new Error(data.message || 'Sheet error');
  return data.rows || [];
}

function userIsEditingTable() {
  var a = document.activeElement;
  return !!(a && a.closest && a.closest('#schedule-table-body') && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
}

function markSynced() {
  updateSyncUI('saved');
  var t = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  document.getElementById('sync-subtext').textContent = 'हर बदलाव पूरी टीम को दिखेगा • आखिरी सिंक: ' + t;
}

async function pullFromSheet(opts) {
  opts = opts || {};
  if (fetchInFlight) return;
  if (!opts.force && (document.hidden || pendingWrites > 0 || userIsEditingTable())) return;
  fetchInFlight = true;
  var seqAtStart = writeSeq;
  updateSyncUI('syncing');
  try {
    var rows = await callSheet('GET');
    if (rows.length === 0) {
      // शीट खाली है: पहली बार 30 दिन भर दें (भरी हुई शीट कभी ओवरराइट नहीं होती)
      applyRemoteRows(await callSheet('POST', { action: 'seed', rows: scheduleData }));
    } else if (seqAtStart === writeSeq && pendingWrites === 0 && !userIsEditingTable()) {
      applyRemoteRows(rows);
    }
    markSynced();
    if (opts.manual) showToast('शीट से ताज़ा डेटा आ गया!', 'success');
  } catch (err) {
    console.error('Sheet pull failed:', err);
    updateSyncUI('error');
    if (opts.manual) showToast('शीट से जुड़ नहीं पाए। Apps Script की सेटिंग जाँचें।', 'error');
  } finally {
    fetchInFlight = false;
  }
}

function queueWrite(payload) {
  writeSeq++;
  pendingWrites++;
  updateSyncUI('syncing');
  writeChain = writeChain.then(async function () {
    var rows = null;
    try {
      try { rows = await callSheet('POST', payload); }
      catch (e) { rows = await callSheet('POST', payload); }
    } catch (err) {
      console.error('Sheet write failed:', err);
      updateSyncUI('error');
      showToast('Google Sheet में सेव नहीं हो पाया। इंटरनेट देखकर दोबारा कोशिश करें।', 'error');
    }
    pendingWrites--;
    if (rows) {
      if (pendingWrites === 0 && !userIsEditingTable()) applyRemoteRows(rows);
      markSynced();
    }
  });
}

/* पुराने फंक्शन की जगह: हर बदलाव सिर्फ़ उसी पंक्ति को अपडेट करता है */
function fetchFromGoogleAppsScript(manual) { return pullFromSheet({ force: !!manual, manual: !!manual }); }
function pushToGoogleAppsScript() {}
function syncWithGoogleSheet() { return pullFromSheet({ force: true, manual: true }); }

function togglePlatform(id, platform) {
  var row = scheduleData.find(function (r) { return r.id === id; });
  if (!row) return;
  row[platform] = !row[platform];
  saveState();
  var fields = {}; fields[platform] = row[platform];
  queueWrite({ action: 'update', id: id, fields: fields });
  updateDashboard();
  var label = platform === 'yt' ? 'YouTube' : 'Meta (FB+IG)';
  showToast(row.id + ' दिसंबर (' + row.person + '): ' + label + ' → ' + (row[platform] ? 'डल गया ✅' : 'बाकी ⏳'), row[platform] ? 'success' : 'info');
}

function updateRowField(id, field, value) {
  var row = scheduleData.find(function (r) { return r.id === id; });
  if (!row) return;
  row[field] = value;
  saveState();
  var fields = {}; fields[field] = value;
  queueWrite({ action: 'update', id: id, fields: fields });
  if (field === 'person' || field === 'ytLink' || field === 'metaLink') updateDashboard();
}

function saveSheetSettings() {
  closeSheetModal();
  showToast('टीम सिंक पहले से जुड़ा है।', 'info');
  pullFromSheet({ force: true, manual: true });
}

function resetAllDataConfirm() {
  resetClickCount++;
  if (resetClickCount === 1) {
    showToast('⚠️ इससे पूरी टीम का डेटा मिट जाएगा! पक्का हो तो दोबारा क्लिक करें।', 'warning');
    setTimeout(function () { resetClickCount = 0; }, 4000);
    return;
  }
  resetClickCount = 0;
  scheduleData = createDefaultSchedule();
  saveState();
  queueWrite({ action: 'reset', rows: scheduleData });
  updateDashboard();
  closeSheetModal();
  showToast('सभी 30 दिनों का डेटा रीसेट हो गया है।', 'info');
}

/* पुराना Apps Script कोड मॉडल से हटाएँ (गलती से कॉपी न हो) */
function patchModal() {
  var pre = document.getElementById('apps-script-code');
  if (pre) {
    pre.textContent = '// Apps Script पहले से लगा है। इसे बदलने की ज़रूरत नहीं।';
    var cb = pre.parentElement.querySelector('button');
    if (cb) cb.style.display = 'none';
  }
  var lbl = Array.prototype.find.call(document.querySelectorAll('#sheet-modal label'), function (l) { return l.textContent.indexOf('2.') !== -1; });
  if (lbl) lbl.textContent = '2. टीम सिंक Web App URL (पहले से जुड़ा है, बदलने की ज़रूरत नहीं):';
}

window.addEventListener('DOMContentLoaded', function () {
  patchModal();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) pullFromSheet(); });
});

/* "आज की ड्यूटी" और "कल तक होने थे" अब रोज़ असली तारीख़ से चलते हैं */
var lastAutoDate = '';
function setTodayDate() {
  var picker = document.getElementById('current-date-picker');
  if (!picker) return;
  var d = new Date();
  var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  if (iso === lastAutoDate) return; // तारीख़ वही है: हाथ से बदली हुई तारीख़ को न छुएँ
  lastAutoDate = iso;
  picker.value = iso;
  updateDashboard();
}
window.addEventListener('DOMContentLoaded', function () {
  setTodayDate();
  setInterval(setTodayDate, 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) setTodayDate(); });
});
