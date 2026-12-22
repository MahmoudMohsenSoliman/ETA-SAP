// فك ردود OData $batch (multipart/mixed) واستخراج بيانات GetFormData (FormData) منها
(function (g) {
  function getBoundary(ct) {
    const m = /boundary=("?)([^";\s]+)\1/i.exec(ct || '');
    return m ? m[2] : null;
  }

  function splitHB(t) {
    const m = /\r?\n\r?\n/.exec(t);
    if (!m) return { head: t, rest: '' };
    return { head: t.slice(0, m.index), rest: t.slice(m.index + m[0].length) };
  }

  function parseHeaders(text) {
    const h = {};
    (text || '').split(/\r?\n/).forEach(function (line) {
      const i = line.indexOf(':');
      if (i > 0) h[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    });
    return h;
  }

  // يرجع قائمة أجزاء الرد: {headers, body}
  function parseMultipart(body, ct) {
    const b = getBoundary(ct);
    if (!b || !body) return null;
    const out = [];
    const segs = body.split('--' + b);
    for (let seg of segs) {
      seg = seg.replace(/^\r?\n/, '');
      const t = seg.trim();
      if (!t || t.startsWith('--')) continue;
      const hb = splitHB(seg);
      const ph = parseHeaders(hb.head);
      const pct = ph['content-type'] || '';
      if (/multipart\/mixed/i.test(pct)) {
        const sub = parseMultipart(hb.rest, pct);
        if (sub) out.push.apply(out, sub);
        continue;
      }
      const ib = splitHB(hb.rest);
      const lines = ib.head.split(/\r?\n/);
      lines.shift(); // سطر حالة HTTP، غير مستخدم هنا
      out.push({ body: ib.rest.replace(/\r?\n$/, '') });
    }
    return out;
  }

  // يفك سجل شبكة واحد إلى قائمة كائنات JSON (جزء لكل استعلام داخل الـ batch)
  function parseRecordJsonParts(rec) {
    const parts = [];
    if (/multipart\/mixed/i.test(rec.resCT || '')) {
      (parseMultipart(rec.resBody, rec.resCT) || []).forEach(function (m) {
        try { parts.push(JSON.parse(m.body)); } catch (e) { /* ليس JSON */ }
      });
    } else {
      try { parts.push(JSON.parse(rec.resBody)); } catch (e) { /* تجاهل */ }
    }
    return parts;
  }

  function trimVal(v) { return (typeof v === 'string') ? v.trim() : v; }

  // يبحث عن أي حقل "FormData" (نص JSON مُضمَّن) في أي عمق من الكائن
  function findFormDataStrings(node, depth, acc) {
    if (depth > 6 || node == null || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      node.forEach(function (x) { findFormDataStrings(x, depth + 1, acc); });
      return acc;
    }
    Object.keys(node).forEach(function (k) {
      if (k === 'FormData' && typeof node[k] === 'string') { acc.push(node[k]); return; }
      findFormDataStrings(node[k], depth + 1, acc);
    });
    return acc;
  }

  // يحوّل نص FormData (مصفوفة صفوف فيها FORMID + DATA[{FIELDNAME,FIELDVALUE}]) إلى Map(FORMID -> صفوف)
  function extractFormRows(json) {
    const out = new Map();
    if (json == null) return out;
    findFormDataStrings(json, 0, []).forEach(function (s) {
      let arr;
      try { arr = JSON.parse(s); } catch (e) { return; }
      if (!Array.isArray(arr)) return;
      arr.forEach(function (item) {
        if (!item || !Array.isArray(item.DATA)) return;
        const formId = item.FORMID ? String(item.FORMID).trim() : 'FORM';
        const row = {};
        item.DATA.forEach(function (f) { row[f.FIELDNAME] = trimVal(f.FIELDVALUE); });
        if (!out.has(formId)) out.set(formId, []);
        out.get(formId).push(row);
      });
    });
    return out;
  }

  // صف مستند فارغ (قيم افتراضية فقط: أصفار/مسافات) يعيده الخادم في رد التهيئة، لا معنى له في الجداول
  function isNum0(v) { const t = String(v == null ? '' : v).trim(); return t === '' || /^[-+]?0*\.?0*-?$/.test(t); }
  function isEmptyDocRow(row) {
    const txt = ['DOC_TYP_S', 'DOC_TYP_P', 'INVNUM', 'CUST_NAME', 'PROD_NAME', 'PROD_CODE', 'DOC_TIN_NUM'];
    if (txt.some(function (k) { const v = String(row[k] == null ? '' : row[k]).trim(); return v !== '' && !/^0+$/.test(v); })) return false;
    return ['NET_AMM', 'TAX_VAL', 'TOTAL', 'TAMMOUNT', 'UNITP', 'QOP'].every(function (k) { return isNum0(row[k]); });
  }

  // يجمع كل السجلات الملتقطة: Map(FORMID -> صفوف مسطحة بدون تكرار)
  function collect(records) {
    const sets = new Map();
    const seen = new Map();
    records.forEach(function (rec) {
      parseRecordJsonParts(rec).forEach(function (json) {
        extractFormRows(json).forEach(function (rows, name) {
          if (!sets.has(name)) { sets.set(name, []); seen.set(name, new Set()); }
          rows.forEach(function (row) {
            if (/^ZVTF1_/.test(name) && isEmptyDocRow(row)) return;
            const sig = JSON.stringify(row);
            if (seen.get(name).has(sig)) return;
            seen.get(name).add(sig);
            sets.get(name).push(row);
          });
        });
      });
    });
    return sets;
  }

  g.VTF = { collect: collect };
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : window));
