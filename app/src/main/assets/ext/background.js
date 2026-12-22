// خدمة الخلفية: تخزّن كل ما يُلتقط وتجمّعه عبر كل الشهور/الزيارات، ولا تُنزّل أي ملف
// تلقائياً. التصدير يدوي فقط (من أزرار النافذة) ويشمل كل ما جُمِّع حتى الآن:
// - المبيعات/المشتريات: كل الأشهر في صفوف ملف واحد.
// - ملخص الضريبة: ورقة لكل فترة (شهر) في ملف واحد.
// قوالب الإكسل تُقرأ من ملفات الإضافة مرة واحدة فقط ثم تُحفظ محلياً.
importScripts('lib/jszip.min.js', 'parse.js', 'fillTemplate.js', 'labels.js');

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
