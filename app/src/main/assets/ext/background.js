// خدمة الخلفية: تخزّن كل ما يُلتقط وتجمّعه عبر كل الشهور/الزيارات، ولا تُنزّل أي ملف
// تلقائياً. التصدير يدوي فقط (من أزرار النافذة) ويشمل كل ما جُمِّع حتى الآن:
// - المبيعات/المشتريات: كل الأشهر في صفوف ملف واحد.
// - ملخص الضريبة: ورقة لكل فترة (شهر) في ملف واحد.
// قوالب الإكسل تُقرأ من ملفات الإضافة مرة واحدة فقط ثم تُحفظ محلياً.
importScripts('lib/jszip.min.js', 'parse.js', 'fillTemplate.js', 'labels.js', 'vatsum.js');

const KEY = 'vtf1_batches';
const SIG_KEY = 'vtf1_sig';
const SESSION_KEY = 'vtf1_session';
const URL_KEY = 'vtf1_url';
const ACTIVE_KEY = 'vtf1_active_forms';
const OPTS_KEY = 'vtf1_opts';
const TPL_PREFIX = 'vtf1_tpl_v3_'; // يتغيّر الرقم عند تحديث القوالب حتى لا يبقى قالب قديم مخزَّناً
const MAX_RECORDS = 2000;

const FORM_TEMPLATES = {
  ZVTF1_SALES: { file: 'templates/sales_template.xlsx', prefix: 'sales' },
  ZVTF1_PURCHASES: { file: 'templates/purchases_template.xlsx', prefix: 'purchases' }
};

// ملخص الضريبة (نموذج VTF3): قالب ثابت الحجم تُملأ خلاياه بعناوينها
const TAX_FORM = 'VTF3';
const TAX_TEMPLATE = { file: 'templates/tax_summary_template.xlsx', prefix: 'tax_summary' };

let chain = Promise.resolve();

function abToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
function base64ToAb(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function hashRows(rows) {
  const s = JSON.stringify(rows);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + ':' + rows.length + ':' + s.length;
}

function stamp() {
  return new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
}

// كل قالب يُحمَّل من ملفات الإضافة مرة واحدة فقط على الإطلاق، ثم يُقرأ من
// chrome.storage.local في كل مرة بعدها (بلا أي طلب شبكة جديد).
async function clearAllData() {
  const all = await chrome.storage.local.get(null);
  const rm = Object.keys(all).filter((k) => k !== OPTS_KEY && k.indexOf(TPL_PREFIX) !== 0);
  if (rm.length) await chrome.storage.local.remove(rm);
  try { await chrome.action.setBadgeText({ text: '' }); } catch (e) { /* ignore */ }
}
async function getTemplateBase64(cacheName, file) {
  const tplKey = TPL_PREFIX + cacheName;
  const got = await chrome.storage.local.get(tplKey);
  if (got[tplKey]) return got[tplKey];
  const buf = await fetch(chrome.runtime.getURL(file)).then((r) => r.arrayBuffer());
  const b64 = abToBase64(buf);
  await chrome.storage.local.set({ [tplKey]: b64 });
  return b64;
}

async function downloadXlsx(b64, filename) {
  await chrome.downloads.download({
    url: 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + b64,
    filename: filename,
    saveAs: false
  });
}

async function getOpts() {
  const got = await chrome.storage.local.get(OPTS_KEY);
  return Object.assign({ codesAsText: false }, got[OPTS_KEY] || {});
}

async function exportForm(formName, rows) {
  const tpl = FORM_TEMPLATES[formName];
  const opts = await getOpts();
  const tplB64 = await getTemplateBase64(formName, tpl.file);
  const outB64 = await VTFTemplate.fillTemplate(base64ToAb(tplB64), rows, opts.codesAsText ? CODE_LABELS : null);
  await downloadXlsx(outB64, tpl.prefix + '_' + stamp() + '.xlsx');
  return true;
}

// ---------- ملخص الضريبة (VTF3) ----------
function parseSapNum(s) {
  if (s == null) return null;
  const t = String(s).trim();
  if (t === '') return null;
  const neg = t.endsWith('-'); // سالب بصيغة SAP: 8716420.01-
  const n = parseFloat(neg ? t.slice(0, -1) : t);
  if (isNaN(n)) return null;
  return neg ? -n : n;
}
function sapDateToDMY(s) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(String(s || '').trim());
  return m ? m[3] + '/' + m[2] + '/' + m[1] : '';
}

const SALES_CODES = ['A_020_SAL_GOODS', 'A_022_SAL_SERV', 'A_228_SAL_ADJ_ADD', 'A_229_SAL_ADJ_DED', 'A_024_SAL_TOTVAL', 'A_026_SAL_PTAX'];
const PURCH_CODES = ['A_034_INP_DOM', 'A_036_INP_IMP', 'A_230_INP_ADJ_ADD', 'A_231_INP_ADJ_DED', 'A_038_INP_TOTVAL', 'A_040_INP_PTAX'];
const SUMMARY_CODES = ['A_030_SAL_VAT', 'A_046_INP_PTA', 'A_049_TSUM1_DUE', 'A_050_TSUM1_PRE_CR_BAL', 'A_051_TSUM1_CDB']; // ترتيب أعمدة الصفحة: 050 الرصيد الدائن السابق ثم 051 دفع \\ خصم
const GRID_COLS = ['B', 'C', 'D', 'E', 'F', 'G'];
const SUMMARY_COLS = ['A', 'B', 'C', 'D', 'E'];

// كل سجل شبكة (استدعاء GetFormData) يحمل فترة كاملة. نُبقي فقط السجلات التي فيها
// صف الرأس (اسم الممول والفترة) — فلا تنتج أوراق فارغة — وإن التُقطت فترة مرتين
// تُعتمد آخر مرة. الترتيب زمني حسب بداية الفترة.
function collectVtf3Periods(records) {
  const byStart = new Map();
  records.forEach(function (rec) {
    const rows = VTF.collect([rec]).get(TAX_FORM);
    if (!rows || !rows.length) return;
    const head = rows.find((r) => 'A_004_BAS_NAM' in r && r.A_010_BAS_PER);
    if (!head) return;
    byStart.set(head.A_010_BAS_PER + '|' + (head.A_012_BAS_END || '') + '|' + (head.A_001_BAS_REG || head.A_004_BAS_NAM || ''), rows);
  });
  return Array.from(byStart.keys()).sort().map((k) => byStart.get(k));
}

function vtf3PeriodLabel(periodRows, idx) {
  const head = periodRows.find((r) => 'A_004_BAS_NAM' in r) || {};
  const dmy = sapDateToDMY(head.A_010_BAS_PER);
  if (dmy) { const p = dmy.split('/'); return p[1] + '-' + p[2]; }
  return 'فترة ' + (idx + 1);
}

function normAr(s) { return String(s || '').replace(/\s+/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي'); }
function salesRowIndex(label) {
  const t = normAr(label);
  if (t === '14') return 0;
  if (t === '5') return 1;
  if (t === 'صفر') return 2;
  if (t.indexOf('اعف') === 0) return 3;
  if (t.indexOf('مقاول') >= 0) return 4;
  return -1; // الاجمالي أو غيره: لا يُرحَّل، يُحسب مجموعاً
}
function purchRowIndex(label) {
  const t = normAr(label);
  if (t.indexOf('خدم') === 0) return 1;
  if (t.indexOf('معدات') === 0) return 2;
  if (t.indexOf('اعف') === 0) return 3;
  if (t.indexOf('اجمال') === 0) return 4;
  if (t.indexOf('سلع') === 0) return 0;
  return -1;
}

// rows: صفوف VTF3 لفترة واحدة. الصفوف تُرحَّل حسب عنوان البند (لا حسب الترتيب)،
// وما لا بيانات له يصبح أصفاراً، وإجمالي المبيعات = مجموع أعمدة البنود.
function buildTaxSummaryCellMap(rows) {
  const cells = {};
  const head = rows.find((r) => 'A_004_BAS_NAM' in r) || {};
  const from = sapDateToDMY(head.A_010_BAS_PER);
  const to = sapDateToDMY(head.A_012_BAS_END);
  cells.B2 = { value: head.A_004_BAS_NAM || '', text: true };
  cells.B3 = { value: from && to ? from + ' إلى ' + to : '', text: true };

  const sums = SALES_CODES.map(() => 0);
  const filled = {};
  rows.filter((r) => 'A_018_SAL_TAXRAT' in r).forEach((r) => {
    const i = salesRowIndex(r.A_018_SAL_TAXRAT);
    if (i >= 0) filled[i] = r;
  });
  for (let i = 0; i < 5; i++) {
    SALES_CODES.forEach((code, j) => {
      const v = filled[i] ? (parseSapNum(filled[i][code]) || 0) : 0;
      sums[j] += v;
      cells[GRID_COLS[j] + (7 + i)] = { value: v };
    });
  }
  SALES_CODES.forEach((code, j) => { cells[GRID_COLS[j] + '12'] = { value: Math.round(sums[j] * 100) / 100 }; });

  const pf = {};
  rows.filter((r) => 'A_032_INP_INPUTS' in r).forEach((r) => {
    const i = purchRowIndex(r.A_032_INP_INPUTS);
    if (i >= 0) pf[i] = r;
  });
  for (let i = 0; i < 5; i++) {
    PURCH_CODES.forEach((code, j) => {
      let v;
      if (pf[i]) v = parseSapNum(pf[i][code]) || 0;
      else if (i === 4) { v = 0; for (let k = 0; k < 4; k++) if (pf[k]) v += parseSapNum(pf[k][code]) || 0; v = Math.round(v * 100) / 100; }
      else v = 0;
      cells[GRID_COLS[j] + (16 + i)] = { value: v };
    });
  }
  SUMMARY_CODES.forEach((code, j) => {
    const r = rows.find((x) => code in x);
    cells[SUMMARY_COLS[j] + '24'] = { value: r ? parseSapNum(r[code]) : null };
  });
  return cells;
}

// ممول سلع جدول؟ (A_215_TP_TYPE = 'T') أو توجد قيم في أقسام ضريبة الجدول
function isTablePeriod(rows) {
  const head = rows.find((r) => 'A_004_BAS_NAM' in r) || {};
  if (String(head.A_215_TP_TYPE || '').trim() === 'T') return true;
  return rows.some((r) => ['A_068_TTADV_SER', 'A_070_TTADV_CTX', 'A_233_TTADV_ADJ_DED', 'A_238_TTADV_TOT']
    .some((c) => (parseSapNum(r[c]) || 0) !== 0));
}

function round2(n) { return Math.round(n * 100) / 100; }

// ملخص ممول سلع الجدول: ثلاثة جداول (ضريبة الجدول / المدخلات / القيمة المضافة)
function buildTableTaxCellMap(rows) {
  const cells = {};
  const head = rows.find((r) => 'A_004_BAS_NAM' in r) || {};
  const from = sapDateToDMY(head.A_010_BAS_PER);
  const to = sapDateToDMY(head.A_012_BAS_END);
  cells.B2 = { value: head.A_004_BAS_NAM || '', text: true };
  cells.B3 = { value: from && to ? from + ' إلى ' + to : '', text: true };
  const num = (r, c) => (r ? (parseSapNum(r[c]) || 0) : 0);

  // 1) ضريبة الجدول: الصف الأول بلا عنوان (سلع وخدمات خاضعة)، ثم صفر، ثم إعفاءات
  const TT = ['A_064_TTADV_QU', 'A_066_TTADV_COM', 'A_068_TTADV_SER', 'A_232_TTADV_ADJ_ADD', 'A_233_TTADV_ADJ_DED', 'A_238_TTADV_TOT', 'A_070_TTADV_CTX'];
  const ttRows = {};
  let blankNext = 0;
  rows.filter((r) => 'A_061_TTADV_RAT' in r).forEach((r) => {
    const t = normAr(r.A_061_TTADV_RAT);
    let i = -1;
    if (t === 'صفر') i = 1; else if (t.indexOf('اعف') === 0) i = 2;
    else if (t === '') { while (blankNext < 3 && ttRows[blankNext]) blankNext++; i = blankNext < 3 ? blankNext : -1; } // بلا عنوان: بالترتيب (الصفحة تفرّغ العناوين)
    if (i >= 0 && !ttRows[i]) ttRows[i] = r;
  });
  const ttSum = TT.map(() => 0);
  for (let i = 0; i < 3; i++) {
    TT.forEach((c, j) => {
      const v = num(ttRows[i], c);
      ttSum[j] += v;
      cells['BCDEFGH'[j] + (7 + i)] = { value: v };
    });
  }
  TT.forEach((c, j) => { cells['BCDEFGH'[j] + '10'] = { value: round2(ttSum[j]) }; });
  cells.B11 = { value: num(head, 'A_078_TTADV_DST_OBL') };

  // 2) المدخلات
  const VI = ['A_096_VIN_TVDOM', 'A_097_VIN_TVIMP', 'A_236_VIN_ADJ_ADD', 'A_237_VIN_ADJ_DED', 'A_240_VIN_TOT', 'A_098_VIN_TAX'];
  const viRows = {};
  rows.filter((r) => 'A_094_VIN_INPUT' in r).forEach((r) => {
    const t = normAr(r.A_094_VIN_INPUT);
    let i = -1;
    if (t.indexOf('سلع') === 0) i = 0;
    else if (t.indexOf('خدم') === 0) i = 1;
    else if (t.indexOf('معدات') === 0) i = 2;
    else if (t.indexOf('اجزاء') === 0) i = 3;
    else if (t.indexOf('اعف') === 0) i = 4;
    if (i >= 0 && !viRows[i]) viRows[i] = r;
  });
  const viSum = VI.map(() => 0);
  for (let i = 0; i < 5; i++) {
    VI.forEach((c, j) => {
      const v = num(viRows[i], c);
      viSum[j] += v;
      cells['BCDEFG'[j] + (15 + i)] = { value: v };
    });
  }
  VI.forEach((c, j) => { cells['BCDEFG'[j] + '20'] = { value: round2(viSum[j]) }; });

  // 3) القيمة المضافة: الصفوف الأربعة الأولى (14، 5، صفر، إعفاء) بالترتيب
  const VA = ['A_082_VAT_TBAS', 'A_234_VAT_ADJ_ADD', 'A_235_VAT_ADJ_DED', 'A_239_VAT_TOT', 'A_084_VAT_TAX'];
  const vaRows = rows.filter((r) => 'A_080_VAT_TRAT' in r);
  const vaSum = VA.map(() => 0);
  for (let i = 0; i < 4; i++) {
    VA.forEach((c, j) => {
      const v = num(vaRows[i], c);
      vaSum[j] += v;
      cells['BCDEF'[j] + (24 + i)] = { value: v };
    });
  }
  VA.forEach((c, j) => { cells['BCDEF'[j] + '28'] = { value: round2(vaSum[j]) }; });
  cells.B29 = { value: num(head, 'A_088_VAT_TOT_TAX') };

  // ملخص القيمة المضافة (TSUM1) وملخص ضريبة الجدول (TSUM2) — جدولان منفصلان.
  // ملاحظة: حقول TSUM2 مطابَقة بالاسم (SUM/PTA/DUE/CD/CDB) وكلها أصفار في العينة؛ تحتاج تأكيداً ببيانات ذات قيم.
  const first = (code) => { const r = rows.find((x) => code in x); return r ? (parseSapNum(r[code]) || 0) : 0; };
  // ملخص ضريبة القيمة المضافة (الصفحة تحمله في حقول TSUM2 لممول الجدول): المبيعات، المدخلات، المستحقة، الرصيد الدائن السابق، دفع/خصم
  const vatSum = [first('A_110_TSUM2_SUM'), first('A_112_TSUM2_SUM_PTA'), first('A_114_TSUM2_SUM_DUE'), first('A_116_TSUM2_SUM_CDB'), first('A_118_TSUM2_SUM_CD')];
  vatSum.forEach((v, j) => { cells['ABCDE'[j] + '33'] = { value: v }; });
  // ملخص ضريبة الجدول: ضريبة الجدول واجبة الأداء فقط
  cells.A36 = { value: 'ضريبة الجدول واجبة الأداء', text: true };
  ['B', 'C', 'D', 'E'].forEach((c) => { cells[c + '36'] = { value: '', text: true }; cells[c + '37'] = { value: '', text: true }; });
  cells.A37 = { value: num(head, 'A_078_TTADV_DST_OBL') };
  return cells;
}

async function exportTaxSummary(periods) {
  if (!periods.length) return false;
  const names = new Set(periods.map((p) => (p.find((r) => 'A_004_BAS_NAM' in r) || {}).A_004_BAS_NAM));
  const multi = names.size > 1; // أكثر من ممول: نُضيف اسم الممول لعنوان الورقة
  const sheets = periods.map(function (periodRows, i) {
    const table = isTablePeriod(periodRows);
    let name = vtf3PeriodLabel(periodRows, i);
    if (multi) name += ' ' + String((periodRows.find((r) => 'A_004_BAS_NAM' in r) || {}).A_004_BAS_NAM || '').slice(0, 18);
    return {
      name: name,
      kind: table ? 'table' : 'vat',
      cells: table ? buildTableTaxCellMap(periodRows) : buildTaxSummaryCellMap(periodRows)
    };
  });
  const outB64 = await buildTaxSummaryB64(sheets);
  await downloadXlsx(outB64, TAX_TEMPLATE.prefix + '_' + stamp() + '.xlsx');
  return true;
}

async function buildTaxSummaryB64(sheets) {
  const tplB64 = await getTemplateBase64(TAX_FORM, TAX_TEMPLATE.file);
  return VTFTemplate.buildMultiSheetWorkbook(base64ToAb(tplB64), sheets);
}

// ---------- تنزيل نموذج واحد من القائمة كملف Excel واحد (ملخص + مبيعات + مشتريات) ----------
const FORM_FETCH = [
  { id: 'VTF3', no: '1', table: '' },
  { id: 'ZVTF1_SALES', no: '0001', table: 'X' },
  { id: 'ZVTF1_PURCHASES', no: '0001', table: 'X' }
];

function safeName(s) { return String(s || '').replace(/[^0-9A-Za-z\u0600-\u06FF _.-]/g, '').trim(); }

async function buildFormExcel(bundleId) {
  const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
  if (!tabs.length) return { ok: false, error: 'افتح صفحة منظومة الضرائب في تبويب أولاً ثم أعد المحاولة.' };
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabs[0].id, { type: 'PAGE_GETFORM', bundleId: bundleId, forms: summaryOnly ? FORM_FETCH.slice(0, 1) : FORM_FETCH }, { frameId: 0 });
  } catch (e) {
    return { ok: false, error: 'تعذّر الاتصال بصفحة المنظومة. أعد تحميلها (F5) ثم حاول مرة أخرى.' };
  }
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'فشل جلب بيانات النموذج' };
  const byId = {};
  (res.results || []).forEach(function (r) { byId[r.id] = r; });
  const recOf = (id) => (byId[id] && byId[id].ok) ? { resCT: 'application/json', resBody: byId[id].body } : null;

  const vtf3 = recOf('VTF3');
  const periods = vtf3 ? collectVtf3Periods([vtf3]) : [];
  if (!periods.length) {
    return { ok: false, error: 'لم تصل بيانات ملخص الضريبة لهذا النموذج' + (byId.VTF3 && byId.VTF3.error ? ' (' + byId.VTF3.error + ')' : '') + '.' };
  }
  const pr = periods[0];
  const sheets = [{
    name: vtf3PeriodLabel(pr, 0),
    kind: isTablePeriod(pr) ? 'table' : 'vat',
    cells: isTablePeriod(pr) ? buildTableTaxCellMap(pr) : buildTaxSummaryCellMap(pr)
  }];
  const base = await buildTaxSummaryB64(sheets);

  const opts = await getOpts();
  const extras = [];
  const notes = [];
  const defs = [['ZVTF1_SALES', 'المبيعات'], ['ZVTF1_PURCHASES', 'المشتريات']];
  for (const d of defs) {
    const rec = recOf(d[0]);
    const rows = rec ? (VTF.collect([rec]).get(d[0]) || []) : [];
    if (!rows.length) { notes.push(d[1] + ': ' + ((byId[d[0]] && byId[d[0]].error) || 'لا بيانات')); continue; }
    const tplB64 = await getTemplateBase64(d[0], FORM_TEMPLATES[d[0]].file);
    const b64 = await VTFTemplate.fillTemplate(base64ToAb(tplB64), rows, opts.codesAsText ? CODE_LABELS : null);
    extras.push({ name: d[1], b64: b64 });
  }
  const outB64 = extras.length ? await VTFTemplate.appendSheets(base, extras) : base;

  return { ok: true, b64: outB64, sheets: 1 + extras.length, notes: notes };
}


// ---------- ملف مجمّع لعدة نماذج: ملخص الضريبة (شهر + نوع الإقرار) + المبيعات كاملة + المشتريات كاملة ----------
// جلب أجزاء نموذج واحد (ملخص + مبيعات + مشتريات) بصيغة بيانات خام ليجمّعها المستدعي
async function fetchFormParts(bundleId, summaryOnly) {
  const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
  if (!tabs.length) return { ok: false, error: 'افتح صفحة منظومة الضرائب في تبويب أولاً ثم أعد المحاولة.' };
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabs[0].id, { type: 'PAGE_GETFORM', bundleId: bundleId, forms: FORM_FETCH }, { frameId: 0 });
  } catch (e) {
    return { ok: false, error: 'تعذّر الاتصال بصفحة المنظومة. أعد تحميلها (F5) ثم حاول مرة أخرى.' };
  }
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'فشل جلب بيانات النموذج' };
  const byId = {};
  (res.results || []).forEach(function (r) { byId[r.id] = r; });
  const recOf = (id) => (byId[id] && byId[id].ok) ? { resCT: 'application/json', resBody: byId[id].body } : null;
  const vtf3 = recOf('VTF3');
  const periods = vtf3 ? collectVtf3Periods([vtf3]) : [];
  const out = { ok: true, notes: [], summary: null, sales: [], purch: [] };
  if (periods.length) {
    const pr = periods[0], table = isTablePeriod(pr);
    out.summary = { kind: table ? 'table' : 'vat', cells: table ? buildTableTaxCellMap(pr) : buildTaxSummaryCellMap(pr) };
  } else out.notes.push('الملخص: ' + ((byId.VTF3 && byId.VTF3.error) || 'لا بيانات'));
  if (!summaryOnly) [['ZVTF1_SALES', 'sales', 'المبيعات'], ['ZVTF1_PURCHASES', 'purch', 'المشتريات']].forEach(function (d) {
    const rec = recOf(d[0]);
    const rows = rec ? (VTF.collect([rec]).get(d[0]) || []) : [];
    if (!rows.length) { out.notes.push(d[2] + ': ' + ((byId[d[0]] && byId[d[0]].error) || 'لا بيانات')); return; }
    out[d[1]] = rows;
  });
  return out;
}

function decXml(t) {
  return String(t).replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function colNum(L) { let n = 0; for (let i = 0; i < L.length; i++) n = n * 26 + (L.charCodeAt(i) - 64); return n; }
// يقرأ ورقة قالب الملخص: {rows: {r: {col: value}}, titles: [{r, text}], }
function readSummarySheet(xml) {
  const rows = {};
  (xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || []).forEach(function (rx) {
    const rn = +/r="(\d+)"/.exec(rx)[1];
    const re = /<c r="([A-Z]+)(\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let m;
    while ((m = re.exec(rx))) {
      const body = m[4] || '';
      const t = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body), v = /<v>([^<]*)<\/v>/.exec(body);
      let val = t ? decXml(t[1]) : (v ? (isNaN(+v[1]) ? v[1] : +v[1]) : null);
      if (val == null || val === '') continue;
      (rows[rn] = rows[rn] || {})[colNum(m[1])] = val;
    }
  });
  const titles = [];
  const mc = /<mergeCell ref="A(\d+):[A-Z]+\d+"\/>/g; let mm;
  while ((mm = mc.exec(xml))) if (+mm[1] >= 5) titles.push(+mm[1]);
  titles.sort(function (a, b) { return a - b; });
  return { rows: rows, titles: titles };
}

// يقسّم ورقة الملخص إلى أقسام (عنوان + رؤوس + صفوف) بقيم فترة معيّنة
function summaryRegions(tpl, cells) {
  const regions = [];
  tpl.titles.forEach(function (tr, i) {
    const next = tpl.titles[i + 1] || 60;
    const hdrRow = tr + 1;
    const hdr = tpl.rows[hdrRow] || {};
    const maxc = Math.max.apply(null, Object.keys(hdr).map(Number).concat([1]));
    const titleText = (tpl.rows[tr] || {})[1] || '';
    const header = []; for (let c = 1; c <= maxc; c++) header.push(hdr[c] != null ? String(hdr[c]) : '');
    const data = [];
    for (let r = tr + 2; r < next; r++) {
      const line = []; let any = false;
      for (let c = 1; c <= maxc; c++) {
        const ref = String.fromCharCode(64 + c) + r;
        let v = (tpl.rows[r] || {})[c];
        if (cells[ref]) { v = cells[ref].value; }
        if (v == null) v = '';
        if (v !== '') any = true;
        line.push(v);
      }
      if (any) data.push(line);
    }
    regions.push({ title: String(titleText), header: header, data: data });
  });
  return regions;
}

// أنماط ورقتي الملخص
const ST = { head: 1, text: 2, num: 3, block: 4, mid: 5, tText: 6, tNum: 7, plus: 8, minus: 9, note: 10 };
function sumXmlEsc(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function colL(i) { return String.fromCharCode(65 + i); }

function sheetBuilder() {
  const rows = [], merges = [];
  let rn = 1;
  const cell = (i, st, v) => {
    const ref = colL(i) + rn;
    if (typeof v === 'number') return '<c r="' + ref + '" s="' + st + '"><v>' + v + '</v></c>';
    if (v == null || v === '') return '<c r="' + ref + '" s="' + st + '"/>';
    return '<c r="' + ref + '" s="' + st + '" t="inlineStr"><is><t xml:space="preserve">' + sumXmlEsc(v) + '</t></is></c>';
  };
  return {
    get row() { return rn; },
    add: function (cells, ht) {
      rows.push('<row r="' + rn + '"' + (ht ? ' ht="' + ht + '" customHeight="1"' : '') + '>' + cells.map((c, i) => cell(i, c[0], c[1])).join('') + '</row>');
      // عنوان القسم أو الملاحظة: ندمج الأعمدة أفقيًا
      if (cells.length === 1 && (cells[0][0] === ST.block || cells[0][0] === ST.note)) merges.push('A' + rn + ':F' + rn);
      rn++;
    },
    gap: function () { rn++; },
    merge: function (col, from, to) { if (to > from) merges.push(colL(col) + from + ':' + colL(col) + to); },
    xml: function (widths) {
      const cols = '<cols>' + widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>';
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>' +
        cols + '<sheetData>' + rows.join('') + '</sheetData>' +
        (merges.length ? '<mergeCells count="' + merges.length + '">' + merges.map((m) => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>' : '') +
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
    }
  };
}

function buildSummaryBase(sheets) {
  const zip = new JSZip();
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  zip.file('[Content_Types].xml', head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sheets.map((x, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
  zip.file('_rels/.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', head + '<workbook xmlns="' + ns + '" xmlns:r="' + rel + '"><sheets>' + sheets.map((x, i) => '<sheet name="' + x.name + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    sheets.map((x, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
  const font = (color, bold, sz) => '<font>' + (bold ? '<b/>' : '') + '<sz val="' + (sz || 11) + '"/>' + (color ? '<color rgb="' + color + '"/>' : '') + '<name val="Calibri"/></font>';
  const solid = (c) => '<fill><patternFill patternType="solid"><fgColor rgb="' + c + '"/><bgColor indexed="64"/></patternFill></fill>';
  const b = '<border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border>';
  const xf = (fmt, f, fill, bd, align) => '<xf numFmtId="' + fmt + '" fontId="' + f + '" fillId="' + fill + '" borderId="' + bd + '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="' + align + '" vertical="center" wrapText="1"/></xf>';
  const fonts = [font('', false), font('FFFFFFFF', true), font('FF075C38', true, 12), font('', true), font('FF1B8A3A', false), font('FFC62828', false), font('FF6B7280', false, 10)];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', solid('FF0B7A4B'), solid('FFE7F4EC')];
  const xfs = [
    xf(0, 0, 0, 0, 'general'), xf(0, 1, 2, 1, 'center'), xf(0, 0, 0, 1, 'right'), xf(164, 0, 0, 1, 'general'),
    xf(0, 2, 3, 0, 'right'), xf(0, 0, 0, 1, 'center'), xf(0, 3, 3, 1, 'right'), xf(164, 3, 3, 1, 'general'),
    xf(165, 4, 0, 1, 'general'), xf(166, 5, 0, 1, 'general'), xf(0, 6, 0, 0, 'right')
  ];
  zip.file('xl/styles.xml', head + '<styleSheet xmlns="' + ns + '">' +
    '<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="+#,##0.00;-#,##0.00;[Black]0.00"/><numFmt numFmtId="166" formatCode="\\-#,##0.00;\\+#,##0.00;[Black]0.00"/></numFmts>' +
    '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' + b + '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs></styleSheet>');
  sheets.forEach((x, i) => zip.file('xl/worksheets/sheet' + (i + 1) + '.xml', x.xml));
  return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}

// أعمدة كل قسم (مشتركة بين الورقة الإجمالية والتفصيلية)
const ADJ = [['تسويات (+)', 'add'], ['تسويات (-)', 'ded']];
const SECTIONS = {
  vat: [
    { key: 'sales', title: 'تحليل المبيعات', label: 'فئة الضريبة', cols: [['قيمة السلع', 'goods'], ['قيمة الخدمات', 'services']].concat(ADJ, [['إجمالي القيمة', 'total'], ['الضريبة', 'tax']]) },
    { key: 'inputs', title: 'تحليل المدخلات', label: 'المدخلات', cols: [['محلي', 'local'], ['مستورد', 'imported']].concat(ADJ, [['إجمالي القيمة', 'total'], ['ضريبة المدخلات', 'tax']]) }
  ],
  table: [
    { key: 'table', title: 'ضريبة الجدول', label: 'فئة ضريبة الجدول', cols: [['الكمية', 'qty'], ['قيمة السلع', 'goods'], ['قيمة الخدمة', 'services']].concat(ADJ, [['إجمالي القيمة', 'total'], ['ضريبة الجدول', 'tax']]) },
    { key: 'inputs', title: 'المدخلات (ممول الجدول)', label: 'المدخلات', cols: [['محلي', 'local'], ['مستورد', 'imported']].concat(ADJ, [['إجمالي القيمة', 'total'], ['ضريبة', 'tax']]) },
    { key: 'sales', title: 'ضريبة القيمة المضافة (ممول الجدول)', label: 'فئة الضريبة', cols: [['وعاء ضريبة القيمة المضافة', 'base']].concat(ADJ, [['إجمالي القيمة', 'total'], ['الضريبة', 'tax']]) }
  ]
};
const numSt = (key) => key === 'add' ? ST.plus : key === 'ded' ? ST.minus : ST.num;
// القيم المحفوظة للتسويات قد تكون سالبة في الخصم؛ نعرضها بقيمتها المطلقة مع الإشارة من تنسيق الخلية
const val = (row, key) => (key === 'add' || key === 'ded') ? Math.abs(row[key] || 0) : (row[key] || 0);

function buildOverallSheet(agg, names) {
  const sh = sheetBuilder();
  sh.add([[ST.block, 'الملخص الإجمالي' + (names ? ' — ' + names : '')]]);
  sh.add([[ST.note, 'الشهور: ' + agg.months.map((m) => m.slice(5) + '-' + m.slice(0, 4)).join(' ، ') + ' — من الإصدار المعتمد لكل شهر فقط']]);
  sh.gap();
  agg.kinds.forEach((k) => {
    SECTIONS[k.kind].forEach((sec) => {
      const rows = k[sec.key];
      sh.add([[ST.block, sec.title]]);
      sh.add([[ST.head, sec.label]].concat(sec.cols.map((c) => [ST.head, c[0]])), 30);
      rows.forEach((row) => sh.add([[ST.text, row.label]].concat(sec.cols.map((c) => [numSt(c[1]), val(row, c[1])]))));
      const t = VATSum.totalRow(rows);
      sh.add([[ST.tText, 'الإجمالي']].concat(sec.cols.map((c) => [ST.tNum, val(t, c[1])])));
      sh.gap();
    });
  });
  const b = agg.balance;
  sh.add([[ST.block, 'رصيد الضريبة']]);
  [['ضريبة القيمة المضافة', b.vat], ['ضريبة المدخلات', b.inputs], ['الضريبة المستحقة', b.due], ['الرصيد الدائن السابق (أول شهر)', b.prev], ['دفع / خصم (رصيد آخر شهر)', b.net]]
    .concat(b.hasTable ? [['ضريبة الجدول واجبة الأداء', b.tableDue]] : [])
    .forEach((x) => sh.add([[ST.tText, x[0]], [ST.num, x[1]]]));
  return sh.xml([36, 18, 18, 18, 18, 18, 18, 18]);
}

// ورقة الملخص التفصيلية: خلية الشهر الواحد مدمجة (ونوع الإقرار لكل إصدار)
function buildDetailSheet(items, names) {
  const sh = sheetBuilder();
  if (names) { sh.add([[ST.block, 'الممول: ' + names]]); sh.gap(); }
  const block = (title, header, list) => {
    if (!list.length) return;
    sh.add([[ST.block, title]]);
    sh.add([[ST.head, 'الشهر'], [ST.head, 'نوع الإقرار']].concat(header.map((h) => [ST.head, h])), 30);
    let mStart = sh.row, month = null, tStart = sh.row;
    list.forEach((e) => {
      if (month !== null && e.it.month !== month) { sh.merge(0, mStart, sh.row - 1); mStart = sh.row; }
      month = e.it.month;
      tStart = sh.row;
      e.lines.forEach((line) => sh.add([[ST.mid, e.it.month], [ST.mid, e.it.type]].concat(line)));
      sh.merge(1, tStart, sh.row - 1);
    });
    sh.merge(0, mStart, sh.row - 1);
    sh.gap();
  };
  ['vat', 'table'].forEach((kind) => {
    const of = items.filter((it) => it.data.kind === kind);
    SECTIONS[kind].forEach((sec) => {
      block(sec.title, [sec.label].concat(sec.cols.map((c) => c[0])), of.map((it) => {
        const rows = it.data[sec.key], t = VATSum.totalRow(rows);
        return {
          it: it,
          lines: rows.map((row) => [[ST.text, row.label]].concat(sec.cols.map((c) => [numSt(c[1]), val(row, c[1])])))
            .concat([[[ST.tText, 'الإجمالي']].concat(sec.cols.map((c) => [ST.tNum, val(t, c[1])]))])
        };
      }));
    });
  });
  const bh = (b) => [[ST.num, b.vat], [ST.num, b.inputs], [ST.num, b.due], [ST.num, b.prev], [ST.num, b.net]];
  block('ملخص الضريبة', ['ضريبة القيمة المضافة', 'ضريبة المدخلات', 'الضريبة المستحقة', 'الرصيد الدائن السابق', 'دفع خصم'],
    items.map((it) => ({ it: it, lines: [bh(it.data.balance)] })));
  block('ضريبة الجدول واجبة الأداء', ['القيمة'],
    items.filter((it) => it.data.kind === 'table').map((it) => ({ it: it, lines: [[[ST.num, it.data.tableDue]]] })));
  return sh.xml([12, 14, 34, 18, 18, 18, 18, 18, 18, 18]);
}

// items: [{ ym, month, type, eff, summary:{kind,cells}, sales:[], purch:[] }] مرتبة زمنيًا
async function buildConsolidated(items, all) {
  const withSum = items.filter((it) => it.summary).map((it) => Object.assign({}, it, { data: VATSum.extract(it.summary) }));
  const names = Array.from(new Set(withSum.map((it) => it.summary.cells && it.summary.cells.B2 && it.summary.cells.B2.value).filter(Boolean))).join(' ، ');
  const sheets = [];
  const eff = withSum.filter((it) => it.eff);
  if (eff.length) sheets.push({ name: 'الإجمالي', xml: buildOverallSheet(VATSum.aggregate(eff), names) });
  if (withSum.length) sheets.push({ name: 'ملخص الضريبة', xml: buildDetailSheet(withSum, names) });
  if (!sheets.length) sheets.push({ name: 'ملخص الضريبة', xml: sheetBuilder().xml([20]) });
  const base = await buildSummaryBase(sheets);

  const opts = await getOpts();
  const extras = [];
  const defs = [['ZVTF1_SALES', 'sales', 'المبيعات'], ['ZVTF1_PURCHASES', 'purch', 'المشتريات']];
  for (const d of defs) {
    const rows = [];
    items.forEach(function (it) {
      (it[d[1]] || []).forEach(function (r) { rows.push(all ? Object.assign({}, r, { __RET: it.month + ' — ' + it.type, __EFF: !!it.eff }) : r); });
    });
    if (!rows.length) continue;
    const t = await getTemplateBase64(d[0], FORM_TEMPLATES[d[0]].file);
    extras.push({ name: d[2], b64: await VTFTemplate.fillTemplate(base64ToAb(t), rows, opts.codesAsText ? CODE_LABELS : null, all ? { extra: { header: 'نوع الإقرار', key: '__RET' } } : null) });
  }
  return extras.length ? VTFTemplate.appendSheets(base, extras) : base;
}

// ---------- الصفحة الرئيسية: ملخص سنوي (ذاكرة مؤقتة لأن الإقرار المقدَّم لا يتغير) ----------
const DASH_KEY = 'vtf1_dash';
let dashBusy = false;
async function dashFetch(ids) {
  if (dashBusy) return { ok: false, error: 'جارٍ الجلب بالفعل' };
  dashBusy = true;
  const failed = [];
  try {
    for (let i = 0; i < ids.length; i++) {
      const res = await fetchFormParts(String(ids[i]), true);
      if (!res || !res.ok) { failed.push(ids[i] + ': ' + ((res && res.error) || 'فشل')); if (i === 0) break; continue; }
      if (!res.summary) { failed.push(ids[i] + ': ' + (res.notes || []).join(' ')); continue; }
      const got = await chrome.storage.local.get(DASH_KEY);
      const cache = got[DASH_KEY] || {};
      cache[ids[i]] = VATSum.extract(res.summary);
      await chrome.storage.local.set({ [DASH_KEY]: cache });
      await new Promise((r) => setTimeout(r, 700));
    }
  } finally { dashBusy = false; }
  return { ok: !failed.length, failed: failed };
}

async function downloadFormExcel(bundleId, name) {
  const r = await buildFormExcel(bundleId);
  if (!r.ok) return r;
  await downloadXlsx(r.b64, (await formFileBase(bundleId, name)) + '.xlsx');
  return { ok: true, sheets: r.sheets, notes: r.notes };
}

async function formFileBase(bundleId, name) {
  return safeName(name) || safeName('FORM-' + bundleId);
}

async function buildFormPdf(bundleId) {
  const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
  if (!tabs.length) return { ok: false, error: 'افتح صفحة منظومة الضرائب في تبويب أولاً ثم أعد المحاولة.' };
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabs[0].id, { type: 'PAGE_GETPDF', bundleId: bundleId }, { frameId: 0 });
  } catch (e) {
    return { ok: false, error: 'تعذّر الاتصال بصفحة المنظومة. أعد تحميلها (F5) ثم حاول مرة أخرى.' };
  }
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'فشل تنزيل PDF' };
  return { ok: true, b64: res.b64 };
}

async function downloadFormPdf(bundleId, name) {
  const r = await buildFormPdf(bundleId);
  if (!r.ok) return r;
  await chrome.downloads.download({ url: 'data:application/pdf;base64,' + r.b64, filename: (await formFileBase(bundleId, name)) + '.pdf', saveAs: false });
  return { ok: true };
}

// تجهيز مسودة إقرار (prepare/save) عبر صفحة المنظومة بجلسة المستخدم
async function runDraft(msg) {
  const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
  if (!tabs.length) return { ok: false, error: 'افتح صفحة منظومة الضرائب في تبويب أولاً ثم أعد المحاولة.' };
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabs[0].id, { type: 'PAGE_DRAFT', step: msg.step, params: msg.params, token: msg.token, status: msg.status, replaceId: msg.replaceId }, { frameId: 0 });
  } catch (e) {
    return { ok: false, error: 'تعذّر الاتصال بصفحة المنظومة. أعد تحميلها (F5) ثم حاول مرة أخرى.' };
  }
  // المعاينة: نبني ملخص الضريبة (نفس ملف Excel الذي نصدّره) ليُعرض في النافذة
  if (res && res.ok && res.formData) {
    try { res.taxB64 = await draftTaxSummaryB64(res.formData); } catch (e) { res.taxError = String((e && e.message) || e); }
    delete res.formData;
  }
  if (res && res.ok && res.formData2) {
    try { res.taxB64After = await draftTaxSummaryB64(res.formData2); } catch (e) { res.taxErrorAfter = String((e && e.message) || e); }
    delete res.formData2;
  }
  return res;
}

// ملخص الضريبة من كتل نموذج المسودة (صيغة الطلب: FormId/Data/FieldName)
async function draftTaxSummaryB64(formDataStr) {
  const up = JSON.parse(formDataStr).filter((b) => b.FormId === 'VTF3').map((b) => ({
    FORMID: 'VTF3', FORMNO: '0001', FIELDINDEX: b.FieldIndex, TABLEFORM: '',
    DATA: b.Data.map((x) => ({ FIELDNAME: x.FieldName, FIELDVALUE: x.FieldValue }))
  }));
  // A_215 يحمل نوع الإقرار (Z) بعد الاختيار؛ نوع الممول الحقيقي في A_220 — نعيده لـ T ليُختار قالب الجدول
  const head = up.find((b) => b.FIELDINDEX === '1');
  if (head) {
    const g = (n) => (head.DATA.find((x) => x.FIELDNAME === n) || {}).FIELDVALUE;
    const f215 = head.DATA.find((x) => x.FIELDNAME === 'A_215_TP_TYPE');
    if (f215 && String(g('A_220_EMAIL')).trim() === 'T') f215.FIELDVALUE = 'T';
  }
  const rec = { resCT: 'application/json', resBody: JSON.stringify({ d: { FormData: JSON.stringify(up) } }) };
  const periods = collectVtf3Periods([rec]);
  if (!periods.length) return null;
  const pr = periods[0];
  return buildTaxSummaryB64([{
    name: vtf3PeriodLabel(pr, 0),
    kind: isTablePeriod(pr) ? 'table' : 'vat',
    cells: isTablePeriod(pr) ? buildTableTaxCellMap(pr) : buildTaxSummaryCellMap(pr)
  }]);
}

// لا تصدير تلقائي: السجل يُخزَّن فقط ويُجمَّع مع ما سبق.
async function onNewRecord() {}

function addRecord(rec) {
  chain = chain.then(async () => {
    const data = await chrome.storage.local.get(KEY);
    const list = data[KEY] || [];
    list.push(rec);
    while (list.length > MAX_RECORDS) list.shift();
    await chrome.storage.local.set({ [KEY]: list });
    await chrome.action.setBadgeBackgroundColor({ color: '#0b7a4b' });
    await chrome.action.setBadgeText({ text: String(list.length) });
    
  }).catch(function (e) { console.error('vtf1 addRecord error', e); });
  return chain;
}

// ---------- قائمة النماذج (كل الحالات) ----------
const FORMS_KEY = 'vtf1_forms';
const ACCOUNT_KEY = 'vtf1_account';

function sapMs(v) { const m = /\/Date\((-?\d+)\)\//.exec(v || ''); return m ? Number(m[1]) : null; }
function isoUtc(ms) { return ms == null ? '' : new Date(ms).toISOString().slice(0, 10); }
function isoLocal(ms) {
  if (ms == null) return '';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

// تصنيف مبدئي بالكلمات (يُراجَع حين نرى كل أوصاف أنواع الإيراد الحقيقية)
function formCategory(revenueDesc, typeDesc) {
  const t = String(revenueDesc || typeDesc || '');
  if (/القيمة المضافة|ض\.\s?ق\.\s?م/.test(t)) return 'قيمة مضافة';
  if (/مرتبات/.test(t)) return 'مرتبات';
  if (/خصم|تحصيل/.test(t)) return 'خصم وتحصيل';
  if (/دخل|ارباح|أرباح|مهن|تجار|صناع/.test(t)) return 'دخل';
  return 'أخرى';
}

function normalizeForm(x) {
  const per = x.Period || {};
  return {
    id: x.FormBundleID || '',
    typeId: x.FormBundleTypeID || '',
    type: x.FormBundleTypeDescription || '',
    revenueType: x.RevenueType || '',
    revenue: x.RevenueTypeDescription || '',
    category: formCategory(x.RevenueTypeDescription, x.FormBundleTypeDescription),
    periodId: x.PeriodID || '',
    period: per.Description || x.PeriodID || '',
    start: isoUtc(sapMs(per.StartDate)),
    end: isoUtc(sapMs(per.EndDate)),
    process: x.FormProcessDescription || '',
    status: x.StatusText || x.StatusID || '',
    statusId: x.StatusID || '',
    receipt: isoLocal(sapMs(x.ReceiptDate)),
    accountId: x.AccountID || '',
    raw: x // الصف الأصلي كاملًا (كل الأعمدة) لاستعماله لاحقًا في عمليات مثل التقديم
  };
}

// تاريخ فترة صالح فقط (الموقع يرسل 0001-01-01 / 9999-12-31 لما لا فترة له)
function validPeriodDate(ms) {
  if (ms == null) return '';
  const y = new Date(ms).getUTCFullYear();
  return (y < 1990 || y > 2100) ? '' : isoUtc(ms);
}

const OBLIG_KEY = 'vtf1_oblig';
function normalizeObligation(x) {
  const per = x.Period || {};
  return {
    key: (x.FilingObligationID || '') + '|' + (x.PeriodID || ''),
    id: x.FilingObligationID || '',
    typeId: x.FormBundleTypeID || '',
    type: x.FormBundleTypeDescription || '',
    revenueType: x.RevenueType || '',
    revenue: x.RevenueTypeDescription || '',
    category: formCategory(x.RevenueTypeDescription, x.FormBundleTypeDescription),
    periodId: x.PeriodID || '',
    period: per.Description || '',
    start: validPeriodDate(sapMs(per.StartDate)),
    end: validPeriodDate(sapMs(per.EndDate)),
    due: isoUtc(sapMs(x.DueDate)),
    receipt: isoLocal(sapMs(x.ReceiptDate)),
    submitted: x.FormBundleSubmitted || '',
    clearing: x.ClearingReason || '',
    accountId: x.AccountID || '',
    raw: x
  };
}

async function findAccountId(preferred) {
  if (preferred) return String(preferred).trim();
  const got = await chrome.storage.local.get([ACCOUNT_KEY, KEY]);
  if (got[ACCOUNT_KEY]) return got[ACCOUNT_KEY];
  const recs = got[KEY] || [];
  for (let i = recs.length - 1; i >= 0; i--) {
    const m = /"AccountID":"(\d+)"/.exec(recs[i].resBody || '');
    if (m) return m[1];
  }
  return '';
}

async function refreshList(what, preferredAccount) {
  const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
  if (!tabs.length) return { ok: false, error: 'افتح صفحة منظومة الضرائب في تبويب أولاً ثم أعد المحاولة.' };
  const typed = preferredAccount ? String(preferredAccount).trim() : '';
  const fallback = await findAccountId('');
  let res;
  try {
    res = await chrome.tabs.sendMessage(tabs[0].id, { type: 'PAGE_LIST', what: what, accountId: typed, fallbackAccount: fallback }, { frameId: 0 });
  } catch (e) {
    return { ok: false, error: 'تعذّر الاتصال بصفحة المنظومة. أعد تحميلها (F5) ثم حاول مرة أخرى.' };
  }
  if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'فشل جلب القائمة' };
  const accountId = res.accountId || typed || fallback;
  const norm = what === 'OBLIG' ? normalizeObligation : normalizeForm;
  const rows = (res.results || []).map(norm);
  await chrome.storage.local.set({
    [ACCOUNT_KEY]: accountId,
    [what === 'OBLIG' ? OBLIG_KEY : FORMS_KEY]: { fetchedAt: new Date().toISOString(), accountId: accountId, via: res.via, rows: rows }
  });
  return { ok: true, count: rows.length, via: res.via };
}
const refreshForms = (acc) => refreshList('FORMS', acc);
async function refreshAllLists() {
  const out = {};
  try { out.forms = await refreshList('FORMS', ''); } catch (e) { out.forms = { ok: false, error: String((e && e.message) || e) }; }
  try { out.oblig = await refreshList('OBLIG', ''); } catch (e) { out.oblig = { ok: false, error: String((e && e.message) || e) }; }
  out.ok = !!((out.forms && out.forms.ok) || (out.oblig && out.oblig.ok));
  return out;
}
async function reloadPortal() {
  try {
    const tabs = await chrome.tabs.query({ url: 'https://fpascs.eta.gov.eg/*' });
    for (const t of tabs) { try { await chrome.tabs.reload(t.id); } catch (e) { /* ignore */ } }
  } catch (e) { /* ignore */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'ADD') {
    if (msg.rec && msg.rec.__loggedin) { // بعد تسجيل الدخول: نحدّث القوائم تلقائيًا من الموقع
      chain = chain.then(async () => { await new Promise((r) => setTimeout(r, 3500)); await refreshAllLists(); }).then(() => sendResponse({ ok: true }));
      return true;
    }
    if (msg.rec && msg.rec.__logout) { chain = chain.then(clearAllData).then(() => sendResponse({ ok: true })); return true; }
    addRecord(msg.rec).then(() => sendResponse({ ok: true }));
    return true;
  }

  // تسجيل خروج من المنظومة: مسح كل البيانات المسجلة (يبقى فقط إعدادات التصدير وقوالب الإضافة)
  if (msg && msg.type === 'LOGOUT') {
    chain = chain.then(clearAllData).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg && msg.type === 'CLEAR') {
    chain = chain.then(async () => {
      await chrome.storage.local.set({ [KEY]: [] });
      await chrome.action.setBadgeText({ text: '' });
    }).then(() => sendResponse({ ok: true }));
    return true;
  }

  // تحديث كل القوائم من الموقع (النماذج + الالتزامات)
  if (msg && msg.type === 'REFRESH_ALL') {
    refreshAllLists().then(sendResponse);
    return true;
  }
  // إعادة تحميل صفحة المنظومة المفتوحة
  if (msg && msg.type === 'RELOAD_PORTAL') {
    reloadPortal().then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg && msg.type === 'LIST_FORMS') {
    refreshForms(msg.accountId).then(sendResponse);
    return true;
  }
  if (msg && msg.type === 'DOWNLOAD_FORM') {
    downloadFormExcel(String(msg.id), msg.name).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  // بناء ملف نموذج دون تنزيله (للتجميع في zip من صفحة القائمة)
  if (msg && msg.type === 'BUILD_FORM') {
    (msg.kind === 'pdf' ? buildFormPdf(String(msg.id)) : buildFormExcel(String(msg.id)))
      .then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  if (msg && msg.type === 'DASH_FETCH') {
    dashFetch(msg.ids || []).then(sendResponse).catch((e) => sendResponse({ ok: false, failed: [String((e && e.message) || e)] }));
    return true;
  }
  // أجزاء نموذج واحد (للملف المجمّع)
  if (msg && msg.type === 'FETCH_PARTS') {
    fetchFormParts(String(msg.id)).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  if (msg && msg.type === 'BUILD_CONSOLIDATED') {
    buildConsolidated(msg.items || [], !!msg.all).then((b64) => sendResponse({ ok: true, b64: b64 })).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  if (msg && msg.type === 'DOWNLOAD_PDF') {
    downloadFormPdf(String(msg.id), msg.name).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  if (msg && msg.type === 'DRAFT') {
    runDraft(msg).then(sendResponse).catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }
  if (msg && msg.type === 'LIST_OBLIG') {
    refreshList('OBLIG', msg.accountId).then(sendResponse);
    return true;
  }
  if (msg && msg.type === 'GET_OBLIG') {
    chrome.storage.local.get(OBLIG_KEY).then((g) => sendResponse(g[OBLIG_KEY] || null));
    return true;
  }
  if (msg && msg.type === 'GET_COUNTS') {
    chrome.storage.local.get([FORMS_KEY, OBLIG_KEY]).then((g) => sendResponse({
      forms: g[FORMS_KEY] && g[FORMS_KEY].rows ? g[FORMS_KEY].rows.length : 0,
      oblig: g[OBLIG_KEY] && g[OBLIG_KEY].rows ? g[OBLIG_KEY].rows.length : 0
    }));
    return true;
  }
  if (msg && msg.type === 'GET_FORMS') {
    chrome.storage.local.get(FORMS_KEY).then((g) => sendResponse(g[FORMS_KEY] || null));
    return true;
  }

  if (msg && msg.type === 'SET_OPTS') {
    getOpts().then(async (o) => {
      await chrome.storage.local.set({ [OPTS_KEY]: Object.assign(o, msg.opts || {}) });
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg && msg.type === 'STATUS') {
    (async () => {
      const data = await chrome.storage.local.get(KEY);
      const sets = VTF.collect(data[KEY] || []);
      const counts = {};
      Object.keys(FORM_TEMPLATES).forEach((f) => { counts[f] = sets.has(f) ? sets.get(f).length : 0; });
      counts[TAX_FORM] = collectVtf3Periods(data[KEY] || []).length; // عدد الفترات المُلتقطة، لا عدد الصفوف
      sendResponse({ counts: counts, opts: await getOpts() });
    })();
    return true;
  }

  // تصدير يدوي إجباري: which = 'sales' | 'purchases' | 'tax_summary'
  if (msg && msg.type === 'EXPORT_FORCE') {
    (async () => {
      try {
        const data = await chrome.storage.local.get(KEY);
        const sets = VTF.collect(data[KEY] || []);
        let any = false;
        const formByWhich = { sales: 'ZVTF1_SALES', purchases: 'ZVTF1_PURCHASES' };
        if (formByWhich[msg.which]) {
          const rows = sets.get(formByWhich[msg.which]);
          if (rows && rows.length) { await exportForm(formByWhich[msg.which], rows); any = true; }
        } else if (msg.which === 'tax_summary') {
          const taxPeriods = collectVtf3Periods(data[KEY] || []);
          if (taxPeriods.length) { await exportTaxSummary(taxPeriods); any = true; }
        } else {
          // بلا تحديد: تصدير كل ما هو متاح (احتياطي للتوافق)
          for (const formName of Object.keys(FORM_TEMPLATES)) {
            const rows = sets.get(formName);
            if (rows && rows.length) { await exportForm(formName, rows); any = true; }
          }
          const taxPeriods = collectVtf3Periods(data[KEY] || []);
          if (taxPeriods.length) { await exportTaxSummary(taxPeriods); any = true; }
        }
        sendResponse({ ok: true, any: any });
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();
    return true;
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const data = await chrome.storage.local.get(KEY);
  const n = (data[KEY] || []).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
});
