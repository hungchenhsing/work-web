'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const G = require('./sync-logic.js');

const SECRET = 'test-secret-value-32chars!!';

function sheetMock() {
  var grid = [];
  var hidden = {};
  var notes = {};
  var frozen = 0;
  function range(r, c, nr, nc) {
    return {
      setValues: function (vals) {
        for (var i = 0; i < vals.length; i++) {
          var rr = grid[r - 1 + i] || (grid[r - 1 + i] = []);
          for (var j = 0; j < vals[i].length; j++) rr[c - 1 + j] = vals[i][j];
        }
        return this;
      },
      getValues: function () {
        var out = [];
        for (var i = 0; i < nr; i++) {
          var row = [];
          for (var j = 0; j < nc; j++) {
            var cell = (grid[r - 1 + i] || [])[c - 1 + j];
            row.push(cell == null ? '' : cell);
          }
          out.push(row);
        }
        return out;
      },
      setFontWeight: function () { return this; },
      setBackground: function () { return this; },
      setNote: function (s) { notes[r + ',' + c] = s; return this; }
    };
  }
  return {
    grid: grid,
    hidden: hidden,
    notes: notes,
    clear: function () { grid.length = 0; },
    getLastRow: function () {
      var n = 0;
      for (var i = 0; i < grid.length; i++) {
        if (grid[i] && grid[i].some(function (cell) { return cell !== '' && cell != null; })) n = i + 1;
      }
      return n;
    },
    getRange: function (r, c, nr, nc) { return range(r, c, nr || 1, nc || 1); },
    setFrozenRows: function (n) { frozen = n; },
    hideColumns: function (i) { hidden[i] = true; },
    showColumns: function (i) { hidden[i] = false; },
    deleteRows: function (r, n) { grid.splice(r - 1, n); },
    frozen: function () { return frozen; }
  };
}

function load(sheet, props, extras) {
  var alerts = [];
  var fetches = [];
  var context = {
    GSheetSync: G,
    SpreadsheetApp: {
      getUi: function () {
        return {
          alert: function (m) { alerts.push(String(m)); },
          createMenu: function () { return { addItem: function () { return this; }, addToUi: function () {} }; }
        };
      },
      getActiveSpreadsheet: function () {
        return {
          getSheetByName: function () { return sheet; },
          insertSheet: function () { return sheet; }
        };
      }
    },
    PropertiesService: { getScriptProperties: function () { return {
      getProperty: function (k) { return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
      setProperty: function (k, v) { props[k] = String(v); }
    }; } },
    LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
    UrlFetchApp: { fetch: function (url, opt) { fetches.push({ url: url, opt: opt }); return (extras && extras.fetch) ? extras.fetch(url, opt) : { getResponseCode: function () { return 500; }, getContentText: function () { return ''; } }; } },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: function (s) { return { _s: s, setMimeType: function () { return this; } }; }
    },
    console: console
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'Code.gs'), 'utf8'), context);
  context._alerts = alerts;
  context._fetches = fetches;
  return context;
}

function reg() {
  return {
    id: 'reg_turnover', visibility: 'team', created_at: '2020-01-01',
    data: {
      tpl: 'turnover', en: 'Turnover documents', zh: '移交文件台账',
      roles: { title: 'en', no: 'regNo', status: 'status', kind: 'type' },
      fields: [
        { key: 'regNo', en: 'No.', zh: '序号', type: 'text' },
        { key: 'en', en: 'Document title', zh: '文件名称', type: 'text' },
        { key: 'status', en: 'Status', zh: '状态', type: 'select', opts: [{ v: 'in_progress', en: 'In progress', zh: '进行中' }] },
        { key: 'type', en: 'Type', zh: '类型', type: 'select', opts: [{ v: 'deliverable', en: 'Deliverable', zh: '交付项' }] },
        { key: 'attachments', en: 'Files', zh: '文件', type: 'files' }
      ]
    }
  };
}

function sample() {
  return G.buildPayload({
    now: '2026-12-19T00:00:00Z',
    register: reg(),
    records: [{ id: 'r1', register_id: 'reg_turnover', updated_at: '2026-12-19T00:00:00Z', data: {
      regNo: 'DOC-1', en: 'Pile drawings', status: 'in_progress', type: 'deliverable',
      attachments: [{ path: 'r/reg_turnover/secret.pdf', name: 'secret.pdf', size: 3 }]
    } }]
  });
}

test('webhook rejects a bad secret and does not write the sheet', function () {
  var sheet = sheetMock();
  sheet.grid.push(['keep']);
  var ctx = load(sheet, { WEBHOOK_SECRET: SECRET });
  var res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({ secret: 'wrong-wrong-wrong-xx', source: 'work-web-turnover' }) } })._s);
  assert.equal(res.ok, false);
  assert.equal(res.error, 'unauthorized');
  assert.deepEqual(sheet.grid, [['keep']]);
});

test('a push rewrites the turnover sheet without attachment paths', function () {
  var sheet = sheetMock();
  var props = { WEBHOOK_SECRET: SECRET };
  var ctx = load(sheet, props);
  var body = sample();
  body.secret = SECRET;
  var res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } })._s);
  assert.equal(res.ok, true);
  assert.equal(res.action, 'replace');
  assert.equal(sheet.grid[0][0], 'Record id 记录编号');
  assert.equal(sheet.hidden[1], true);
  var flat = JSON.stringify(sheet.grid);
  assert.ok(flat.includes('Pile drawings'));
  assert.ok(flat.includes('In progress 进行中'));
  assert.ok(flat.includes('DOC-1'));
  assert.ok(!flat.includes('secret.pdf'));
  assert.ok(!flat.includes('in_progress'));
  assert.equal(props.SCHEMA_KEY, body.schemaKey);

  var stale = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify({
    secret: SECRET, source: 'work-web-turnover', action: 'upsert', schemaKey: 'stale',
    columns: body.columns, row: body.rows[0]
  }) } })._s);
  assert.equal(stale.needsResync, true);
  assert.ok(flat === JSON.stringify(sheet.grid));
});

test('clear wipes previous turnover rows', function () {
  var sheet = sheetMock();
  var ctx = load(sheet, { WEBHOOK_SECRET: SECRET, SCHEMA_KEY: 'old' });
  var body = sample();
  body.secret = SECRET;
  ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  assert.ok(sheet.getLastRow() > 1);
  var cleared = G.buildPayload({ registers: [] });
  cleared.secret = SECRET;
  var res = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(cleared) } })._s);
  assert.equal(res.ok, true);
  assert.equal(sheet.grid[0][0], 'Status 状态');
  assert.equal(sheet.grid.length, 2);
  assert.ok(String(sheet.grid[1][0]).indexOf('No team turnover register') >= 0);
  assert.ok(!JSON.stringify(sheet.grid).includes('Pile drawings'));
  assert.equal(sheet.hidden[1], false);
});

test('header secret is accepted and the menu resync writes the payload', function () {
  var sheet = sheetMock();
  var props = { WEBHOOK_SECRET: SECRET, EDGE_URL: 'https://example.supabase.co/functions/v1/gsheet-turnover' };
  var remote = sample();
  var ctx = load(sheet, props, { fetch: function () {
    return { getResponseCode: function () { return 200; }, getContentText: function () { return JSON.stringify(remote); } };
  } });
  ctx.onOpen();
  ctx.fullResync();
  assert.equal(ctx._fetches.length, 1);
  assert.equal(ctx._fetches[0].opt.headers['x-gsheet-secret'], SECRET);
  assert.ok(JSON.stringify(sheet.grid).includes('Pile drawings'));
  assert.ok(ctx._alerts[0].indexOf('updated') >= 0);
});
