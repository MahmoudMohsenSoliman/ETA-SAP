// منطق نقي (بلا شبكة) لتجهيز إقرار ض.ق.م VTF3 كمسودة. يُحمَّل في عالم الصفحة قبل injector.js
// ويُختبَر في Node. لا يُرسل شيئًا بنفسه.
(function (g) {
  'use strict';
  const INIT_FIELDS = ["A_001_BAS_REG", "A_004_BAS_NAM", "A_006_BAS_ADR", "A_008_BAS_OFF", "A_010_BAS_PER", "A_012_BAS_END", "A_014_BAS_PHO", "A_016_BAS_EM", "A_028_SAL_ADJ", "A_030_SAL_VAT", "A_045_INP_ADJ", "A_046_INP_PTA", "A_074_TTADV_TOT_CTX", "A_076_TTADV_ADJ", "A_078_TTADV_DST_OBL", "A_088_VAT_TOT_TAX", "A_090_VAT_ADJ", "A_092_VAT_TAX2", "A_102_VIN_TOT_TAX", "A_104_VIN_ADJ", "A_106_VIN_SIN_PTA", "A_124_DOC_PFR", "A_126_DOC_PTO", "A_140_DOC_PUR_NUM", "A_142_DOC_PER_NUM", "A_144_REV_INC", "A_146_REV_PUR", "A_148_SIG_REP", "A_150_SIG_NAM", "A_152_SIG_TYPE", "A_154_SIG_NID", "A_156_SIG_PID", "A_158_SIG_AUT", "A_160_SIG_DAT", "A_162_SIG", "A_164_PAY_VAL", "A_166_PAY_ADD", "A_168_PAY_DAT", "A_170_PAY_PRT", "A_172_PAY_BRT", "A_174_PAY_CAS", "A_176_PAY_CHQ", "A_178_PAY_VIS", "A_180_PAY_TEL", "A_182_SIG_DAT2", "A_200_ECONOMIC_CLASS", "A_205_SUB_ISIC", "A_210_RESP_FLAG", "A_215_TP_TYPE", "A_220_EMAIL", "A_241_ICR_FLAG", "A_243_ENH_FLAG", "A_244_CURR_QUEST", "A_245_EXCHANGE_RATE", "A_246_FOREIGN_CURR", "A_247_TAX_FOR_CURR1", "A_248_TAX_FOR_EGP1", "A_249_TAX_LOC_CURR1", "A_250_TAX_FOR_CURR2", "A_251_TAX_FOR_EGP2", "A_252_TAX_LOC_CURR2", "A_253_TAX_FOR_CURR3", "A_254_TAX_FOR_EGP3", "A_255_TAX_LOC_CURR3", "A_256_PER_KEY_NEW", "A_257_TAXP_TYPE_NEW", "A_258_TAXP_AME2", "A_264_SIMP_BP", "A_265_SIMP_FBTYP", "A_266_SIMP_FLAG_YR", "A_267_SIMP_STRIKES", "A_268_SIMP_PERIOD_KEY", "A_269_FISCAL_START", "A_270_FISCAL_END", "A_271_STRIKE_AMOUNT", "A_272_FLAG_AMOUNT_2"];

  // أكواد (A_215 ، A_258) لكل نوع إقرار. الصفري Z-Z؛ البقية من تجارب المستخدم.
  const RETURN_TYPES = {
    ZERO: { label: 'صفري', a215: 'Z', a258: 'Z' },
    VAT_GENERAL: { label: 'قيمة مضافة', a215: 'A', a258: 'A' },
    VAT_TABLE: { label: 'جدول وقيمة مضافة', a215: 'T', a258: 'T' },
    AGREEMENTS: { label: 'اتفاقيات', a215: 'G', a258: 'G' },
    TABLE_AGREEMENTS: { label: 'جدول واتفاقيات', a215: 'T', a258: 'H' }
  };
  const ROLES = { '1': 'مالك', '2': 'مدير', '3': 'وكيل' };

  function envelope(o) { return JSON.stringify({ d: o }); }

  // طلب التهيئة RuleID 21 (كما تفعل الشاشة عند "موافق")
  function initRequest(p) {
    const fd = [
      { FormNo: '1', FormId: 'VTF3', FieldIndex: '1', TableForm: '', Data: INIT_FIELDS.map(function (n) { return { FieldName: n, FieldValue: '' }; }) },
      { FormNo: '1', FormId: 'ZVTF1_PURCHASES', FieldIndex: '1', TableForm: 'X', Data: [] }
    ];
    return envelope({ FormBundleID: '', FormData: JSON.stringify(fd), AccountID: p.accountId, RevenueType: p.revenueType, FormBundleTypeID: p.typeId, FormProcess: 'TAX_RETURN', RuleID: '21', PeriodID: p.periodId });
  }

  // ترتيب الصفحة في طلب التحقق: المشتريات ثم VTF3 ثم المبيعات
  function pageOrder(blocks) {
    const rank = function (b) { return b.FormId === 'ZVTF1_PURCHASES' ? 0 : (b.FormId === 'ZVTF1_SALES' ? 2 : 1); };
    return blocks.map(function (b, i) { return { b: b, i: i }; }).sort(function (x, y) { return rank(x.b) - rank(y.b) || x.i - y.i; }).map(function (x) { return x.b; });
  }
  function verifyRequest(p, blocks) {
    return envelope({ FormBundleID: p.bundleId || '', FormData: JSON.stringify(pageOrder(blocks)), AccountID: p.accountId, RevenueType: p.revenueType, FormBundleTypeID: p.typeId, FormProcess: 'TAX_RETURN', RuleID: '01', PeriodID: p.periodId });
  }

  // مسودة فقط: StatusID = DRAFT. (لا يوجد هنا أي بناء لطلب تسليم، عمدًا)
  function draftRequest(p, formDataStr) {
    return envelope({ FormBundleID: '', FormData: formDataStr, AccountID: p.accountId, FormBundleTypeID: p.typeId, PeriodID: p.periodId, StatusID: 'DRAFT' });
  }

  // رد الخادم (حروف كبيرة) ← كتل بصيغة الطلب
  function parseServerForm(str) {
    const arr = JSON.parse(str);
    return arr.map(function (b) {
      const data = b.DATA || b.Data || [];
      const no = parseInt(b.FORMNO != null ? b.FORMNO : b.FormNo, 10);
      return {
        FormNo: String(isNaN(no) ? 1 : no),
        FormId: b.FORMID || b.FormId,
        FieldIndex: String(b.FIELDINDEX != null ? b.FIELDINDEX : b.FieldIndex).trim(),
        TableForm: b.TABLEFORM != null ? b.TABLEFORM : (b.TableForm || ''),
        Data: data.map(function (x) {
          return { FieldName: x.FIELDNAME != null ? x.FIELDNAME : x.FieldName, FieldValue: x.FIELDVALUE != null ? x.FIELDVALUE : x.FieldValue };
        })
      };
    });
  }

  function findBlock(blocks, formId, idx) {
    for (let i = 0; i < blocks.length; i++) if (blocks[i].FormId === formId && String(blocks[i].FieldIndex) === String(idx)) return blocks[i];
    return null;
  }
  function setField(block, name, value) {
    for (let i = 0; i < block.Data.length; i++) if (block.Data[i].FieldName === name) { block.Data[i].FieldValue = value; return; }
    block.Data.push({ FieldName: name, FieldValue: value });
  }
  function getField(block, name) {
    if (!block) return undefined;
    for (let i = 0; i < block.Data.length; i++) if (block.Data[i].FieldName === name) return block.Data[i].FieldValue;
    return undefined;
  }

  function signatureText(name) { return Array.from(String(name || '').trim()).slice(0, 20).join(''); }

  // يعيد مصفوفة أخطاء (فارغة = سليم)
  function validateSign(s) {
    const e = [];
    if (!ROLES[s.role]) e.push('اختر الصفة (مالك/مدير/وكيل).');
    if (!String(s.name || '').trim()) e.push('اكتب الاسم.');
    if (s.idType !== '1' && s.idType !== '2') e.push('اختر نوع الهوية.');
    if (s.idType === '1' && !/^\d{14}$/.test(String(s.nid || '').trim())) e.push('الرقم القومي يجب أن يكون 14 رقمًا.');
    if (s.idType === '2' && !String(s.passport || '').trim()) e.push('اكتب رقم جواز السفر.');
    if (s.role === '3' && !String(s.authNo || '').trim()) e.push('اكتب رقم التوكيل.');
    return e;
  }

  // يجهّز كتل التحقق من كتل التهيئة: يملأ نوع الإقرار والتوقيع ويحذف كتل ZVTF1 (كما يفعل التحقق في الشاشة)
  function prepareBlocks(initBlocks, kind, s) {
    const rt = RETURN_TYPES[kind];
    if (!rt) throw new Error('نوع إقرار غير معروف: ' + kind);
    const blocks = JSON.parse(JSON.stringify(initBlocks)).filter(function (b) { return !/^ZVTF1_/.test(b.FormId); });
    const b1 = findBlock(blocks, 'VTF3', '1');
    if (!b1) throw new Error('كتلة VTF3 رقم 1 غير موجودة في رد التهيئة');
    // مطابقة طلب الصفحة: لا ترسل A_242_VAT_STAT (يعيدها الخادم بنفسه كـ 14.00). عناوين A_061 (صفر/إعفاءات/الإجمالي) تبقى كما هي: الخادم يحدّد بها الصف،
    // وأرقام المستندات A_134/A_136 بلا مسافات. وجود A_242 بصيغة '14' يمنع الخادم من حساب وعاء المبيعات.
    // مطابقة تامة لطلب التحقق الذي ترسله الصفحة (HAR 'بعد التحقق'): في صفوف جدول ضريبة الجدول (A_064 موجود) ترسل الصفحة
    //   الكمية A_064 = '0.00' (لا نص الأصفار)، والصف الأول A_061='00000000000000' و A_062='0.00'، وبقية الصفوف A_062='00000000000000'،
    //   وA_081='0.00' في الصفوف 1..5. وإرسال نص الأصفار في A_064 يجعل الخادم يكرّر المبالغ في كل الصفوف ويضاعف الإجمالي.
    //   كما لا ترسل الصفحة حقول A_233/A_238/A_239 (يحسبها الخادم).
    blocks.forEach(function (b) {
      if (b.FormId !== 'VTF3') return;
      b.Data = b.Data.filter(function (x) { return x.FieldName !== 'A_242_VAT_STAT' && x.FieldName !== 'A_233_TTADV_ADJ_DED' && x.FieldName !== 'A_238_TTADV_TOT' && x.FieldName !== 'A_239_VAT_TOT'; });
      const idx = String(b.FieldIndex).trim();
      if (String(b.FormNo).trim() !== '1') return;
      const hasQu = b.Data.some(function (x) { return x.FieldName === 'A_064_TTADV_QU'; });
      if (hasQu) {
        if (idx === '1') { setField(b, 'A_061_TTADV_RAT', '00000000000000'); setField(b, 'A_062_COMM_TYPE_S', '0.00'); }
        else setField(b, 'A_062_COMM_TYPE_S', '00000000000000');
        setField(b, 'A_064_TTADV_QU', '0.00');
        // كما ترسل الصفحة: كل مبالغ صفوف ضريبة الجدول أصفار والخادم يحسبها من المستندات (مهم عند تعديل مسودة محفوظة فيها قيم مكررة قديمة)
        ['A_066_TTADV_COM', 'A_068_TTADV_SER', 'A_070_TTADV_CTX', 'A_232_TTADV_ADJ_ADD'].forEach(function (f) { setField(b, f, '0.00'); });
        if (idx !== '1') setField(b, 'A_233_TTADV_ADJ_DED', '0.00');
      }
      if (/^[1-5]$/.test(idx)) setField(b, 'A_081_COMM_TYPE_S2', '0.00');
    });
    setField(b1, 'A_215_TP_TYPE', rt.a215);
    setField(b1, 'A_258_TAXP_AME2', rt.a258);
    setField(b1, 'A_148_SIG_REP', s.role);
    setField(b1, 'A_150_SIG_NAM', String(s.name).trim());
    setField(b1, 'A_152_SIG_TYPE', s.idType);
    if (s.idType === '1') { setField(b1, 'A_154_SIG_NID', String(s.nid).trim()); setField(b1, 'A_156_SIG_PID', ''); }
    else { setField(b1, 'A_156_SIG_PID', String(s.passport).trim()); }
    setField(b1, 'A_158_SIG_AUT', s.role === '3' ? String(s.authNo).trim() : '');
    setField(b1, 'A_160_SIG_DAT', '00000000'); // تُعبّأ من الخادم بعد التحقق (كما في الشاشة)
    setField(b1, 'A_162_SIG', signatureText(s.name));
    return blocks;
  }

  // يدمج تصحيحات رد التحقق في الكتل (الخادم يعيد الحقول المتغيّرة فقط)
  function mergeVerify(blocks, verifyFormStr) {
    const resp = parseServerForm(verifyFormStr);
    resp.forEach(function (rb) {
      // المطابقة بالنموذج + رقم الجزء (FormNo) + رقم الصف؛ تجاهل FormNo كان يصبّ ردّ كل جزء في صف الجزء الأول (تكرار صفوف ضريبة الجدول)
      let tb = null;
      for (let i = 0; i < blocks.length; i++) { const x = blocks[i]; if (x.FormId === rb.FormId && String(parseInt(x.FormNo, 10)) === String(parseInt(rb.FormNo, 10)) && String(x.FieldIndex).trim() === String(rb.FieldIndex).trim()) { tb = x; break; } }
      if (!tb) return;
      rb.Data.forEach(function (f) { setField(tb, f.FieldName, f.FieldValue); });
    });
    return blocks;
  }

  // النموذج النهائي للحفظ: كتل VTF3 + كتلتا ZVTF1 الفارغتان (كما في طلب الحفظ بالشاشة)
  function finalFormData(blocks) {
    const hasUp = blocks.some(function (b) { return /^ZVTF1_/.test(b.FormId) && b.Data.length; });
    const out = JSON.parse(JSON.stringify(blocks)).filter(function (b) { return hasUp ? true : !/^ZVTF1_/.test(b.FormId); });
    if (!hasUp) {
      out.push({ FormNo: '1', FormId: 'ZVTF1_PURCHASES', FieldIndex: '1', TableForm: 'X', Data: [] });
      out.push({ FormNo: '1', FormId: 'ZVTF1_SALES', FieldIndex: '1', TableForm: 'X', Data: [] });
    }
    return JSON.stringify(out);
  }

  // ===== رفع ملفات CSV (نفس منطق csvJSON في الصفحة) =====
  // السطر 1 يُتجاهل (عناوين عربية)، السطر 2 أسماء الحقول، البيانات من السطر 3. الفاصل فاصلة، "" داخل الاقتباس = ".
  function splitCsvLine(line) {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  }
  function parseCsv(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    // أسطر داخل اقتباس تُدمج
    const raw = text.split(/\r\n|\n/g), lines = []; let buf = null;
    raw.forEach(function (l) {
      if (buf !== null) buf += '\n' + l; else buf = l;
      if ((buf.match(/"/g) || []).length % 2 === 0) { lines.push(buf); buf = null; }
    });
    if (buf !== null) lines.push(buf);
    lines.shift();
    if (!lines.length) return { headers: [], rows: [] };
    const headers = splitCsvLine(lines[0]).map(function (h) { return h.replace(/\W/g, '_'); });
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = splitCsvLine(lines[i]), o = {};
      headers.forEach(function (h, j) { const v = cells[j]; o[h] = (v === undefined || v === 'undefined') ? '' : v; });
      rows.push(o);
    }
    while (rows.length && Object.keys(rows[rows.length - 1]).every(function (k) { return rows[rows.length - 1][k] === ''; })) rows.pop();
    rows.forEach(function (o) {
      const d = o.DOC_TIN_NUM;
      if (d && d.lastIndexOf('.') > -1) o.DOC_TIN_NUM = d.slice(6, 10) + d.slice(3, 5) + d.slice(0, 2);
    });
    return { headers: headers, rows: rows };
  }
  // ===== أكواد بالعربية ← أكواد المنظومة (كما في قوالب المبيعات/المشتريات الفارغة) =====
  function normAr(t) {
    return String(t == null ? '' : t).replace(/[\u064B-\u065F\u0670\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[\s\u00A0]+/g, ' ').trim().toLowerCase();
  }
  function labelTables() {
    if (typeof CODE_LABELS !== 'undefined') return CODE_LABELS;
    if (typeof module !== 'undefined' && module.exports) { try { return require('./labels.js').CODE_LABELS; } catch (e) { /* لا شيء */ } }
    return {};
  }
  const CODED_COLS = { S: ['DOC_TYP_S', 'TAX_TYP', 'TYP_SCH', 'STAT_TYPE_S', 'COMM_TYPE_S'], P: ['DOC_TYP_P', 'TAX_TYP', 'TYP_SCH', 'STAT_TYPE_P', 'COMM_TYPE_P'] };
  // يحوّل النص العربي إلى الكود (ويقبل الكود الرقمي كما هو). يعيد قائمة أخطاء (صف/عمود/قيمة).
  function normalizeCodes(kind, parsed) {
    const L = labelTables(), errs = [], rev = {};
    (CODED_COLS[kind] || []).forEach(function (col) {
      rev[col] = {}; const m = L[col] || {};
      Object.keys(m).forEach(function (code) { const k = normAr(m[code]).replace(/[\s()]/g, ''); if (!(k in rev[col])) rev[col][k] = code; });
    });
    parsed.rows.forEach(function (r, i) {
      Object.keys(rev).forEach(function (col) {
        if (!(col in r)) return;
        const v = String(r[col] == null ? '' : r[col]).trim(); if (!v) return;
        if (/^\d+(\.\d+)?$/.test(v)) return;                 // كود رقمي
        const pre = v.match(/^(\d+(?:\.\d+)?)\s*[-:\u2013]/); // "1 - فاتورة"
        if (pre) { r[col] = pre[1]; return; }
        const hit = rev[col][normAr(v).replace(/[\s()]/g, '')];
        if (hit !== undefined) r[col] = hit;
        else if (errs.length < 20) errs.push('صف ' + (i + 1) + ' عمود ' + col + ': قيمة غير معروفة "' + v + '"');
      });
    });
    return errs;
  }
  const UP_REQUIRED = ['INVNUM', 'DOC_TIN_NUM', 'NET_AMM', 'TAX_VAL', 'TOTAL'];
  function checkUpload(kind, parsed) {
    const e = [];
    if (!parsed.rows.length) e.push('الملف لا يحتوي صفوفًا (تذكّر: السطر 1 عناوين، السطر 2 أسماء الحقول، البيانات من السطر 3).');
    UP_REQUIRED.concat([kind === 'S' ? 'DOC_TYP_S' : 'DOC_TYP_P']).forEach(function (h) { if (parsed.headers.indexOf(h) < 0) e.push('عمود ناقص في السطر 2: ' + h); });
    return e;
  }
  function nz(v) { return !!v && parseFloat(String(v).replace(/[-,\s]/g, '')) !== 0; }
  function num(v) { const t = String(v == null ? '' : v).trim(); if (!t) return 0; const neg = /-$/.test(t) || /^-/.test(t); const n = parseFloat(t.replace(/[-,\s]/g, '')); return isNaN(n) ? 0 : (neg ? -n : n); }
  function uploadSummary(rows) {
    const inv = {}; let net = 0, tax = 0, tot = 0;
    rows.forEach(function (r) { inv[(r.INVNUM || '') + '|' + (r.DOC_TIN_NUM || '')] = 1; net += num(r.NET_AMM); tax += num(r.TAX_VAL); tot += num(r.TOTAL); });
    return { rows: rows.length, invoices: Object.keys(inv).length, net: net, tax: tax, total: tot };
  }
  // صف ← كتلة (تخمين مبني على شكل كتل VTF3: كتلة لكل صف، FieldIndex = رقم الصف، TableForm='X')
  function uploadBlocks(formId, rows) {
    return rows.map(function (r, i) {
      return { FormNo: '1', FormId: formId, FieldIndex: String(i + 1), TableForm: 'X', Data: Object.keys(r).map(function (k) { return { FieldName: k, FieldValue: r[k] }; }) };
    });
  }


  // ===== رسائل المنظومة، وقراءة مسودة موجودة، وتحديث/إرسال (PUT) =====
  // MessageData نص JSON: [{MESSAGETEXT, FIELDNAME, MESSAGETYPE, FORMID, FORMNO, LINE_NO}]
  function parseMessages(str) {
    let arr; try { arr = JSON.parse(str); } catch (e) { return [{ text: String(str), field: '', type: 'E', formId: '', line: 0 }]; }
    if (!Array.isArray(arr)) arr = [arr];
    return arr.map(function (m) {
      const ln = parseInt(String(m.LINE_NO != null ? m.LINE_NO : '').trim(), 10);
      return { text: String(m.MESSAGETEXT || '').trim(), field: String(m.FIELDNAME || '').trim(), type: String(m.MESSAGETYPE || '').trim(), formId: String(m.FORMID || '').trim(), line: isNaN(ln) ? 0 : ln };
    });
  }
  // صفوف جدول (ZVTF1_*) من كتل بصيغة الطلب، مرتبة برقم الصف
  function rowsFromBlocks(blocks, formId) {
    return blocks.filter(function (b) { return b.FormId === formId && b.Data && b.Data.length; })
      .sort(function (a, b) { return parseInt(a.FieldIndex, 10) - parseInt(b.FieldIndex, 10); })
      .map(function (b) { const o = {}; b.Data.forEach(function (x) { o[x.FieldName] = x.FieldValue == null ? '' : String(x.FieldValue); }); return o; });
  }
  function kindFromBlocks(blocks) {
    const b1 = findBlock(blocks, 'VTF3', '1'); if (!b1) return '';
    const k = getField(b1, 'A_215_TP_TYPE') + '-' + getField(b1, 'A_258_TAXP_AME2');
    const m = { 'Z-Z': 'ZERO', 'A-A': 'VAT_GENERAL', 'T-T': 'VAT_TABLE', 'G-G': 'AGREEMENTS', 'T-H': 'TABLE_AGREEMENTS' };
    return m[k] || '';
  }
  function signFromBlocks(blocks) {
    const b1 = findBlock(blocks, 'VTF3', '1'); const f = function (n) { return String(getField(b1, n) || '').trim(); };
    return { role: f('A_148_SIG_REP'), name: f('A_150_SIG_NAM'), idType: f('A_152_SIG_TYPE'), nid: f('A_154_SIG_NID'), passport: f('A_156_SIG_PID'), authNo: f('A_158_SIG_AUT'), date: f('A_160_SIG_DAT') };
  }
  // طلب تعديل إقرار موجود (PUT). الحالة تُمرَّر صراحةً من الواجهة بعد تأكيد المستخدم.
  function updateRequest(p, formDataStr, statusId) {
    return envelope({ FormBundleID: p.bundleId, FormData: formDataStr, AccountID: p.accountId, FormBundleTypeID: p.typeId, StatusID: statusId, PeriodID: p.periodId });
  }

  // ملخص للمعاينة
  function summary(blocks) {
    const b1 = findBlock(blocks, 'VTF3', '1');
    const f = function (n) { return getField(b1, n); };
    const d = function (v) { return v && /^\d{8}$/.test(v) && v !== '00000000' ? v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6) : (v || ''); };
    return {
      periodFrom: d(f('A_010_BAS_PER')), periodTo: d(f('A_012_BAS_END')),
      taxpayerType: f('A_220_EMAIL') === 'T' ? 'جدول' : (f('A_220_EMAIL') === 'A' ? 'سلع عامة' : String(f('A_220_EMAIL') || '')),
      a215: f('A_215_TP_TYPE'), a258: f('A_258_TAXP_AME2'),
      role: ROLES[f('A_148_SIG_REP')] || f('A_148_SIG_REP'), signer: f('A_150_SIG_NAM'), signature: f('A_162_SIG'),
      idType: f('A_152_SIG_TYPE') === '1' ? 'بطاقة قومية' : 'جواز سفر',
      sigDate: d(f('A_160_SIG_DAT')),
      carriedCredit: nz(f('A_050_TSUM1_PRE_CR_BAL')) ? f('A_050_TSUM1_PRE_CR_BAL') : (f('A_116_TSUM2_SUM_CDB') || f('A_050_TSUM1_PRE_CR_BAL')),
      due: nz(f('A_049_TSUM1_DUE')) ? f('A_049_TSUM1_DUE') : (f('A_114_TSUM2_SUM_DUE') || f('A_049_TSUM1_DUE')),
      creditForward: nz(f('A_051_TSUM1_CDB')) ? f('A_051_TSUM1_CDB') : (f('A_118_TSUM2_SUM_CD') || f('A_051_TSUM1_CDB')),
      nonZero: nonZeroMoney(blocks)
    };
  }
  // أي قيمة مالية غير صفرية في الإقرار (للتأكد أنه صفري فعلًا)
  function nonZeroMoney(blocks) {
    const out = [];
    blocks.forEach(function (b) {
      if (b.FormId !== 'VTF3') return;
      b.Data.forEach(function (x) {
        if (/^A_(0[2-9]\d|1[01]\d|2[2-4]\d|05[01])_/.test(x.FieldName) && /^-?\d+\.\d+-?$/.test(String(x.FieldValue).trim()) && Number(String(x.FieldValue).replace(/-$/, '')) !== 0) {
          if (x.FieldName !== 'A_080_VAT_TRAT' && x.FieldName !== 'A_245_EXCHANGE_RATE') out.push(b.FieldIndex + ':' + x.FieldName + '=' + String(x.FieldValue).trim());
        }
      });
    });
    return out;
  }

  // يفكّ رد $batch لطلب واحد: {status, json, text}
  function parseBatchResponse(text) {
    const m = /HTTP\/1\.1\s+(\d{3})/.exec(text);
    const status = m ? Number(m[1]) : 0;
    let json = null;
    const j = /\r?\n\r?\n(\{[\s\S]*\})\s*(?:\r?\n--|$)/.exec(text.slice(m ? m.index : 0));
    if (j) { try { json = JSON.parse(j[1]); } catch (e) { json = null; } }
    return { status: status, json: json, text: text };
  }
  function errorText(r) {
    try { const e = r.json && r.json.error; if (e) return (e.message && (e.message.value || e.message)) || e.code || ''; } catch (x) {}
    return 'HTTP ' + r.status;
  }

  const api = { INIT_FIELDS: INIT_FIELDS, RETURN_TYPES: RETURN_TYPES, ROLES: ROLES, initRequest: initRequest, verifyRequest: verifyRequest, draftRequest: draftRequest,
    parseServerForm: parseServerForm, prepareBlocks: prepareBlocks, mergeVerify: mergeVerify, finalFormData: finalFormData, summary: summary,
    validateSign: validateSign, signatureText: signatureText, parseBatchResponse: parseBatchResponse, errorText: errorText, findBlock: findBlock, getField: getField, parseCsv: parseCsv, parseMessages: parseMessages, rowsFromBlocks: rowsFromBlocks, kindFromBlocks: kindFromBlocks, signFromBlocks: signFromBlocks, updateRequest: updateRequest, checkUpload: checkUpload, normalizeCodes: normalizeCodes, normAr: normAr, uploadSummary: uploadSummary, uploadBlocks: uploadBlocks };
  g.VTFSubmit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
