/* منطق مشترك بين الملف المجمّع والصفحة الرئيسية: أي إقرار يُحتسب لكل شهر، وتجميع الملخصات.
   لا يعتمد على DOM ولا على chrome. */
(function (g) {
  'use strict';
  // نفس تعريف «مقدَّم» المستعمل في قائمة النماذج (مصدر واحد)
  const PHRASES = ['تمت الموافقه الكترونيا', 'تقديم نهائي من الممول'];
  function normStatus(t) {
    return String(t || '').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
  }
  function statusSubmitted(status) {
    const n = normStatus(status).replace(/اليكترونيا/g, 'الكترونيا');
    return PHRASES.some((p) => n.indexOf(p) !== -1);
  }
  const isSubmitted = (r) => statusSubmitted(r.status);
  // الشهر من periodId بصيغة MMYY، وإلا من تاريخ البداية
  function ymOf(r) {
    const p = /^(0[1-9]|1[0-2])(\d\d)$/.exec(String(r.periodId || ''));
    if (p) return { y: '20' + p[2], m: p[1] };
    if (r.start) return { y: r.start.slice(0, 4), m: r.start.slice(5, 7) };
    return null;
  }
  const byId = (a, b) => (a.id.length - b.id.length) || String(a.id).localeCompare(String(b.id));

  /* opts: { drafts, all, year }
     الافتراضي: آخر إقرار مقدَّم لكل شهر. drafts: المسودة تُؤخذ للشهر الذي لا إقرار مقدَّم له.
     all: الأصلي والمعدل والمسودة معًا.
     يرجع [{ r, month, ym, type, eff }] — eff = هو الإصدار المعتمد للشهر (تُحسب منه الإجماليات). */
  function select(rows, opts) {
    const o = opts || {};
    const groups = new Map();
    (rows || []).forEach((r) => {
      if (r.typeId !== 'VTF1') return;
      const d = ymOf(r);
      if (!d || (o.year && d.y !== String(o.year))) return;
      const k = d.y + '-' + d.m;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(r);
    });
    const out = [];
    Array.from(groups.keys()).sort().forEach((k) => {
      const list = groups.get(k).slice().sort(byId);
      const sub = list.filter(isSubmitted), dr = list.filter((r) => !isSubmitted(r));
      const eff = sub.length ? sub[sub.length - 1] : ((o.drafts || o.all) && dr.length ? dr[dr.length - 1] : null);
      const month = k.slice(5) + '-' + k.slice(0, 4);
      const label = (r) => {
        const i = sub.indexOf(r);
        if (i >= 0) return i === 0 ? 'أصلي' : 'معدل ' + i;
        return r.statusId === 'DRAFT' || !r.status ? 'مسودة' : String(r.status).trim();
      };
      (o.all ? sub.concat(dr) : (eff ? [eff] : [])).forEach((r) => out.push({ r: r, month: month, ym: k, type: label(r), eff: r === eff }));
    });
    return out;
  }

  // ---- من خلايا قالب الملخص إلى أرقام مُسمّاة ----
  const SALES_LBL = ['14%', '5%', 'صفر', 'إعفاءات', 'أعمال مقاولي الباطن المسددة'];
  const INP_LBL = ['سلع', 'خدمات', 'معدات وآلات', 'إعفاء'];
  const TT_LBL = ['سلع وخدمات خاضعة لضريبة الجدول', 'صفر', 'إعفاءات'];
  const INP_T_LBL = ['سلع', 'خدمات', 'معدات وآلات', 'أجزاء الآلات والمعدات', 'إعفاء'];
  const VAT_T_LBL = ['14%', '5%', 'صفر', 'إعفاء'];

  function extract(summary) {
    const c = summary.cells || {};
    const n = (ref) => { const x = c[ref]; return x && typeof x.value === 'number' ? x.value : (x && +x.value) || 0; };
    const grid = (labels, first, keys) => labels.map((label, i) => {
      const o = { label: label };
      keys.forEach((k, j) => { o[k] = n('BCDEFGH'[j] + (first + i)); });
      return o;
    });
    const bal = (row) => ({ vat: n('A' + row), inputs: n('B' + row), due: n('C' + row), prev: n('D' + row), net: n('E' + row) });
    const inKeys = ['local', 'imported', 'add', 'ded', 'total', 'tax'];
    if (summary.kind === 'table') {
      return {
        kind: 'table',
        table: grid(TT_LBL, 7, ['qty', 'goods', 'services', 'add', 'ded', 'total', 'tax']),
        inputs: grid(INP_T_LBL, 15, inKeys),
        sales: grid(VAT_T_LBL, 24, ['base', 'add', 'ded', 'total', 'tax']),
        balance: bal(33),
        tableDue: n('B11')
      };
    }
    return {
      kind: 'vat',
      table: [],
      inputs: grid(INP_LBL, 16, inKeys),
      sales: grid(SALES_LBL, 7, ['goods', 'services', 'add', 'ded', 'total', 'tax']),
      balance: bal(24),
      tableDue: 0
    };
  }

  const r2 = (x) => Math.round(x * 100) / 100;
  function sumRows(list) {
    const map = new Map();
    list.forEach((rows) => rows.forEach((row) => {
      let t = map.get(row.label);
      if (!t) { t = { label: row.label }; map.set(row.label, t); }
      Object.keys(row).forEach((k) => { if (k !== 'label') t[k] = r2((t[k] || 0) + (row[k] || 0)); });
    }));
    return Array.from(map.values());
  }
  function totalRow(rows) {
    const t = { label: 'الإجمالي' };
    rows.forEach((row) => Object.keys(row).forEach((k) => { if (k !== 'label') t[k] = r2((t[k] || 0) + (row[k] || 0)); }));
    return t;
  }

  /* list: [{ ym, data }] إقرار واحد لكل شهر (data من extract).
     الأقسام مفصولة حسب نوع الملف (سلع عامة / جدول). الرصيد السابق من أول شهر والرصيد النهائي من آخر شهر. */
  function aggregate(list) {
    const items = list.slice().sort((a, b) => a.ym.localeCompare(b.ym));
    const kinds = ['vat', 'table'].map((kind) => {
      const of = items.filter((i) => i.data.kind === kind).map((i) => i.data);
      if (!of.length) return null;
      return { kind: kind, months: of.length, sales: sumRows(of.map((d) => d.sales)), inputs: sumRows(of.map((d) => d.inputs)), table: sumRows(of.map((d) => d.table)) };
    }).filter(Boolean);
    const sum = (f) => r2(items.reduce((a, i) => a + (f(i.data) || 0), 0));
    const balance = items.length ? {
      vat: sum((d) => d.balance.vat),
      inputs: sum((d) => d.balance.inputs),
      due: sum((d) => d.balance.due),
      prev: items[0].data.balance.prev,
      net: items[items.length - 1].data.balance.net,
      tableDue: sum((d) => d.tableDue),
      hasTable: items.some((i) => i.data.kind === 'table')
    } : null;
    return { kinds: kinds, balance: balance, months: items.map((i) => i.ym) };
  }

  g.VATSum = { isSubmitted: isSubmitted, statusSubmitted: statusSubmitted, normStatus: normStatus, ymOf: ymOf, select: select, extract: extract, aggregate: aggregate, totalRow: totalRow };
})(typeof globalThis !== 'undefined' ? globalThis : self);
