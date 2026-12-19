/* Google Sheet side of the turnover sync.
   Paste this file AND gsheet/sync-logic.js (as SyncLogic.gs) into the sheet's Apps Script project.
   Extensions → Apps Script. The sheet must be container-bound so the menu and getActiveSpreadsheet work.
   Deploy → Web app → Execute as: Me → Who has access: Anyone.
   Script properties (Project settings → Script properties), never committed:
     WEBHOOK_SECRET   the same shared secret stored in Supabase (16+ characters)
     EDGE_URL         https://<project>.supabase.co/functions/v1/gsheet-turnover
   Anyone can open the web app URL; writes are refused without the secret. */
var GSHEET_NAME = 'Turnover';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Turnover sync')
    .addItem('Full resync from work-web', 'fullResync')
    .addToUi();
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function readBody_(e) {
  var raw = e && e.postData && e.postData.contents;
  if (!raw) return {};
  try { return JSON.parse(raw); } catch (err) { return {}; }
}

function givenSecret_(e, body) {
  var h = (e && e.headers) || {};
  return String(h['x-gsheet-secret'] || h['X-Gsheet-Secret'] || (body && body.secret) || (e && e.parameter && e.parameter.secret) || '');
}

function scriptProps_() { return PropertiesService.getScriptProperties(); }

function doGet() {
  return jsonOut({ ok: true, service: 'work-web-turnover' });
}

function doPost(e) {
  if (typeof GSheetSync === 'undefined' || !GSheetSync.secretOk) return jsonOut({ ok: false, error: 'Paste SyncLogic.gs as well' });
  var body = readBody_(e);
  var secret = scriptProps_().getProperty('WEBHOOK_SECRET') || '';
  if (!GSheetSync.secretOk(givenSecret_(e, body), secret)) return jsonOut({ ok: false, error: 'unauthorized' });
  var view = GSheetSync.renderSheet(body);
  if (!view || view.op === 'reject') return jsonOut({ ok: false, error: (view && view.error) || 'bad payload' });
  try {
    return withLock_(function () {
      return jsonOut(applyView_(sheetForWrite_(), view));
    });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message || err) });
  }
}

function fullResync() {
  var ui = SpreadsheetApp.getUi();
  if (typeof GSheetSync === 'undefined') { ui.alert('Paste SyncLogic.gs into this project (the file gsheet/sync-logic.js).'); return; }
  var secret = scriptProps_().getProperty('WEBHOOK_SECRET') || '';
  var url = scriptProps_().getProperty('EDGE_URL') || '';
  if (!url || !GSheetSync.secretOk(secret, secret)) {
    ui.alert('Set Script properties WEBHOOK_SECRET (16+ characters) and EDGE_URL, then run Full resync again.');
    return;
  }
  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-gsheet-secret': secret },
    payload: JSON.stringify({ action: 'resync', secret: secret }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  var text = res.getContentText() || '';
  var data;
  try { data = JSON.parse(text || '{}'); } catch (e) { data = {}; }
  if (code >= 400 || !data || data.ok === false || !data.action) {
    ui.alert('Resync failed (' + code + '): ' + String((data && data.error) || text).slice(0, 300));
    return;
  }
  var view = GSheetSync.renderSheet(data);
  var result = withLock_(function () { return applyView_(sheetForWrite_(), view); });
  ui.alert('Turnover sheet updated (' + ((result && result.rows) || 0) + ' rows).');
}

function sheetForWrite_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Open the turnover spreadsheet and run this from its script.');
  var sh = ss.getSheetByName(GSHEET_NAME);
  if (!sh) sh = ss.insertSheet(GSHEET_NAME);
  return sh;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function applyView_(sheet, view) {
  var stored = scriptProps_().getProperty('SCHEMA_KEY') || '';
  if (view.op === 'delete') {
    if (stored && view.schemaKey && stored !== view.schemaKey) return { ok: false, needsResync: true, error: 'schema changed' };
    return deleteRow_(sheet, view.id);
  }
  if (view.op === 'upsert') {
    if (!stored || (view.schemaKey && stored !== view.schemaKey)) return { ok: false, needsResync: true, error: 'schema changed' };
    return upsertRow_(sheet, view);
  }
  writeGrid_(sheet, view);
  scriptProps_().setProperty('SCHEMA_KEY', view.schemaKey || '');
  scriptProps_().setProperty('COLUMN_KEYS', JSON.stringify(view.keys || []));
  return { ok: true, action: 'replace', rows: (view.rows || []).length };
}

function writeGrid_(sheet, view) {
  sheet.clear();
  var head = view.headers && view.headers.length ? view.headers : ['Status 状态'];
  sheet.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#eef2f7');
  if (view.rows && view.rows.length) sheet.getRange(2, 1, view.rows.length, head.length).setValues(padRows_(view.rows, head.length));
  sheet.setFrozenRows(1);
  if (view.hideId) sheet.hideColumns(1);
  else sheet.showColumns(1);
  sheet.getRange(1, 1).setNote(view.note || '');
}

function padRows_(rows, width) {
  return rows.map(function (r) {
    var out = r.slice();
    while (out.length < width) out.push('');
    if (out.length > width) out = out.slice(0, width);
    return out.map(function (c) { return c == null ? '' : c; });
  });
}

function idColumn_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
}

function deleteRow_(sheet, id) {
  var ids = idColumn_(sheet);
  var at = ids.indexOf(String(id));
  if (at < 0) return { ok: true, action: 'delete', missing: true };
  sheet.deleteRows(at + 2, 1);
  return { ok: true, action: 'delete' };
}

function upsertRow_(sheet, view) {
  var row = (view.values || []).map(function (c) { return c == null ? '' : c; });
  var ids = idColumn_(sheet);
  var at = ids.indexOf(String(row[0]));
  var r = at < 0 ? ids.length + 2 : at + 2;
  sheet.getRange(r, 1, 1, row.length).setValues([row]);
  return { ok: true, action: 'upsert', id: row[0] };
}
