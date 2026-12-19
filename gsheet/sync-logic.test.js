'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const G = require('./sync-logic.js');

const SECRET = 'test-secret-value-32chars!!';
const FILE_PATH = 'r/reg_turnover/secret.pdf';
const SITE_SECRET = 'SECRET-SITE-REMARK';
const PHONE = '0917-SECRET';
const PRIVATE_TITLE = 'HIDDEN-TITLE';
const OTHER_REG = 'OTHER-REGISTER-SECRET';

function biOpts(list) {
  return {
    blocks: { opts: [
      { v: 'B', en: 'Block B', zh: 'B区' },
      { v: 'C', en: 'Block C', zh: 'C区' }
    ]},
    disc: { opts: [
      { v: 'ele', en: 'Electrical', zh: '电气' },
      { v: 'civ', en: 'Civil', zh: '土建' },
      { v: 'mech', en: 'Mechanical', zh: '机务' }
    ]}
  };
}

function turnoverReg(extraFields) {
  const tree = [
    { id: 'pk1', parent: '', code: 'P0', en: 'Handover process', zh: '移交流程' },
    { id: 'ct2', parent: '', code: 'P2', en: 'As-built records & O&M manuals', zh: '竣工记录与运维手册' },
    { id: 'pk2', parent: 'ct2', code: 'P2.1', en: 'As-built records', zh: '竣工资料' },
    { id: 'pk2a', parent: 'pk2', code: 'P2.1.1', en: 'Electrical', zh: '电气' }
  ];
  const ST = [
    { v: 'not_started', en: 'Not started', zh: '未开始' },
    { v: 'in_progress', en: 'In progress', zh: '进行中' },
    { v: 'pending', en: 'Pending', zh: '暂缓 / 待定' },
    { v: 'completed', en: 'Completed', zh: '已完成', done: true }
  ];
  const OR = [
    { v: 'pending', en: 'Pending review', zh: '待审查', color: 'blue' },
    { v: 'accepted', en: 'Accepted', zh: '接受', color: 'green' }
  ];
  const fields = [
    { key: 'regNo', en: 'No.', zh: '序号', type: 'text' },
    { key: 'en', en: 'Document title', zh: '文件名称', type: 'text' },
    { key: 'zh', en: 'Name (中文)', zh: '文件名称', type: 'text' },
    { key: 'node', en: 'Package', zh: '文件包', type: 'tree', tree: tree },
    { key: 'disc', en: 'Discipline', zh: '专业', type: 'select', list: 'disc', multi: true },
    { key: 'areas', en: 'Block', zh: '区域', type: 'select', list: 'blocks', multi: true },
    { key: 'type', en: 'Type', zh: '类型', type: 'select', opts: [
      { v: 'deliverable', en: 'Deliverable', zh: '交付项' },
      { v: 'activity', en: 'Activity', zh: '活动' }
    ]},
    { key: 's1', en: 'Schedule', zh: '计划', type: 'section' },
    { key: 'start', en: 'Plan start', zh: '计划开始', type: 'date' },
    { key: 'finish', en: 'Plan finish', zh: '计划结束', type: 'date' },
    { key: 'progress', en: 'Progress', zh: '完成率', type: 'percent' },
    { key: 'status', en: 'Status', zh: '状态', type: 'select', opts: ST },
    { key: 'ownerResult', en: 'Owner result', zh: '业主结果', type: 'select', opts: OR },
    { key: 'qty', en: 'Quantity', zh: '数量', type: 'number' },
    { key: 'remarks', en: 'Remarks', zh: '备注', type: 'long', hide: true },
    { key: 'contacts', en: 'Contacts', zh: '对接人', type: 'select', list: 'people', multi: true },
    { key: 'hold', en: 'On hold', zh: '暂停', type: 'check' },
    { key: 'updates', en: 'Updates', zh: '更新记录', type: 'sub', cols: [
      { key: 'd', en: 'Date', zh: '日期', type: 'date' },
      { key: 'text', en: 'Update', zh: '更新内容', type: 'long' },
      { key: 'shot', en: 'Photo', zh: '照片', type: 'files' }
    ]},
    { key: 'span', en: 'Duration', zh: '工期', type: 'calc', calc: { op: 'days', a: 'start', b: 'finish' } },
    { key: 'attachments', en: 'Files', zh: '文件', type: 'files' },
    { key: 'photos', en: 'Photos', zh: '照片', type: 'files' },
    { key: 'links', en: 'Related records', zh: '关联记录', type: 'link' }
  ].concat(extraFields || []);
  return {
    id: 'reg_turnover',
    visibility: 'team',
    created_at: '2020-01-01T00:00:00Z',
    data: {
      tpl: 'turnover', en: 'Turnover documents', zh: '移交文件台账',
      roles: { title: 'en', title2: 'zh', no: 'regNo', start: 'start', finish: 'finish', progress: 'progress', status: 'status', block: 'areas', tree: 'node', kind: 'type' },
      fields: fields
    }
  };
}

function ctx(over) {
  const reg = turnoverReg();
  const records = [
    { id: 'a', register_id: 'reg_turnover', updated_at: '2026-12-01T00:00:00Z', data: {
      regNo: 'DOC-002', en: 'Advance notice', zh: '预通知', node: 'pk1', type: 'activity', status: 'not_started',
      attachments: [{ path: FILE_PATH, name: 'secret.pdf', type: 'application/pdf', size: 10 }]
    }},
    { id: 'b', register_id: 'reg_turnover', updated_at: '2026-12-02T03:04:05Z', data: {
      regNo: 'DOC-001', en: 'Pile drawings', zh: '桩图', node: 'pk2a', type: 'deliverable',
      status: 'not_started', progress: 0, start: '1999-01-01', finish: '1999-02-01', qty: 99, disc: ['mech'],
      remarks: 'Visible remark', contacts: ['zz'], hold: true,
      links: ['sw1', 'priv1'], dep: [{ id: 'sw1', lag: 2 }],
      updates: [{ _id: 'u1', d: '2026-01-02', text: 'Sent to owner', shot: [{ path: FILE_PATH, name: 'x.jpg', type: 'image/jpeg' }] }],
      attachments: [{ path: FILE_PATH, name: 'secret.pdf', size: 4 }],
      photos: [{ path: 'r/reg_turnover/photo.jpg', name: 'photo.jpg', type: 'image/jpeg' }]
    }},
    { id: 'c', register_id: 'reg_turnover', data: {
      regNo: 'DOC-001-01', en: 'String layout', zh: '组串', parent: 'b', node: 'pk2a', type: 'deliverable',
      status: 'completed', progress: 100, start: '2026-01-05', finish: '2026-01-20', areas: ['C'], qty: 2,
      disc: ['ele'], ownerResult: 'accepted', contacts: ['ln']
    }},
    { id: 'd', register_id: 'reg_turnover', data: {
      regNo: 'DOC-001-02', en: 'Earthing', zh: '接地', parent: 'b', node: 'pk2a', type: 'deliverable',
      status: 'completed', progress: 80, start: '2026-02-01', finish: '2026-03-01', areas: ['B'], qty: 3,
      disc: ['civ'], ownerResult: 'pending'
    }},
    { id: 'h', register_id: 'reg_turnover', data: {
      regNo: 'DOC-001-03', en: 'Joint inspection', zh: '联合巡检', parent: 'b', node: 'pk2a', type: 'activity',
      status: 'not_started', qty: 7, finish: '2026-06-01'
    }},
    { id: 'f', register_id: 'reg_turnover', data: {
      regNo: 'DOC-009', en: 'Counted parent', zh: '仍计数', parent: '', node: 'pk1', type: 'deliverable',
      asDoc: true, status: 'pending', start: '2026-04-01', finish: '2026-04-10'
    }},
    { id: 'g', register_id: 'reg_turnover', data: {
      regNo: 'DOC-009-01', en: 'Child of counted', zh: '子项', parent: 'f', node: 'pk1', type: 'deliverable', status: 'completed'
    }},
    { id: 'gp', register_id: 'reg_turnover', data: {
      regNo: 'DOC-100', en: 'Grand', zh: '总', node: 'pk2a', type: 'deliverable', status: 'not_started'
    }},
    { id: 'mid', register_id: 'reg_turnover', data: {
      regNo: 'DOC-100-01', en: 'Mid', zh: '中', parent: 'gp', node: 'pk2a', type: 'deliverable'
    }},
    { id: 'leaf', register_id: 'reg_turnover', data: {
      regNo: 'DOC-100-01-01', en: 'Leaf', zh: '叶', parent: 'mid', node: 'pk2a', type: 'deliverable', status: 'completed', progress: 100
    }},
    { id: 'site-row', register_id: 'reg_site', data: { en: OTHER_REG, remarks: SITE_SECRET } }
  ];
  return Object.assign({
    now: '2026-12-19T03:22:00Z',
    register: reg,
    registers: [
      reg,
      { id: 'reg_site', visibility: 'team', created_at: '2019-01-01T00:00:00Z', data: { tpl: 'site', en: 'Site works', zh: '现场施工', roles: { title: 'en', no: 'regNo' }, fields: [] } },
      { id: 'reg_old', visibility: 'team', created_at: '2018-01-01T00:00:00Z', data: { tpl: 'turnover', en: 'Old turnover', fields: [{ key: 'en', en: 'Title', type: 'text' }] } },
      { id: 'reg_turnover_private', visibility: 'private', data: { tpl: 'turnover', en: 'Private turnover' } }
    ],
    records: records,
    lists: biOpts(),
    peopleRegister: { id: 'reg_team', visibility: 'team', data: { kind: 'people', roles: { title: 'en', title2: 'zh', no: 'code' } } },
    peopleRecords: [
      { id: 'p1', data: { key: 'ln', en: 'Li Na', zh: '李娜', phone: PHONE } },
      { id: 'p2', data: { key: 'zz', en: 'Zhang Wei', zh: '张伟', phone: PHONE } }
    ],
    related: [
      { id: 'sw1', register_id: 'reg_site', data: { regNo: 'SW-3', en: 'Piling', zh: '打桩', remarks: SITE_SECRET, photos: [{ path: 'r/reg_site/secret.jpg', name: 's.jpg', type: 'image/jpeg' }] }, reg: { visibility: 'team', data: { roles: { title: 'en', title2: 'zh', no: 'regNo' } } } },
      { id: 'priv1', register_id: 'reg_priv', data: { regNo: 'X', en: PRIVATE_TITLE }, reg: { visibility: 'private', data: { roles: { title: 'en', no: 'regNo' } } } }
    ]
  }, over || {});
}

function payload() { return G.buildPayload(ctx()); }
function row(p, id) { return p.rows.filter(function (r) { return r.__id === id; })[0]; }
function dumped(p) { return JSON.stringify(p); }

test('picks the canonical team turnover register only', function () {
  const c = ctx();
  assert.equal(G.pickTurnover(c.registers).id, 'reg_turnover');
  const without = c.registers.filter(function (r) { return r.id !== 'reg_turnover'; });
  assert.equal(G.pickTurnover(without).id, 'reg_old');
  assert.equal(G.pickTurnover([{ id: 'reg_turnover', visibility: 'private', data: { tpl: 'turnover' } }]), null);
  const cleared = G.buildPayload({ registers: [{ id: 'reg_turnover', visibility: 'private', data: { tpl: 'turnover' } }], records: c.records });
  assert.equal(cleared.action, 'clear');
  assert.equal(cleared.rows.length, 0);
});

test('shapes turnover rows and drops every other register', function () {
  const p = payload();
  assert.equal(p.action, 'replace');
  assert.equal(p.source, 'work-web-turnover');
  assert.equal(p.registerId, 'reg_turnover');
  assert.equal(p.registerTitle, 'Turnover documents 移交文件台账');
  assert.ok(p.rows.length >= 8);
  assert.equal(row(p, 'site-row'), undefined);
  assert.ok(!dumped(p).includes(OTHER_REG));
  const ids = p.rows.map(function (r) { return r.__id; });
  assert.ok(ids.indexOf('a') < ids.indexOf('b'));
  assert.ok(ids.indexOf('b') < ids.indexOf('c'));
  assert.ok(ids.indexOf('c') < ids.indexOf('d'));
});

test('excludes attachment fields and attachment values', function () {
  const p = payload();
  const keys = p.columns.map(function (c) { return c.key; });
  assert.ok(!keys.includes('attachments'));
  assert.ok(!keys.includes('photos'));
  assert.ok(!keys.includes('s1'));
  assert.ok(!keys.includes('shot'));
  const text = dumped(p);
  assert.ok(!text.includes(FILE_PATH));
  assert.ok(!text.includes('secret.pdf'));
  assert.ok(!text.includes('photo.jpg'));
  assert.ok(!text.includes('r/reg_site'));
  assert.ok(text.includes('Visible remark'));
  assert.ok(text.includes('Sent to owner'));
});

test('resolves options, people, dates, packages, links and sub-tables', function () {
  const p = payload();
  const b = row(p, 'b');
  const c = row(p, 'c');
  const a = row(p, 'a');
  assert.equal(c.status, 'Completed 已完成');
  assert.equal(c.progress, '100%');
  assert.equal(c.start, '2026-01-05');
  assert.equal(c.disc, 'Electrical 电气');
  assert.equal(c.areas, 'Block C C区');
  assert.equal(c.contacts, 'Li Na 李娜');
  assert.equal(c.node, 'P2 As-built records & O&M manuals 竣工记录与运维手册 / P2.1 As-built records 竣工资料 / P2.1.1 Electrical 电气');
  assert.equal(b.node, c.node);
  assert.equal(b.links, 'SW-3 · Piling 打桩');
  assert.equal(b.__dep, 'SW-3 · Piling 打桩 (+2d)');
  assert.equal(b.updates, 'Date 日期: 2026-01-02 · Update 更新内容: Sent to owner');
  assert.equal(b.hold, 'Yes');
  assert.equal(a.__kind, 'Activity 活动');
  assert.equal(a.type, 'Activity 活动');
  assert.ok(!dumped(p).includes(PHONE));
  assert.ok(!dumped(p).includes(SITE_SECRET));
  assert.ok(!dumped(p).includes(PRIVATE_TITLE));
  assert.ok(!dumped(p).includes('priv1'));
});

test('rolls heading status, progress, dates, lists and sums up from sub-items', function () {
  const p = payload();
  const b = row(p, 'b');
  assert.equal(b.__kind, 'Heading 纲领');
  assert.equal(b.type, 'Heading 纲领');
  assert.equal(b.__level, 1);
  assert.equal(row(p, 'c').__level, 2);
  assert.equal(row(p, 'c').__parent, 'DOC-001 · Pile drawings 桩图');
  assert.equal(b.status, 'Completed 已完成');
  assert.equal(b.progress, '90%');
  assert.equal(b.start, '2026-01-05');
  assert.equal(b.finish, '2026-06-01');
  assert.equal(b.areas, 'Block B B区, Block C C区');
  assert.equal(b.disc, 'Electrical 电气, Civil 土建');
  assert.equal(b.qty, 5);
  assert.equal(b.contacts, 'Li Na 李娜');
  assert.equal(b.ownerResult, 'Accepted 1/2 接受 1/2');
  assert.ok(!dumped(p).includes('1999-01-01'));
  assert.equal(row(p, 'f').status, 'Pending 暂缓 / 待定');
  assert.equal(row(p, 'f').__kind, 'Document 文件');
  assert.equal(row(p, 'gp').status, 'Completed 已完成');
  assert.equal(row(p, 'leaf').__level, 3);
  assert.equal(row(p, 'c').span, 15);
});

test('columns follow field definitions as they are added, renamed, reordered and removed', function () {
  const first = payload();
  const reg = turnoverReg([{ key: 'trainer', en: 'Trainer', zh: '授课人', type: 'text' }]);
  const added = G.buildPayload(ctx({ register: reg, registers: [reg] }));
  assert.ok(added.columns.some(function (c) { return c.key === 'trainer' && c.header === 'Trainer 授课人'; }));
  assert.notEqual(first.schemaKey, added.schemaKey);
  const renamed = turnoverReg();
  renamed.data.fields.forEach(function (f) { if (f.key === 'remarks') { f.en = 'Comments'; f.zh = '意见'; } });
  const ren = G.buildPayload(ctx({ register: renamed, registers: [renamed] }));
  assert.ok(ren.columns.some(function (c) { return c.key === 'remarks' && c.header === 'Comments 意见'; }));
  assert.notEqual(added.schemaKey, ren.schemaKey);
  const reordered = turnoverReg();
  const status = reordered.data.fields.filter(function (f) { return f.key === 'status'; })[0];
  reordered.data.fields = [status].concat(reordered.data.fields.filter(function (f) { return f.key !== 'status'; }));
  const ord = G.buildPayload(ctx({ register: reordered, registers: [reordered] }));
  const keys = ord.columns.map(function (c) { return c.key; });
  assert.ok(keys.indexOf('status') < keys.indexOf('regNo'));
  assert.notEqual(ren.schemaKey, ord.schemaKey);
  const removed = turnoverReg();
  removed.data.fields = removed.data.fields.filter(function (f) { return f.key !== 'hold'; });
  const gone = G.buildPayload(ctx({ register: removed, registers: [removed] }));
  assert.ok(!gone.columns.some(function (c) { return c.key === 'hold'; }));
  assert.equal(row(gone, 'b').hold, undefined);
});

test('secret check rejects missing, short and wrong values', function () {
  assert.equal(G.secretOk('', SECRET), false);
  assert.equal(G.secretOk('short-secret', 'short-secret'), false);
  assert.equal(G.secretOk(SECRET + 'x', SECRET), false);
  assert.equal(G.secretOk(SECRET.slice(0, -1) + '?', SECRET), false);
  assert.equal(G.secretOk(SECRET, SECRET), true);
  assert.equal(G.secretOk(null, SECRET), false);
});

test('request handler validates the secret before loading or posting', async function () {
  let loaded = 0, posted = null;
  const bad = await G.handleSyncRequest({ action: 'push', secret: 'nope-nope-nope-nope' }, { secret: SECRET, webappUrl: 'https://script.example/exec' }, {
    load: function () { loaded++; return ctx(); },
    post: function () { throw new Error('should not post'); }
  });
  assert.equal(bad.status, 401);
  assert.equal(bad.json.error, 'unauthorized');
  assert.equal(loaded, 0);
  const resync = await G.handleSyncRequest({ action: 'resync', headerSecret: SECRET }, { secret: SECRET }, {
    load: function () { loaded++; return ctx(); },
    post: function () { throw new Error('resync does not push'); }
  });
  assert.equal(resync.status, 200);
  assert.equal(resync.json.action, 'replace');
  assert.equal(resync.json.secret, undefined);
  assert.ok(!JSON.stringify(resync.json).includes(FILE_PATH));
  const push = await G.handleSyncRequest({ action: 'push', secret: SECRET }, { secret: SECRET, webappUrl: 'https://script.example/exec' }, {
    load: function () { return ctx(); },
    post: function (url, body) { posted = { url: url, body: body }; }
  });
  assert.equal(push.status, 200);
  assert.equal(push.json.pushed, true);
  assert.equal(push.json.secret, undefined);
  assert.equal(push.json.rows > 0, true);
  assert.equal(posted.url, 'https://script.example/exec');
  assert.equal(posted.body.secret, SECRET);
  assert.equal(posted.body.action, 'replace');
  assert.ok(!JSON.stringify(posted.body).includes(FILE_PATH));
  assert.ok(!JSON.stringify(posted.body).includes(PHONE));
  const idle = await G.handleSyncRequest({ action: 'push', secret: SECRET }, { secret: SECRET }, {
    load: function () { return ctx(); }
  });
  assert.equal(idle.json.pushed, false);
  assert.equal(idle.json.reason, 'webapp url not set');
});

test('collectRefs lists record ids and not file paths', function () {
  const ids = G.collectRefs(ctx().records, turnoverReg().data.fields);
  assert.ok(ids.includes('sw1'));
  assert.ok(ids.includes('priv1'));
  assert.ok(ids.includes('b'));
  assert.ok(!ids.includes(FILE_PATH));
});

test('renderSheet builds a grid and refuses a foreign payload', function () {
  const view = G.renderSheet(payload());
  assert.equal(view.op, 'replace');
  assert.equal(view.hideId, true);
  assert.equal(view.headers[0], 'Record id 记录编号');
  assert.equal(view.rows[0][0].length > 0, true);
  assert.equal(view.rows.length, payload().rows.length);
  assert.equal(G.renderSheet({ source: 'other' }).op, 'reject');
  const cleared = G.renderSheet(G.buildPayload({ registers: [] }));
  assert.equal(cleared.headers[0], 'Status 状态');
  assert.equal(cleared.hideId, false);
});

test('edge function keeps a copy of the shaper', function () {
  const a = fs.readFileSync(path.join(__dirname, 'sync-logic.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../supabase/functions/gsheet-turnover/sync-logic.js'), 'utf8');
  assert.equal(a, b);
});

test('sql wires triggers without opening records or hardcoding a secret', function () {
  const sql = fs.readFileSync(path.join(__dirname, '../supabase/gsheet_turnover.sql'), 'utf8');
  assert.match(sql, /grant execute on function public\.gsheet_sync_touch\(\) to authenticated/);
  assert.match(sql, /grant execute on function public\.gsheet_sync_flush\(\) to authenticated/);
  assert.match(sql, /revoke all on function public\.gsheet_sync_send\(\) from public, anon, authenticated/);
  assert.match(sql, /revoke all on function public\.gsheet_sync_configure\(text, text\) from public, anon, authenticated/);
  assert.match(sql, /length\(p_secret\) < 16/);
  assert.doesNotMatch(sql, /create policy/i);
  assert.doesNotMatch(sql, /drop policy/i);
  assert.doesNotMatch(sql, /eyJ/);
  assert.match(sql, /grant execute on function public\.gsheet_sync_touch\(\) to service_role/);
  assert.match(sql, /gsheet_webhook_secret/);
  assert.match(sql, /'action', 'push'/);
});
