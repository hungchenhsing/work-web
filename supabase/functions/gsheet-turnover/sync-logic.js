/* Turnover register → Google Sheet payload.
   Pure functions: no network, no SpreadsheetApp. Node tests require() this file; Apps Script
   pastes it as SyncLogic.gs; the edge function imports it for the same shaping rules.
   Columns follow the register's field list (files / photos / sections omitted) so later
   field adds, renames, reorders and removals show up on the next sync without a code change. */
(function (root, factory) {
  var api = factory();
  if (root) root.GSheetSync = api;
  try {
    // Node require(). ESM (edge, Apps Script) has no free `module` binding.
    if (module && module.exports) module.exports = api;
  } catch (e) { /* not CommonJS */ }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  var SOURCE = 'work-web-turnover';
  var MIN_SECRET = 16;
  var HEAD_ROLES = ['status', 'progress', 'start', 'finish', 'astart', 'afinish'];
  var HEAD_UNION = ['blocks', 'disc', 'people'];
  var SKIP_TYPES = { files: 1, file: 1, photo: 1, photos: 1, attachment: 1, attachments: 1, section: 1 };
  var KIND_SET = ['doc', 'act', 'goods', 'idx'];
  var KIND_LABEL = { doc: 'Document 文件', act: 'Activity 活动', goods: 'Goods 物资', idx: 'Index 索引', head: 'Heading 纲领' };
  /* Same reading of a type name as js/model.js (item kind). */
  var KIND_IDX = /(^|[^a-z0-9])(mdl|index(es)?)(?![a-z0-9])|master document (list|index|register)|document (index|register|list)\b|(drawing|document) (index|list)\b|文件(索引|清单|目录)|索引|(图纸|竣工图|文件总?)目录|总目录|目錄|主文件(清单|索引)|图纸清单|圖紙清單|文件清單/i;
  var KIND_IDX_NOT = /\breview|审核|審核|对照|對照|check(ed)? against|index drawing|索引图|索引圖/i;
  var KIND_DOC = /\breports?\b|\brecords?\b|\bresults?\b|\bcertificat|\bdossiers?\b|\bpackages?\b|\bprocedures?\b|\bprotocols?\b|\bplans?\b|\bmanuals?\b|\bhandbooks?\b|\bregisters?\b|\blists?\b|checklists?|\bforms?\b|\bagreements?\b|\bdrawings?\b|\bdocument(s|ation)?\b|\bevidence\b|\bbackups?\b|data ?sheets?|\bsheets?\b|\bminutes\b|\bstatements?\b|\bspecifications?\b|\blogs?\b|\bletters?\b|\bphotos?\b|\bdata\b|\bsummar(y|ies)\b|\bITRs?\b|\bapprov|\bsubmi(ttal|ssion)s?\b|\btransmittals?\b|\boutline\b|\bwarrant(y|ies)\b|\bas-?built\b|\borders?\b|\bschedules?\b|training materials?|报告|報告|记录|記錄|结果|結果|证书|證書|证明|證明|资料|資料|文件|方案|程序|计划|計劃|手册|手冊|登记|登記|清单|清單|目录|表格|记录表|检查表|檢查表|签到表|登记表|数据表|一览表|协议|協議|图纸|圖紙|竣工图|布置图|系统图|接线图|原理图|平面图|结构图|示意图|单线图|基础图|图集|备份|纪要|紀要|大纲|大綱|函|报验单|申请单|签证单|数据|數據|日志|日誌|课件|教材|照片|批复|报审|報審|送审|送審|报批|報批|质保|質保|说明书|說明書/i;
  var KIND_GOODS = /spare parts?|\bspares?\b|\btools?\b|\bequipment\b|\bconsumables?\b|\bmaterials?\b|\bgoods\b|备品|備品|备件|備件|工具|设备|設備|耗材|物资|物資|材料/i;
  var KIND_ACT = /activit|活动|活動|milestone|里程碑|\btasks?\b|任务|任務|\bevents?\b|事件|\bnotices?\b|notification|通知|\bpassed\b|通过|通過|\bissued\b|签发|簽發|颁发|頒發|\bre-?tests?\b|复测|複測|\bexpiry\b|\bexpires\b|到期|\bends\b|结束|結束|\bdecision\b|决定|決定|\buploaded\b|上传|上傳|\bagreed\b|\bdeadline\b|最迟|最遲|\bkick-?off\b|\bmeetings?\b|会议|會議|walk-?down|\bwitness(ed)?\b|\btests?\b|\btesting\b|测试|測試|试验|試驗|\bSAT\b|\bFAT\b|\bcommissioning\b|调试|調試|\btrainings?\b|培训|培訓|\binspections?\b|检查|檢查|巡检|巡檢|验收|驗收|\bhand-?over\b|移交|taking-?over|接收|\bcalibration\b|校验|校驗|校准|校準/i;

  function bi(en, zh) {
    en = en == null ? '' : String(en).trim();
    zh = zh == null ? '' : String(zh).trim();
    if (en && zh && en !== zh) return en + ' ' + zh;
    return en || zh;
  }
  function asArr(v) {
    if (v == null || v === '') return [];
    return Array.isArray(v) ? v : [v];
  }
  function isAttachment(v) {
    return !!v && typeof v === 'object' && !Array.isArray(v) && typeof v.path === 'string' && !!(v.name || v.size || v.sha || v.type);
  }
  function skipType(t) { return !!SKIP_TYPES[t]; }
  function regData(r) { return (r && (r.data || r.d)) || {}; }
  function visibilityOf(r) { return (r && (r.visibility || r.vis)) || ''; }
  function isTeamTurnover(r) {
    var d = regData(r);
    return !!r && visibilityOf(r) === 'team' && d.tpl === 'turnover';
  }
  /* Prefer the canonical id from setup, otherwise the oldest team turnover register.
     Keep this in step with gsheet_turnover_id() in supabase/gsheet_turnover.sql. */
  function pickTurnover(registers) {
    var cands = (registers || []).filter(isTeamTurnover);
    cands.sort(function (a, b) {
      var ap = a.id === 'reg_turnover' ? 0 : 1, bp = b.id === 'reg_turnover' ? 0 : 1;
      if (ap !== bp) return ap - bp;
      var ac = a.created_at || '', bc = b.created_at || '';
      if (ac < bc) return -1;
      if (ac > bc) return 1;
      return String(a.id).localeCompare(String(b.id));
    });
    return cands[0] || null;
  }
  function num(v) {
    if (v == null || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var n = parseFloat(String(v).replace(/,/g, ''));
    return isNaN(n) ? null : n;
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function d2n(s) {
    if (!s) return null;
    var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(String(s));
    if (!m) return null;
    return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5);
  }
  function n2d(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function calcVal(op, a, b) {
    if (op === 'days') {
      var x = d2n(a), y = d2n(b);
      return x == null || y == null ? null : y - x;
    }
    a = num(a); b = num(b);
    if (a == null || b == null) return null;
    if (op === 'pct') return b ? Math.round(a / b * 1000) / 10 : null;
    if (op === 'sub') return a - b;
    if (op === 'add') return a + b;
    if (op === 'mul') return a * b;
    return null;
  }
  function cap(s) {
    s = s == null ? '' : String(s);
    return s.length > 30000 ? s.slice(0, 30000) + ' …' : s;
  }
  function fieldHeader(f) {
    return bi(f.en, f.zh) || f.key || '';
  }
  function kindLast(re, t) {
    var g = new RegExp(re.source, 'gi'), m, at = -1;
    while ((m = g.exec(t))) { at = m.index; if (!m[0].length) g.lastIndex++; }
    return at;
  }
  function nameKind(t) {
    if (!t) return null;
    if (KIND_IDX.test(t) && !KIND_IDX_NOT.test(t)) return 'idx';
    if (KIND_DOC.test(t)) return null;
    if (/tool ?box talks?|班前(会|會)?/i.test(t)) return 'act';
    var h = String(t).replace(/\s+(of|for|on|to)\s+[^\/]*/gi, ' ');
    var g = kindLast(KIND_GOODS, h), a = kindLast(KIND_ACT, h);
    if (g < 0 && a < 0) return null;
    return g > a ? 'goods' : 'act';
  }
  function optKind(o) {
    if (!o) return 'doc';
    if (o.cls && KIND_SET.indexOf(o.cls) >= 0) return o.cls;
    if (o.count === true) return 'doc';
    var parts = [o.v, o.en, o.zh].filter(function (x) { return typeof x === 'string' && x; }).join(' / ');
    var k = nameKind(parts) || 'doc';
    return o.count === false && k === 'doc' ? 'act' : k;
  }
  function schemaKey(columns) {
    var s = columns.map(function (c) { return c.key + '\u0001' + c.header + '\u0001' + (c.type || ''); }).join('\u0002');
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return 's' + h.toString(16);
  }
  function cellOut(v) {
    if (v == null) return '';
    if (typeof v === 'number') return isFinite(v) ? v : '';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'object') return '';
    return cap(v);
  }
  function secretOk(got, exp) {
    got = typeof got === 'string' ? got : '';
    exp = typeof exp === 'string' ? exp : '';
    if (exp.length < MIN_SECRET) return false;
    var n = got.length ^ exp.length;
    var len = got.length > exp.length ? got.length : exp.length;
    for (var i = 0; i < len; i++) {
      var g = i < got.length ? got.charCodeAt(i) : 0;
      var e = i < exp.length ? exp.charCodeAt(i) : 0;
      n |= g ^ e;
    }
    return n === 0;
  }

  function collectRefs(records, fields) {
    var ids = {}, out = [];
    function add(id) {
      if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(id) || ids[id]) return;
      ids[id] = 1; out.push(id);
    }
    (records || []).forEach(function (rec) {
      var d = (rec && (rec.data || rec.d)) || {};
      add(d.parent);
      (fields || []).forEach(function (f) {
        if (!f || f.type !== 'link') return;
        asArr(d[f.key]).forEach(add);
      });
      asArr(d.dep).forEach(function (x) { if (x && x.id) add(x.id); });
    });
    return out;
  }

  function peopleOptions(peopleReg, peopleRecs) {
    if (!peopleReg || visibilityOf(peopleReg) !== 'team') return null;
    var ro = regData(peopleReg).roles || {};
    var out = [], seen = {};
    (peopleRecs || []).forEach(function (r) {
      var d = (r && (r.data || r.d)) || {};
      var en = String(d[ro.title] || '').trim();
      var zh = String(d[ro.title2] || '').trim();
      var code = String(d.key || '').trim();
      var v = code || en || zh;
      if (!v || seen[v]) return;
      seen[v] = 1;
      out.push({ v: v, en: en || zh || v, zh: en && zh ? zh : '' });
    });
    out.sort(function (a, b) { return a.en.localeCompare(b.en); });
    return out;
  }

  function makeModel(ctx, reg) {
    var data = regData(reg);
    var roles = data.roles || {};
    var fields = (Array.isArray(data.fields) ? data.fields : []).filter(function (f) { return f && typeof f === 'object' && f.key; });
    var byKey = {};
    fields.forEach(function (f) { byKey[f.key] = f; });
    var lists = ctx.lists || {};
    var ppl = peopleOptions(ctx.peopleRegister, ctx.peopleRecords);
    var recs = [];
    var byId = {};
    (ctx.records || []).forEach(function (raw) {
      if (!raw || !raw.id) return;
      var rid = raw.register_id || raw.reg || reg.id;
      if (rid !== reg.id) return;
      var rec = { id: raw.id, register_id: reg.id, data: raw.data || raw.d || {}, updated_at: raw.updated_at || raw.ua || '', _reg: reg };
      recs.push(rec);
      byId[rec.id] = rec;
    });
    (ctx.related || []).forEach(function (raw) {
      if (!raw || !raw.id || byId[raw.id]) return;
      var rg = raw.reg || raw.register || null;
      if (!rg || visibilityOf(rg) !== 'team') return;
      byId[raw.id] = { id: raw.id, register_id: raw.register_id || '', data: raw.data || raw.d || {}, _reg: rg, _related: true };
    });
    var kids = {};
    recs.forEach(function (r) {
      var p = r.data.parent;
      if (p && p !== r.id && byId[p] && !byId[p]._related) (kids[p] = kids[p] || []).push(r);
    });
    var cache = {}, stack = {};

    function optsOf(f) {
      if (!f) return [];
      if (f.list === 'people' && ppl) return ppl;
      if (f.list && lists[f.list] && Array.isArray(lists[f.list].opts)) return lists[f.list].opts;
      return Array.isArray(f.opts) ? f.opts : [];
    }
    function optOf(f, v) {
      var opts = optsOf(f);
      for (var i = 0; i < opts.length; i++) if (opts[i] && opts[i].v === v) return opts[i];
      return null;
    }
    function roleField(name) { return roles[name] ? byKey[roles[name]] : null; }
    function isHead(rec) { return !!(rec && kids[rec.id] && kids[rec.id].length && !(rec.data && rec.data.asDoc)); }
    function typeKind(rec) {
      var f = roleField('kind');
      if (!f) return 'doc';
      var v = rec.data[f.key];
      return optKind(optOf(f, Array.isArray(v) ? v[0] : v));
    }
    function ownKind(rec) {
      var k = rec.data && rec.data.itemKind;
      return typeof k === 'string' && KIND_SET.indexOf(k) >= 0 ? k : null;
    }
    function recKind(rec) {
      if (!rec) return 'doc';
      if (isHead(rec)) return 'head';
      return ownKind(rec) || typeKind(rec);
    }
    function noCount(rec) { var k = recKind(rec); return k !== 'doc' && k !== 'head'; }
    function orOk(o) { return !!o && (!!o.done || /^accept/i.test(o.v || '') || o.color === 'green'); }
    function inProgOpt(opts) {
      return opts.filter(function (o) { return o.v === 'in_progress'; })[0]
        || opts.filter(function (o) { return !o.done && (/in progress|ongoing|\bwip\b/i.test(o.en || '') || /进行|進行|处理中|處理中/.test(o.zh || '')); })[0]
        || null;
    }
    function headRules() {
      var m = {};
      fields.forEach(function (f) {
        if (!f.key || skipType(f.type)) return;
        var hr = null;
        for (var i = 0; i < HEAD_ROLES.length; i++) if (roles[HEAD_ROLES[i]] === f.key) hr = HEAD_ROLES[i];
        if (hr) m[f.key] = hr;
        else if (f.key === roles.kind && f.type === 'select') m[f.key] = 'kind';
        else if (f.key === 'ownerResult' && f.type === 'select') m[f.key] = 'or';
        else if (f.type === 'select' && (f.key === roles.block || HEAD_UNION.indexOf(f.list) >= 0)) m[f.key] = 'union';
        else if (f.type === 'number') m[f.key] = 'sum';
      });
      return m;
    }
    var rules = headRules();

    function storedOrCalc(rec, field, depth) {
      if (!field) return null;
      if (depth > 8) return rec.data[field.key];
      if (field.type === 'calc' && field.calc && field.calc.op && field.calc.op !== 'lk') {
        return calcVal(field.calc.op, operand(rec, field.calc.a, depth), operand(rec, field.calc.b, depth));
      }
      if (field.type === 'percent' && field.auto) {
        var c = calcVal(field.auto.op || 'pct', operand(rec, field.auto.a, depth), operand(rec, field.auto.b, depth));
        if (c != null) return clamp(c, 0, 100);
      }
      return rec.data[field.key];
    }
    function operand(rec, key, depth) {
      var f = byKey[key];
      if (!f) return rec.data[key];
      return scalar(rawVal(rec, f, (depth || 0) + 1));
    }
    function scalar(v) {
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, '__text')) return null;
      if (Array.isArray(v)) return v.length ? v[0] : null;
      return v;
    }
    function rawVal(rec, field, depth) {
      if (!rec || !field) return null;
      var rolled = headRoll(rec);
      if (rolled && rolled.text && rolled.text[field.key] != null) return { __text: rolled.text[field.key] };
      if (rolled && rolled.k && Object.prototype.hasOwnProperty.call(rolled.k, field.key)) return rolled.k[field.key];
      return storedOrCalc(rec, field, depth || 0);
    }
    function statusScalar(rec) {
      var f = roleField('status');
      if (!f) return null;
      return scalar(rawVal(rec, f));
    }
    function isDone(rec) {
      var f = roleField('status');
      if (!f) return false;
      var o = optOf(f, statusScalar(rec));
      return !!(o && o.done);
    }
    function progressOf(rec) {
      var rolled = headRoll(rec);
      var pf = roleField('progress');
      if (rolled && pf && Object.prototype.hasOwnProperty.call(rolled.k, pf.key) && rolled.k[pf.key] != null) return num(rolled.k[pf.key]);
      if (!pf) return isDone(rec) ? 100 : null;
      var v = num(storedOrCalc(rec, pf, 0));
      if (v == null) {
        if (isDone(rec)) return 100;
        var st = statusScalar(rec);
        return st != null && st !== '' ? 0 : null;
      }
      return clamp(v, 0, 100);
    }
    function planOf(rec) {
      var sf = roleField('start'), ff = roleField('finish');
      var s = sf ? d2n(scalar(rawVal(rec, sf))) : null;
      var f = ff ? d2n(scalar(rawVal(rec, ff))) : null;
      if (s == null) s = f;
      if (f == null) f = s;
      if (s == null) return null;
      if (f < s) { var t = s; s = f; f = t; }
      return { s: s, f: f };
    }
    function headRoll(rec) {
      if (!rec || !rec.id) return null;
      if (Object.prototype.hasOwnProperty.call(cache, rec.id)) return cache[rec.id];
      if (!isHead(rec)) { cache[rec.id] = null; return null; }
      if (stack[rec.id]) return null;
      stack[rec.id] = 1;
      var all = kids[rec.id] || [];
      var counted = all.filter(function (kd) { return !noCount(kd); });
      var use = counted.length ? counted : all;
      var out = { k: {}, text: {} };
      var sf = roleField('status');
      if (sf) {
        var opts = optsOf(sf);
        var sts = use.map(function (k) { return statusScalar(k); });
        var dn = use.filter(isDone).length;
        var st = null;
        function tally(arr) {
          var n = {}, best = null;
          arr.forEach(function (v) { if (v == null || v === '') return; n[v] = (n[v] || 0) + 1; });
          Object.keys(n).forEach(function (v) {
            var o = optOf(sf, v), oi = o ? opts.indexOf(o) : 1e6;
            var bo = best != null ? optOf(sf, best) : null, bi2 = bo ? opts.indexOf(bo) : 1e6;
            if (best == null || n[v] > n[best] || (n[v] === n[best] && oi < bi2)) best = v;
          });
          return best;
        }
        if (dn === use.length && use.length) st = tally(sts.filter(function (v) { var o = optOf(sf, v); return o && o.done; }));
        else if (sts.length && sts.every(function (v) { return v === sts[0]; })) st = sts[0];
        else {
          var first = opts[0] && opts[0].v;
          var started = dn > 0 || use.some(function (k, i) {
            var v = sts[i], p = progressOf(k);
            return (v != null && v !== '' && v !== first) || (p != null && p > 0);
          });
          if (!started) st = first || null;
          else {
            var ip = inProgOpt(opts);
            var nd = function (v) { var o = optOf(sf, v); return !(o && o.done); };
            st = ip ? ip.v : tally(sts.filter(function (v) { return v !== first && nd(v); })) || tally(sts.filter(nd)) || first || null;
          }
        }
        out.status = st == null ? null : st;
      }
      Object.keys(rules).forEach(function (key) {
        var f = byKey[key], rule = rules[key];
        if (!f) return;
        if (rule === 'kind') out.k[key] = f.multi ? ['__head'] : '__head';
        else if (rule === 'union') {
          var seen = {}, vs = [];
          all.forEach(function (kd) {
            asArr(rawVal(kd, f)).forEach(function (v) {
              if (v && typeof v === 'object') return;
              if (v != null && v !== '' && !seen[v]) { seen[v] = 1; vs.push(v); }
            });
          });
          var ord = optsOf(f).map(function (o) { return o.v; });
          vs.sort(function (a, b) {
            var x = ord.indexOf(a), y = ord.indexOf(b);
            return (x < 0 ? 1e6 : x) - (y < 0 ? 1e6 : y);
          });
          out.k[key] = !vs.length ? null : (f.multi || vs.length > 1 ? vs : vs[0]);
        } else if (rule === 'sum') {
          var tot = null;
          use.forEach(function (kd) { var x = num(scalar(rawVal(kd, f))); if (x != null) tot = (tot || 0) + x; });
          out.k[key] = tot == null ? null : Math.round(tot * 1e6) / 1e6;
        } else if (rule === 'or') {
          var ov = use.map(function (kd) { return scalar(rawVal(kd, f)); });
          var oks = ov.filter(function (v) { return orOk(optOf(f, v)); });
          if (!ov.some(function (v) { return v != null && v !== ''; })) out.k[key] = null;
          else if (oks.length === use.length && use.length) {
            var cnt = {}, best = null;
            oks.forEach(function (v) { cnt[v] = (cnt[v] || 0) + 1; if (best == null || cnt[v] > cnt[best]) best = v; });
            out.k[key] = f.multi ? [best] : best;
          } else if (ov.every(function (v) { return v === ov[0]; })) out.k[key] = f.multi ? [ov[0]] : ov[0];
          else {
            out.k[key] = null;
            out.text[key] = 'Accepted ' + oks.length + '/' + use.length + ' 接受 ' + oks.length + '/' + use.length;
          }
        }
      });
      var pf = roleField('progress');
      if (pf && pf.auto && rules[pf.auto.a] === 'sum' && rules[pf.auto.b] === 'sum' && num(out.k[pf.auto.a]) != null && num(out.k[pf.auto.b])) {
        var cq = calcVal(pf.auto.op || 'pct', out.k[pf.auto.a], out.k[pf.auto.b]);
        if (cq != null) out.progress = clamp(Math.round(cq), 0, 100);
      }
      if (out.progress == null && use.length) {
        var ps = use.map(progressOf).filter(function (x) { return x != null; });
        var doneN = use.filter(isDone).length;
        out.progress = ps.length ? Math.round(ps.reduce(function (s, x) { return s + x; }, 0) / ps.length) : Math.round(doneN / use.length * 100);
      }
      var s = null, e = null;
      all.forEach(function (kd) {
        var p = planOf(kd);
        if (p) { s = s == null ? p.s : Math.min(s, p.s); e = e == null ? p.f : Math.max(e, p.f); }
      });
      out.start = s != null ? n2d(s) : null;
      out.finish = e != null ? n2d(e) : null;
      var af = roleField('astart'), ff = roleField('afinish');
      if (af) {
        var as = null;
        all.forEach(function (kd) { var x = d2n(scalar(rawVal(kd, af))); if (x != null) as = as == null ? x : Math.min(as, x); });
        out.astart = as != null ? n2d(as) : null;
      }
      if (ff) {
        var ae = null, every = all.every(function (kd) {
          var x = d2n(scalar(rawVal(kd, ff)));
          if (x != null) ae = ae == null ? x : Math.max(ae, x);
          return x != null;
        });
        out.afinish = every && ae != null ? n2d(ae) : null;
      }
      HEAD_ROLES.forEach(function (r) {
        var key = roles[r];
        if (key && rules[key] && out[r] !== undefined) out.k[key] = out[r];
      });
      if (pf && rules[pf.key] && out.progress != null) out.k[pf.key] = out.progress;
      delete stack[rec.id];
      cache[rec.id] = out;
      return out;
    }

    function treeById(f) {
      var m = {};
      (f.tree || []).forEach(function (n) { if (n && n.id) m[n.id] = n; });
      return m;
    }
    function treePath(f, id) {
      var m = treeById(f), parts = [], n = m[id], g = 0, seen = {};
      while (n && g++ < 30 && !seen[n.id]) {
        seen[n.id] = 1;
        parts.unshift(((n.code ? n.code + ' ' : '') + bi(n.en, n.zh)).trim());
        n = n.parent ? m[n.parent] : null;
      }
      return parts.filter(Boolean).join(' / ');
    }
    function formatSelect(f, v) {
      var parts = [];
      asArr(v).forEach(function (x) {
        if (x == null || x === '' || (x && typeof x === 'object')) return;
        if (x === '__head') { parts.push(KIND_LABEL.head); return; }
        var o = optOf(f, x);
        parts.push(o ? (bi(o.en, o.zh) || String(x)) : String(x));
      });
      return parts.join(', ');
    }
    function formatCheck(v) {
      if (v == null || v === '') return '';
      if (v === false || v === 0 || v === '0' || v === 'false' || v === 'no' || v === 'No' || v === '否') return 'No';
      return 'Yes';
    }
    function formatSub(f, rows) {
      var cols = (f.cols || []).filter(function (c) { return c && c.key && !skipType(c.type); });
      return asArr(rows).filter(function (row) { return row && typeof row === 'object' && !isAttachment(row); }).map(function (row) {
        return cols.map(function (c) {
          var y = row[c.key];
          if (isAttachment(y) || (Array.isArray(y) && y.length && y.every(isAttachment))) return '';
          var text = formatByType(c, y);
          if (!text && text !== 0) return '';
          return (bi(c.en, c.zh) || c.key) + ': ' + text;
        }).filter(Boolean).join(' · ');
      }).filter(Boolean).join('\n');
    }
    function labelOf(id) {
      if (id == null || id === '') return '';
      var rec = byId[id];
      if (!rec || !rec._reg || visibilityOf(rec._reg) !== 'team') return '';
      var ro = regData(rec._reg).roles || {};
      var d = rec.data || {};
      var no = ro.no ? String(d[ro.no] || '').trim() : '';
      var en = ro.title ? String(d[ro.title] || '').trim() : '';
      var zh = ro.title2 ? String(d[ro.title2] || '').trim() : '';
      var title = bi(en, zh);
      if (!no && !title) return '';
      return (no ? no + ' · ' : '') + (title || 'Untitled');
    }
    function formatLink(v) {
      return asArr(v).map(labelOf).filter(Boolean).join(', ');
    }
    function formatDep(v) {
      return asArr(v).map(function (x) {
        if (!x || typeof x !== 'object' || !x.id) return '';
        var lab = labelOf(x.id);
        if (!lab) return '';
        var lag = +x.lag;
        if (lag) lab += ' (' + (lag > 0 ? '+' : '') + lag + 'd)';
        return lab;
      }).filter(Boolean).join(', ');
    }
    function formatByType(f, v) {
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, '__text')) return cap(v.__text);
      if (skipType(f.type)) return '';
      if (isAttachment(v) || (Array.isArray(v) && v.length && v.every(isAttachment))) return '';
      switch (f.type) {
        case 'select': return formatSelect(f, v);
        case 'tree': return v ? treePath(f, v) : '';
        case 'check': return formatCheck(v);
        case 'percent': return v == null || v === '' || num(v) == null ? '' : Math.round(num(v)) + '%';
        case 'number': {
          var n = num(v);
          return n == null ? (v == null || v === '' ? '' : cap(v)) : n;
        }
        case 'calc':
          if (f.calc && f.calc.op === 'pct') return v == null || v === '' ? '' : Math.round(+v) + '%';
          return v == null || v === '' ? '' : (typeof v === 'number' ? v : cap(v));
        case 'date': {
          if (!v) return '';
          var s = String(Array.isArray(v) ? v[0] : v);
          var m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
          if (!m) return cap(s);
          return (+m[1]) + '-' + String(+m[2]).padStart(2, '0') + '-' + String(+m[3]).padStart(2, '0');
        }
        case 'link': return formatLink(v);
        case 'sub': return cap(formatSub(f, v));
        case 'url':
        case 'text':
        case 'long':
          return v == null || typeof v === 'object' ? '' : cap(v);
        default:
          if (v == null || typeof v === 'object') return '';
          return cap(v);
      }
    }
    function formatField(rec, f) {
      if (f.type === 'calc' && f.calc && f.calc.op === 'lk') return '';
      return formatByType(f, rawVal(rec, f));
    }
    function depthOf(rec) {
      var d = 0, p = rec, g = 0, seen = {};
      while (p && g++ < 12) {
        if (seen[p.id]) break;
        seen[p.id] = 1;
        var pid = p.data && p.data.parent;
        if (!pid || pid === p.id || !byId[pid] || byId[pid]._related) break;
        d++;
        p = byId[pid];
      }
      return d + 1;
    }
    function treeField() {
      return roleField('tree') || fields.filter(function (f) { return f.type === 'tree'; })[0] || null;
    }
    function ordered() {
      var tf = treeField();
      var order = {}, seq = 0, nodes = (tf && tf.tree) || [], nk = {};
      nodes.forEach(function (n) { if (!n || !n.id) return; var p = n.parent || ''; (nk[p] = nk[p] || []).push(n); });
      (function walk(pid) { (nk[pid] || []).forEach(function (n) { order[n.id] = seq++; walk(n.id); }); })('');
      function pkgKey(rec) {
        if (!tf) return 1e9;
        var id = rec.data[tf.key];
        if (id == null || id === '' || order[id] == null) return 1e9;
        var m = {};
        nodes.forEach(function (n) { if (n && n.id) m[n.id] = n; });
        var n = m[id], g = 0, top = n;
        while (n && n.parent && m[n.parent] && g++ < 30) { n = m[n.parent]; top = n; }
        return top && order[top.id] != null ? order[top.id] : 1e9;
      }
      function noOf(rec) {
        var f = roleField('no');
        return f ? String(rec.data[f.key] || '') : '';
      }
      var inSet = {};
      recs.forEach(function (r) { inSet[r.id] = 1; });
      var childs = {};
      recs.forEach(function (r) {
        var p = r.data.parent;
        if (p && p !== r.id && inSet[p]) (childs[p] = childs[p] || []).push(r);
      });
      Object.keys(childs).forEach(function (id) {
        childs[id].sort(function (a, b) { return noOf(a).localeCompare(noOf(b), undefined, { numeric: true }) || String(a.id).localeCompare(String(b.id)); });
      });
      var roots = recs.filter(function (r) { var p = r.data.parent; return !(p && p !== r.id && inSet[p]); });
      var groups = {}, gorder = [];
      roots.forEach(function (r) {
        var k = pkgKey(r);
        if (!groups[k]) { groups[k] = []; gorder.push(k); }
        groups[k].push(r);
      });
      gorder.sort(function (a, b) { return a - b; });
      var out = [];
      function walkRec(r, guard) {
        if (guard[r.id]) return;
        guard[r.id] = 1;
        out.push(r);
        (childs[r.id] || []).forEach(function (k) { walkRec(k, guard); });
      }
      gorder.forEach(function (k) {
        groups[k].sort(function (a, b) { return noOf(a).localeCompare(noOf(b), undefined, { numeric: true }) || String(a.id).localeCompare(String(b.id)); });
        var guard = {};
        groups[k].forEach(function (r) { walkRec(r, guard); });
      });
      return out;
    }

    function columns() {
      var cols = [
        { key: '__id', header: 'Record id 记录编号', type: 'meta' },
        { key: '__level', header: 'Level 层级', type: 'meta' },
        { key: '__parent', header: 'Parent 上级', type: 'meta' },
        { key: '__kind', header: 'Item kind 事项种类', type: 'meta' },
        { key: '__star', header: 'Key 重点', type: 'meta' },
        { key: '__ext', header: 'Owner can see 业主可见', type: 'meta' },
        { key: '__asDoc', header: 'Counted as a document 计为一份文件', type: 'meta' },
        { key: '__dep', header: 'Starts after 前置事项', type: 'meta' },
        { key: '__updated', header: 'Updated 更新时间', type: 'meta' }
      ];
      fields.forEach(function (f) {
        if (skipType(f.type)) return;
        if (f.key.indexOf('__') === 0) return;
        cols.push({ key: f.key, header: fieldHeader(f), type: f.type || 'text' });
      });
      return cols;
    }
    function rowOf(rec) {
      var row = {};
      var parent = rec.data.parent && byId[rec.data.parent] && !byId[rec.data.parent]._related ? byId[rec.data.parent] : null;
      row.__id = rec.id;
      row.__level = depthOf(rec);
      row.__parent = parent ? labelOf(parent.id) : '';
      row.__kind = KIND_LABEL[recKind(rec)] || KIND_LABEL.doc;
      row.__star = rec.data.star ? 'Yes' : '';
      row.__ext = rec.data.ext ? 'Yes' : 'No';
      row.__asDoc = rec.data.asDoc ? 'Yes' : '';
      row.__dep = formatDep(rec.data.dep);
      row.__updated = rec.updated_at ? String(rec.updated_at) : '';
      fields.forEach(function (f) {
        if (skipType(f.type) || f.key.indexOf('__') === 0) return;
        row[f.key] = formatField(rec, f);
      });
      return row;
    }
    return { columns: columns, rows: function () { return ordered().map(rowOf); }, fields: fields };
  }

  function clearPayload(now, reason) {
    return {
      v: 1,
      source: SOURCE,
      action: 'clear',
      reason: reason || 'No team turnover register',
      registerId: '',
      registerTitle: '',
      schemaKey: '',
      syncedAt: now || '',
      columns: [],
      rows: []
    };
  }

  function buildPayload(ctx) {
    ctx = ctx || {};
    var now = ctx.now || '';
    var reg = ctx.registers ? pickTurnover(ctx.registers) : (isTeamTurnover(ctx.register) ? ctx.register : null);
    if (!reg) return clearPayload(now, 'No team turnover register 没有对团队可见的移交台账');
    var model = makeModel(ctx, reg);
    var columns = model.columns();
    var rows = model.rows();
    var d = regData(reg);
    return {
      v: 1,
      source: SOURCE,
      action: 'replace',
      registerId: reg.id,
      registerTitle: bi(d.en, d.zh) || reg.id,
      schemaKey: schemaKey(columns),
      syncedAt: now,
      columns: columns,
      rows: rows,
      note: ''
    };
  }

  function renderSheet(payload) {
    if (!payload || payload.source !== SOURCE) return { op: 'reject', error: 'bad payload' };
    if (payload.action === 'clear') {
      return {
        op: 'replace', schemaKey: '', hideId: false, keys: ['status'],
        headers: ['Status 状态'],
        rows: [[payload.reason || 'No team turnover register']],
        note: 'work-web turnover sync · ' + (payload.syncedAt || '')
      };
    }
    if (payload.action === 'delete') return { op: 'delete', id: payload.id, schemaKey: payload.schemaKey || '' };
    if (payload.action === 'upsert') {
      var cols = payload.columns || [];
      return {
        op: 'upsert',
        schemaKey: payload.schemaKey || '',
        keys: cols.map(function (c) { return c.key; }),
        headers: cols.map(function (c) { return c.header; }),
        values: cols.map(function (c) { return cellOut(payload.row && payload.row[c.key]); }),
        hideId: true
      };
    }
    var columns = payload.columns || [];
    var note = (payload.registerTitle || 'Turnover') + ' · synced ' + (payload.syncedAt || '') +
      ' · ' + ((payload.rows && payload.rows.length) || 0) + ' rows · ' + (payload.schemaKey || '');
    return {
      op: 'replace',
      schemaKey: payload.schemaKey || '',
      hideId: true,
      keys: columns.map(function (c) { return c.key; }),
      headers: columns.map(function (c) { return c.header; }),
      rows: (payload.rows || []).map(function (r) { return columns.map(function (c) { return cellOut(r[c.key]); }); }),
      note: note
    };
  }

  function handleSyncRequest(input, env, deps) {
    return Promise.resolve().then(function () {
      input = input || {};
      env = env || {};
      deps = deps || {};
      var given = input.headerSecret || input.secret || '';
      if (!secretOk(given, env.secret)) return { status: 401, json: { ok: false, error: 'unauthorized' } };
      var action = input.action === 'resync' ? 'resync' : (input.action === 'push' || input.action == null || input.action === '' ? 'push' : null);
      if (!action) return { status: 400, json: { ok: false, error: 'bad action' } };
      if (typeof deps.load !== 'function') return { status: 500, json: { ok: false, error: 'sync failed' } };
      return Promise.resolve(deps.load()).then(function (ctx) {
        var payload = buildPayload(ctx || {});
        if (action === 'resync') return { status: 200, json: payload };
        var summary = { ok: true, pushed: false, action: payload.action, rows: (payload.rows || []).length, schemaKey: payload.schemaKey || '' };
        if (!env.webappUrl) {
          summary.reason = 'webapp url not set';
          return { status: 200, json: summary };
        }
        if (typeof deps.post !== 'function') return { status: 500, json: { ok: false, error: 'sync failed' } };
        var body = {};
        Object.keys(payload).forEach(function (k) { body[k] = payload[k]; });
        body.secret = env.secret;
        return Promise.resolve(deps.post(env.webappUrl, body)).then(function () {
          summary.pushed = true;
          return { status: 200, json: summary };
        });
      });
    });
  }

  return {
    SOURCE: SOURCE,
    MIN_SECRET: MIN_SECRET,
    secretOk: secretOk,
    pickTurnover: pickTurnover,
    collectRefs: collectRefs,
    buildPayload: buildPayload,
    renderSheet: renderSheet,
    handleSyncRequest: handleSyncRequest,
    schemaKey: schemaKey
  };
});
