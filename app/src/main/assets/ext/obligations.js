const $ = (id) => document.getElementById(id);
const CATS = ['قيمة مضافة', 'دخل', 'خصم وتحصيل', 'مرتبات', 'أخرى'];
let DATA = null; // {rows (كل صف يحمل كل الأعمدة + raw), fetchedAt, accountId, via}

function send(msg) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => resolve(r)); } catch (e) { resolve(null); }
  });
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function monthStart(v) { return v ? v + '-01' : ''; }
function monthEnd(v) {
  if (!v) return '';
  const [y, m] = v.split('-').map(Number);
  return v + '-' + String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0');
}

function visibleRows() {
  if (!DATA) return [];
  const cat = $('fType').value;
  const from = monthStart($('fFrom').value);
  const to = monthEnd($('fTo').value);
  return DATA.rows.filter((r) => {
    if (cat && r.category !== cat) return false;
    if (from || to) {
      if (!r.start || !r.end) return false; // بلا فترة (مثل الشهادات) → لا تطابق فلتر الفترة
      if (from && r.start < from) return false;
      if (to && r.end > to) return false;
    }
    return true;
  }).sort((a, b) => (b.start || '').localeCompare(a.start || '') || (a.due || '').localeCompare(b.due || '') || a.key.localeCompare(b.key));
}

// "تقديم صفري": لإقرارات القيمة المضافة فقط (وليس شهادة التسجيل ونحوها)
// الالتزام يحمل النوع VATS، بينما الشاشة تنشئ الإقرار بالنوع VTF1 (كما في الطلبات الملتقطة)
const SUBMIT_TYPE = { VATS: 'VTF1' };
function isVatReturn(r) { return r.category === 'قيمة مضافة' && !!SUBMIT_TYPE[r.typeId]; }

function render() {
  const rows = visibleRows();
  const total = DATA ? DATA.rows.length : 0;
  $('rows').innerHTML = rows.map((r) => (
    '<tr>' +
    '<td class="wrapc"><span class="tag">' + esc(r.category) + '</span> ' + esc(r.type) + '</td>' +
    '<td>' + esc(r.revenue) + '</td>' +
    '<td>' + esc(r.period || '—') + '</td>' +
    '<td class="num">' + esc(r.start) + '</td>' +
    '<td class="num">' + esc(r.end) + '</td>' +
    '<td class="num">' + esc(r.due) + '</td>' +
    '<td>' + (isVatReturn(r) ? '<button class="sec zero" data-key="' + esc(r.key) + '">تقديم صفري</button> <button class="sec up" data-key="' + esc(r.key) + '">تقديم برفع المستندات</button>' : '') + '</td>' +
    '</tr>'
  )).join('');
  $('empty').style.display = rows.length ? 'none' : 'block';
  if (DATA) {
    const when = DATA.fetchedAt ? new Date(DATA.fetchedAt).toLocaleString('ar-EG') : '';
    $('meta').textContent = 'الظاهر: ' + rows.length + ' من ' + total + ' التزام — الحساب: ' + (DATA.accountId || '—') + ' — آخر تحديث: ' + when;
  } else {
    $('meta').textContent = 'لم تُجلب القائمة بعد. اضغط "تحديث القائمة من الموقع".';
  }
}

function fillTypeFilter() {
  const present = new Set(DATA ? DATA.rows.map((r) => r.category) : []);
  const cur = $('fType').value;
  $('fType').innerHTML = '<option value="">الكل</option>' +
    CATS.map((c) => '<option value="' + c + '"' + (present.has(c) ? '' : ' disabled') + '>' + c + (present.has(c) ? '' : ' (لا يوجد)') + '</option>').join('');
  $('fType').value = cur;
}

async function refresh(accountId) {
  $('err').textContent = '';
  $('btnRefresh').disabled = true;
  $('btnRefresh').textContent = 'جارٍ الجلب…';
  const res = await send({ type: 'LIST_OBLIG', accountId: accountId || '' });
  $('btnRefresh').disabled = false;
  $('btnRefresh').textContent = 'تحديث القائمة من الموقع';
  if (!res || !res.ok) {
    if (res && res.error === 'NO_ACCOUNT') {
      $('accBox').style.display = 'flex';
      $('err').textContent = 'لم أجد رقم الحساب تلقائياً. افتح أي صفحة في المنظومة أو أدخله أدناه (AccountID).';
    } else {
      $('err').textContent = (res && res.error) || 'تعذّر الجلب.';
    }
    return;
  }
  $('accBox').style.display = 'none';
  DATA = await send({ type: 'GET_OBLIG' });
  fillTypeFilter();
  render();
}

$('btnRefresh').onclick = () => refresh('');
$('btnAcc').onclick = () => refresh($('accInput').value);
['fType', 'fFrom', 'fTo'].forEach((id) => { $(id).onchange = render; });
$('btnReset').onclick = () => { $('fType').value = ''; $('fFrom').value = ''; $('fTo').value = ''; render(); };

$('btnRaw').onclick = () => {
  if (!DATA || !DATA.rows) { $('err').textContent = 'لا يوجد رد محفوظ بعد.'; return; }
  const blob = new Blob([JSON.stringify(DATA.rows.map((r) => r.raw || r), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'filing-obligations-raw.json';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};

// ---------- نافذة تقديم صفري (مسودة فقط) ----------
let ZDM = '', ZREPL = '', ZAPP = false, ZROW = null, ZTOKEN = '', ZDRAFT = '', ZEXIST = [];
function today8() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function sigText(n) { return Array.from(String(n || '').trim()).slice(0, 20).join(''); }
function zSync() {
  $('zNidBox').style.display = $('zIdType').value === '1' ? 'flex' : 'none';
  $('zPassBox').style.display = $('zIdType').value === '2' ? 'flex' : 'none';
  $('zAuthBox').style.display = $('zRole').value === '3' ? 'flex' : 'none';
  $('zSig').value = sigText($('zName').value);
  // أي تعديل بعد المعاينة يُلغيها (لا يُحفظ إلا ما عُرض)
  ZTOKEN = ''; $('zSave').style.display = 'none'; $('zPdf').style.display = 'none'; $('zDebug').style.display = 'none'; ZDEBUG = null; $('zPrev').innerHTML = ''; $('zTaxBox').style.display = 'none'; $('zTax').innerHTML = '';
}
function zSign() {
  return { role: $('zRole').value, name: $('zName').value, idType: $('zIdType').value, nid: $('zNid').value, passport: $('zPass').value, authNo: $('zAuth').value };
}
const KINDS_UP = {
  general: [['VAT_GENERAL', 'قيمة مضافة'], ['AGREEMENTS', 'اتفاقيات']],
  table: [['VAT_TABLE', 'جدول وقيمة مضافة'], ['AGREEMENTS', 'اتفاقيات'], ['TABLE_AGREEMENTS', 'جدول واتفاقيات']]
};
let ZMODE = 'zero';
let ZLOAD = null; // بيانات المسودة المحمّلة في وضع التعديل
function zParams() {
  const raw = ZROW.raw || {};
  if (ZMODE === 'edit') {
    const b = ZLOAD.bundle;
    return { accountId: b.accountId, typeId: b.typeId, revenueType: b.revenueType, periodId: b.periodId, draftId: b.bundleId, kind: ZLOAD.kind, sign: zSign(),
      upload: { sales: ZUP.sales ? ZUP.sales.rows : [], purchases: ZUP.purchases ? ZUP.purchases.rows : [] } };
  }
  return { accountId: ZROW.accountId || (DATA && DATA.accountId) || '', typeId: SUBMIT_TYPE[ZROW.typeId] || '',
    revenueType: raw.RevenueType || ZROW.revenueType, periodId: raw.PeriodID || ZROW.periodId, kind: $('zKind').value, sign: zSign(),
    upload: ZMODE === 'upload' ? { sales: ZUP.sales ? ZUP.sales.rows : [], purchases: ZUP.purchases ? ZUP.purchases.rows : [] } : null };
}
// شاشة المستندات المرفوضة: تعديل الحقول أو حذف الصف ثم إعادة التحقق
const PROB_FORMS = { ZVTF1_SALES: ['sales', 'المبيعات'], ZVTF1_PURCHASES: ['purchases', 'المشتريات'] };
const FL = (f) => (window.FIELD_LABELS && window.FIELD_LABELS[f]) || f;
// حقول مرمّزة تظهر قائمة بالعربية (القيمة المخزّنة تبقى الكود)
function probInput(f, v) {
  const m = window.CODE_LABELS && window.CODE_LABELS[f];
  if (!m) return '<input data-f="' + esc(f) + '" value="' + esc(v) + '">';
  let opts = Object.keys(m).filter((c) => c !== '9.1').map((c) => '<option value="' + esc(c) + '"' + (String(v) === c ? ' selected' : '') + '>' + esc(m[c]) + '</option>').join('');
  if (v !== '' && !(String(v) in m)) opts = '<option value="' + esc(v) + '" selected>' + esc(v) + '</option>' + opts;
  return '<select data-f="' + esc(f) + '">' + opts + '</select>';
}
function renderProblems(msgs) {
  const rowMsgs = {}, general = [];
  msgs.forEach((m) => {
    const pf = PROB_FORMS[m.formId];
    if (pf && m.line > 0 && ZUP[pf[0]] && ZUP[pf[0]].rows[m.line - 1]) { (rowMsgs[m.formId + '|' + m.line] = rowMsgs[m.formId + '|' + m.line] || []).push(m); }
    else general.push(m);
  });
  let h = '<div class="warn"><b>المنظومة ترفض التحقق — لم يُحفظ شيء.</b> عدّل المستندات المعروضة أو احذفها ثم اضغط "تحضير ومعاينة" من جديد.</div>';
  // الأخطاء العامة (غير المربوطة بصف قابل للتعديل): مفصولة مبيعات / مشتريات / أخرى، كل مجموعة بتمرير رأسي
  const gl = { ZVTF1_SALES: [], ZVTF1_PURCHASES: [], other: [] };
  general.forEach((m) => (gl[m.formId in gl ? m.formId : 'other']).push(m));
  [['ZVTF1_SALES', 'أخطاء المبيعات'], ['ZVTF1_PURCHASES', 'أخطاء المشتريات'], ['other', 'أخطاء أخرى']].forEach((g) => {
    if (!gl[g[0]].length) return;
    h += '<div class="probgrp"><h4>' + g[1] + ' — ' + gl[g[0]].length + '</h4><div class="warn probscroll">' + gl[g[0]].map((m) => esc(m.text) + (m.field ? ' [' + esc(FL(m.field)) + ']' : '') + (m.line ? ' — سطر ' + m.line : '')).join('<hr class="ph">') + '</div></div>';
  });
  const grp = { sales: '', purchases: '' }, cnt = { sales: 0, purchases: 0 };
  Object.keys(rowMsgs).sort((a, b) => Number(a.split('|')[1]) - Number(b.split('|')[1])).forEach((k) => {
    const [fid, line] = k.split('|'); const [key, label] = PROB_FORMS[fid]; const row = ZUP[key].rows[line - 1];
    cnt[key]++;
    grp[key] += '<div class="probrow" data-key="' + key + '" data-line="' + line + '"><div><b>' + label + ' — صف ' + line + ' (فاتورة ' + esc(row.INVNUM) + ' / ' + esc(row.DOC_TIN_NUM) + '):</b> ' +
      rowMsgs[k].map((m) => esc(m.text) + (m.field ? ' <code>' + esc(FL(m.field)) + '</code>' : '')).join(' — ') + ' <button class="sec pdel" type="button">حذف هذا الصف</button></div><div class="pgrid">' +
      Object.keys(row).map((f) => '<label' + (rowMsgs[k].some((m) => m.field === f) ? ' class="bad"' : '') + '>' + esc(FL(f)) + probInput(f, row[f]) + '</label>').join('') + '</div></div>';
  });
  [['sales', 'المبيعات'], ['purchases', 'المشتريات']].forEach((p) => {
    if (!cnt[p[0]]) return;
    // تقسيم كل 10 مستندات في صفحة
    const parts = grp[p[0]].split('<div class="probrow"').slice(1).map((x) => '<div class="probrow"' + x);
    const pages = []; for (let i = 0; i < parts.length; i += 10) pages.push(parts.slice(i, i + 10));
    h += '<div class="probgrp" data-grp="' + p[0] + '"><h4>' + p[1] + ' — ' + cnt[p[0]] + ' مستند به أخطاء</h4>';
    if (pages.length > 1) h += '<div class="ppager">' + pages.map((_, i) => '<button type="button" class="sec pg' + (i ? '' : ' on') + '" data-pg="' + i + '">' + (i * 10 + 1) + '–' + Math.min((i + 1) * 10, parts.length) + '</button>').join('') + '</div>';
    h += '<div class="probscroll">' + pages.map((pg, i) => '<div class="ppage" data-pg="' + i + '"' + (i ? ' style="display:none"' : '') + '>' + pg.join('') + '</div>').join('') + '</div></div>';
  });
  $('zProb').innerHTML = h;
  syncAllSch();
}
$('zProb').addEventListener('click', (e) => {
  const b = e.target.closest('.pg'); if (!b) return;
  const g = b.closest('.probgrp');
  g.querySelectorAll('.pg').forEach((x) => x.classList.toggle('on', x === b));
  g.querySelectorAll('.ppage').forEach((x) => { x.style.display = x.dataset.pg === b.dataset.pg ? '' : 'none'; });
  g.querySelector('.probscroll').scrollTop = 0;
});
// نوع الضريبة ↔ نوع سلع الجدول: سلع عامة = "لا يوجد" وبلا تعديل، سلع جدول = اختيار جدول أول/ثان
function syncSch(d, fromUser) {
  const t = d.querySelector('[data-f="TAX_TYP"]'), s = d.querySelector('[data-f="TYP_SCH"]'); if (!t || !s) return;
  const row = ZUP[d.dataset.key].rows[d.dataset.line - 1];
  const gen = String(t.value) !== '2';
  Array.from(s.options).forEach((op) => { op.hidden = gen ? op.value !== '0' : op.value === '0'; op.disabled = op.hidden; });
  if (gen) { s.value = '0'; row.TYP_SCH = '0'; }
  else if (s.value !== '1' && s.value !== '2') { s.value = '1'; row.TYP_SCH = '1'; }
  s.disabled = gen;
}
function syncAllSch() { document.querySelectorAll('#zProb .probrow').forEach((d) => syncSch(d)); }
$('zProb').addEventListener('input', (e) => {
  const inp = e.target.closest('input[data-f],select[data-f]'); if (!inp) return;
  const d = inp.closest('.probrow'); ZUP[d.dataset.key].rows[d.dataset.line - 1][inp.dataset.f] = inp.value;
  if (inp.dataset.f === 'TAX_TYP') syncSch(d, true);
});
$('zProb').addEventListener('click', (e) => {
  const b = e.target.closest('.pdel'); if (!b) return;
  const d = b.closest('.probrow');
  if (!confirm('حذف هذا الصف من الملف المرفوع؟ (يُعاد ترقيم الصفوف، أعد التحقق بعدها)')) return;
  ZUP[d.dataset.key].rows.splice(d.dataset.line - 1, 1);
  d.remove(); zUpRender(true);
});
let ZDEBUG = null;
let ZUP = { sales: null, purchases: null };
const fmt2 = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function zUpReset() {
  ZUP = { sales: null, purchases: null };
  $('zFileS').value = ''; $('zFileP').value = ''; $('zUpSum').innerHTML = ''; $('zUpClear').style.display = 'none'; $('zProb').innerHTML = '';
}
function zUpRender(keepProb) {
  const V = window.VTFSubmit; let h = '';
  [['sales', 'حساب المبيعات', ''], ['purchases', 'حساب المشتريات', 'p']].forEach(([k, t, cls]) => {
    const u = ZUP[k]; if (!u) return;
    const m = V.uploadSummary(u.rows);
    const tile = (l, v) => '<div class="tile"><div class="l">' + l + '</div><div class="v">' + v + '</div></div>';
    h += '<div class="upcard ' + cls + '"><h4>' + t + '</h4><div class="tiles">' + tile('الفواتير', m.invoices) + tile('الصفوف', m.rows) +
      tile('القيمة', fmt2(m.net)) + tile('الضريبة', fmt2(m.tax)) + tile('الإجمالي', fmt2(m.total)) + '</div></div>';
  });
  h = h ? '<div class="upgrid">' + h + '</div>' : '';
  $('zUpSum').innerHTML = h;
  $('zUpClear').style.display = (ZUP.sales || ZUP.purchases) ? '' : 'none';
  zSync();
  if (!keepProb) $('zProb').innerHTML = '';
}
async function zReadCsv(inp, key, kind) {
  const f = inp.files[0]; ZUP[key] = null; $('zErr').textContent = '';
  if (f) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer());
      const parsed = window.VTFSubmit.parseCsv(text);
      const errs = window.VTFSubmit.checkUpload(kind, parsed);
      if (!errs.length) window.VTFSubmit.normalizeCodes(kind, parsed).forEach((m) => errs.push(m));
      if (errs.length) { $('zErr').textContent = f.name + ': ' + errs.join(' '); inp.value = ''; }
      else ZUP[key] = parsed;
    } catch (e) { $('zErr').textContent = f.name + ': الملف ليس بترميز UTF-8.'; inp.value = ''; }
  }
  zUpRender();
}
$('zFileS').onchange = () => zReadCsv($('zFileS'), 'sales', 'S');
$('zFileP').onchange = () => zReadCsv($('zFileP'), 'purchases', 'P');
$('zUpClear').onclick = () => { zUpReset(); zSync(); };
function fillKinds() {
  if (ZMODE === 'zero') { $('zKind').innerHTML = '<option value="ZERO">صفري</option>'; return; }
  if (!KINDS_UP[$('zTP').value]) { $('zKind').innerHTML = ''; return; }
  $('zKind').innerHTML = KINDS_UP[$('zTP').value].map((k) => '<option value="' + k[0] + '">' + k[1] + '</option>').join('');
}
$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('button.zero, button.up');
  if (!b) return;
  ZROW = DATA && DATA.rows.find((r) => r.key === b.dataset.key);
  if (!ZROW) return;
  ZMODE = b.classList.contains('up') ? 'upload' : 'zero';
  $('zTitle').textContent = ZMODE === 'zero' ? 'تقديم صفري' : 'تقديم برفع المستندات';
  $('zUpBox').style.display = ZMODE === 'upload' ? 'grid' : 'none';
  zUpReset(); ZDM = ''; ZREPL = ''; ZAPP = false;
  if (ZMODE === 'upload') {
    $('zTP').value = ''; $('zKind').innerHTML = ''; $('zPrepare').disabled = true;
    const raw0 = ZROW.raw || {};
    send({ type: 'DRAFT', step: 'detect', params: { accountId: ZROW.accountId || (DATA && DATA.accountId) || '', typeId: SUBMIT_TYPE[ZROW.typeId] || '',
      revenueType: raw0.RevenueType || ZROW.revenueType, periodId: raw0.PeriodID || ZROW.periodId } }).then((r) => {
      if (ZMODE !== 'upload') return;
      if (!r || !r.ok) { $('zErr').textContent = (r && r.error) || 'تعذّر تحديد نوع الممول.'; return; }
      $('zTP').value = r.tpType === 'T' ? 'table' : 'general'; fillKinds(); $('zPrepare').disabled = false;
    });
  } else { $('zPrepare').disabled = false; }
  fillKinds();
  $('zPeriod').textContent = (ZROW.period || '') + ' (' + ZROW.start + ' → ' + ZROW.end + ')';
  $('zDate').value = today8();
  ['zName', 'zNid', 'zPass', 'zAuth'].forEach((id) => { $(id).value = ''; });
  $('zRole').value = '1';   // مالك
  $('zIdType').value = '1'; // البطاقة القومية
  $('zErr').textContent = '';
  zSync();
  $('dlgZero').showModal();
});
['zRole', 'zIdType'].forEach((id) => { $(id).onchange = zSync; });
['zName', 'zNid', 'zPass', 'zAuth'].forEach((id) => { $(id).oninput = zSync; });
$('zClose').onclick = () => $('dlgZero').close();

// نافذة اختيار: إضافة المستندات إلى المسودة الموجودة أو استبدال بياناتها
function askDraftMode(id) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog'); d.style.cssText = 'border:1px solid #cfd8dc;border-radius:10px;padding:16px;max-width:420px;direction:rtl;font-family:inherit';
    d.innerHTML = '<div style="font-weight:700;margin-bottom:8px">يوجد مسودة لنفس الفترة <span dir="ltr">' + esc(id) + '</span></div><div style="font-size:13px;margin-bottom:12px">ماذا تريد أن تفعل بالمستندات المرفوعة؟</div>' +
      '<div style="display:grid;gap:8px"><button type="button" data-m="append">إضافة المستندات إلى مستندات المسودة</button><button type="button" class="sec" data-m="replace">استبدال بيانات المسودة بالمرفوع</button><button type="button" class="sec" data-m="">إلغاء</button></div>';
    d.onclick = (e) => { const b = e.target.closest('button[data-m]'); if (!b) return; d.close(); d.remove(); resolve(b.dataset.m); };
    d.oncancel = () => { d.remove(); resolve(''); };
    document.body.appendChild(d); d.showModal();
  });
}
$('zPrepare').onclick = async () => {
  $('zErr').textContent = ''; $('zPrev').innerHTML = '';
  $('zProb').innerHTML = ''; $('zSend').style.display = 'none';
  if (ZMODE === 'upload' && !ZUP.sales && !ZUP.purchases) { $('zErr').textContent = 'ارفع ملف المبيعات و/أو المشتريات أولًا.'; return; }
  $('zPrepare').disabled = true; $('zPrepare').textContent = 'جارٍ التحضير…';
  const zp = zParams();
  if (ZMODE === 'upload') { zp.checkExisting = true; zp.draftMode = ZDM || ''; }
  let res = await send({ type: 'DRAFT', step: 'prepare', params: zp });
  if (res && res.needChoice) {
    const ch = await askDraftMode(res.existingDraft);
    if (!ch) { $('zPrepare').disabled = false; $('zPrepare').textContent = 'تحضير ومعاينة'; return; }
    ZDM = ch; zp.draftMode = ch;
    res = await send({ type: 'DRAFT', step: 'prepare', params: zp });
  }
  ZREPL = (res && res.replaceId) || ''; ZAPP = !!(res && res.appended);
  $('zPrepare').disabled = false; $('zPrepare').textContent = 'تحضير ومعاينة';
  if (!res || !res.ok) {
    $('zErr').textContent = (res && res.error) || 'تعذّر التحضير.';
    if (res && res.debug) { ZDEBUG = res.debug; $('zDebug').style.display = ''; }
    if (res && res.messages) renderProblems(res.messages);
    return;
  }
  ZTOKEN = res.token; ZEXIST = ZDM ? [] : (res.existing || []).filter((x) => !x.statusId || x.statusId === 'DRAFT');
  ZDEBUG = res.debug || null; $('zDebug').style.display = ZDEBUG ? '' : 'none';
  const s = res.summary;
  const chip = (l, v) => '<span class="chip">' + l + '<b>' + esc(v) + '</b></span>';
  let kindTxt = $('zKind').selectedOptions[0].textContent;
  if (/صفري/.test(kindTxt) && (ZMODE !== 'zero' || (s.nonZero && s.nonZero.length))) kindTxt = 'ض.ق.م';   // الصفري = بلا مبيعات ومشتريات فقط
  let html = '<div class="chips" style="margin:8px 0">' + chip('الفترة الضريبية', s.periodFrom + ' → ' + s.periodTo) + chip('نوع الممول', s.taxpayerType) +
    chip('نوع الإقرار', kindTxt) + '</div>';
  if (!res.taxB64) html += '<div class="okbox">رصيد دائن مرحّل: ' + esc(s.carriedCredit) + ' — المستحق: ' + esc(s.due) + '</div>';
  if (s.nonZero && s.nonZero.length) html += '<div class="warn"><b>تنبيه:</b> قيم غير صفرية في الإقرار: ' + esc(s.nonZero.join('، ')) + '</div>';
  if (res.existing && res.existing.length) html += '<div class="warn"><b>تنبيه:</b> يوجد ' + res.existing.length + ' إقرار/مسودة لنفس الفترة: ' + esc(res.existing.map((x) => x.id + (x.status ? ' (' + x.status + ')' : '')).join('، ')) + '</div>';
  if (ZMODE === 'upload') html += '<div class="warn"><b>تنبيه:</b> أرقام الملخص هنا من تحقق الإضافة وقد تختلف عن صفحة الإقرار (خصوصًا مبيعات الجدول). المرجع هو ما تعرضه صفحة الإقرار في الموقع بعد الضغط على "تحقق" داخل المسودة.</div>';
  $('zPrev').innerHTML = html;
  $('zSave').style.display = '';
  $('zSend').style.display = '';
  if (res.taxB64) {
    try { $('zTax').innerHTML = await renderXlsx(res.taxB64); $('zTaxBox').style.display = 'block'; }
    catch (e) { $('zErr').textContent = 'تعذّر عرض ملخص الضريبة: ' + e.message; }
  } else if (res.taxError) { $('zErr').textContent = 'تعذّر بناء ملخص الضريبة: ' + res.taxError; }
};

$('zSave').onclick = async () => {
  if (!ZTOKEN) return;
  const edit = ZMODE === 'edit';
  let replaceId = ZREPL || '';
  if (!edit && ZAPP) { if (!confirm('ستُضاف المستندات المرفوعة إلى مسودة الإقرار الموجودة وتُحدَّث (تبقى مسودة بلا تسليم). متابعة؟')) return; }
  else if (replaceId) { if (!confirm('سيتم استبدال بيانات المسودة ' + replaceId + ' بالمرفوع (تبقى مسودة بلا تسليم). متابعة؟')) return; }
  else if (!edit && ZEXIST && ZEXIST.length) {
    replaceId = ZEXIST[0].id;
    if (!confirm('يوجد مسودة لنفس الفترة برقم ' + replaceId + '.\nهل تريد تحديث بياناتها بالبيانات الجديدة (تبقى مسودة بلا تسليم)؟\nإلغاء = لن يُحفظ شيء.')) return;
  } else
  if (!confirm(edit ? 'سيُحدَّث الإقرار المسودة في المنظومة بهذه البيانات (يبقى مسودة بدون تسليم). متابعة؟' : 'سيُحفظ الإقرار كمسودة في المنظومة (بدون تسليم). متابعة؟')) return;
  $('zSave').disabled = true;
  let res = await send({ type: 'DRAFT', step: 'save', token: ZTOKEN, replaceId: replaceId });
  if (res && !res.ok && res.existingDraft && confirm('يوجد مسودة لنفس الفترة برقم ' + res.existingDraft + '.\nهل تريد تحديث بياناتها بالبيانات الجديدة (تبقى مسودة بلا تسليم)؟')) {
    res = await send({ type: 'DRAFT', step: 'save', token: ZTOKEN, replaceId: res.existingDraft });
  }
  $('zSave').disabled = false;
  if (!res || !res.ok) {
    $('zErr').textContent = (res && res.error) || 'تعذّر حفظ المسودة.';
    if (/يوجد مسودة|مسودة لفترة/.test($('zErr').textContent)) $('zErr').textContent += ' — لتعديل المسودة الموجودة افتحها من "قائمة النماذج" بزر "تقديم".';
    if (!edit) { ZTOKEN = ''; $('zSave').style.display = 'none'; }
    return;
  }
  afterChange(); // تحديث كل القوائم وإعادة تحميل صفحة المنظومة
  if (edit || res.replaced || res.updated) {
    $('zPrev').innerHTML += '<div class="okbox">تم تحديث المسودة <b dir="ltr">' + esc(res.bundleId) + '</b> (ما زالت مسودة، لم يُسلَّم شيء).</div>';
    ZDRAFT = res.bundleId; $('zPdf').style.display = '';
    if (!edit) { ZTOKEN = ''; $('zSave').style.display = 'none'; }
    return;
  }
  ZTOKEN = '';
  $('zSave').style.display = 'none';
  $('zPrev').innerHTML = '<div class="okbox">تم حفظ المسودة. رقم الإقرار: <b dir="ltr">' + esc(res.bundleId) + '</b><br>راجعها من الموقع (قائمة النماذج → مسودة). لم يتم تسليم أي شيء.</div>';
  ZDRAFT = res.bundleId;
  if (res.debug) ZDEBUG = res.debug;
  if (res.taxB64After) {
    try {
      $('zTax').innerHTML = await renderXlsx(res.taxB64After); $('zTaxBox').style.display = 'block';
      $('zPrev').innerHTML += '<div class="okbox">الملخص أدناه أُعيد حسابه بعد الحفظ بمعرّف الإقرار (كما تفعل صفحة الإقرار).</div>';
    } catch (e) { $('zErr').textContent = 'تعذّر عرض الملخص بعد الحفظ: ' + e.message; }
  } else if (res.afterError || res.taxErrorAfter) { $('zErr').textContent = 'تعذّر التحقق بعد الحفظ: ' + (res.afterError || res.taxErrorAfter); }
  $('zPdf').style.display = res.bundleId ? '' : 'none';
};

// بعد كل حفظ مسودة أو إرسال: نحدّث القوائم من الموقع ونعيد تحميل صفحة المنظومة ثم نعيد رسم القائمة
async function afterChange() {
  try { await send({ type: 'REFRESH_ALL' }); } catch (e) { /* ignore */ }
  try { DATA = await send({ type: 'GET_OBLIG' }); fillTypeFilter(); render(); } catch (e) { /* ignore */ }
  try { send({ type: 'RELOAD_PORTAL' }); } catch (e) { /* ignore */ }
}

// إرسال (تسليم نهائي) — لمسودة موجودة فقط، بعد تأكيد صريح
$('zSend').onclick = async () => {
  if (!ZTOKEN) return;
  const isEdit = ZMODE === 'edit';
  const id = isEdit ? ZLOAD.bundle.bundleId : '';
  const what = isEdit ? 'الإقرار رقم ' + id : 'الإقرار (سيُحفظ كمسودة أولًا ثم يُرسل)';
  if (!confirm('تنبيه: هذا تسليم نهائي ' + (isEdit ? 'للإقرار رقم ' + id : 'للإقرار') + ' إلى مصلحة الضرائب وقد لا يمكن التراجع عنه.' + (isEdit ? '' : '\nسيتم حفظ المسودة ثم إرسالها مباشرة.') + '\nهل راجعت المستندات والملخص وتريد المتابعة؟')) return;
  if (!confirm('تأكيد أخير: إرسال ' + what + ' الآن؟')) return;
  $('zSend').disabled = true;
  const res = await send(isEdit ? { type: 'DRAFT', step: 'send', token: ZTOKEN, status: 'SUBMITTED' } : { type: 'DRAFT', step: 'saveSend', token: ZTOKEN, status: 'SUBMITTED', replaceId: ZREPL || '' });
  $('zSend').disabled = false;
  if (!res || !res.ok) { $('zErr').textContent = (res && res.error) || 'تعذّر الإرسال.'; return; }
  ZTOKEN = ''; $('zSend').style.display = 'none'; $('zSave').style.display = 'none';
  afterChange();
  $('zPrev').innerHTML = '<div class="okbox"><b>تم إرسال الطلب.</b> رقم الإقرار: <b dir="ltr">' + esc(res.bundleId) + '</b><br>تأكد من حالته في "قائمة النماذج" (حدّث القائمة).</div>';
};

$('zDebug').onclick = () => {
  if (!ZDEBUG) return;
  const blob = new Blob([JSON.stringify(ZDEBUG)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'vtf1-debug.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
};
function mmyyyy(iso) { const m = /^(\d{4})-(\d{2})/.exec(iso || ''); return m ? m[2] + '-' + m[1] : ''; }
$('zPdf').onclick = async () => {
  if (!ZDRAFT) return;
  $('zPdf').disabled = true;
  const res = await send({ type: 'DOWNLOAD_PDF', id: ZDRAFT, name: 'قيمة مضافة مسودة ' + mmyyyy(ZROW && ZROW.start) });
  $('zPdf').disabled = false;
  if (!res || !res.ok) $('zErr').textContent = (res && res.error) || 'تعذّر تنزيل PDF.';
};

// عرض أول ورقة من ملف xlsx (ملخص الضريبة) كجدول HTML داخل النافذة
async function renderXlsx(b64) {
  const zip = await JSZip.loadAsync(b64, { base64: true });
  const names = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort();
  if (!names.length) throw new Error('لا توجد ورقة في الملف');
  const dp = new DOMParser();
  let ss = [];
  if (zip.file('xl/sharedStrings.xml')) {
    const x = dp.parseFromString(await zip.file('xl/sharedStrings.xml').async('string'), 'application/xml');
    ss = Array.from(x.getElementsByTagName('si')).map((si) => Array.from(si.getElementsByTagName('t')).map((t) => t.textContent).join(''));
  }
  const doc = dp.parseFromString(await zip.file(names[0]).async('string'), 'application/xml');
  const colNo = (ref) => { const l = /^[A-Z]+/.exec(ref)[0]; let n = 0; for (const ch of l) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const rows = [];
  let maxC = 0;
  Array.from(doc.getElementsByTagName('row')).forEach((r) => {
    if (r.getAttribute('hidden') === '1') return;
    const cells = {};
    Array.from(r.getElementsByTagName('c')).forEach((c) => {
      const t = c.getAttribute('t');
      let v = '';
      if (t === 'inlineStr') v = Array.from(c.getElementsByTagName('t')).map((x) => x.textContent).join('');
      else {
        const ve = c.getElementsByTagName('v')[0];
        v = ve ? ve.textContent : '';
        if (t === 's') v = ss[Number(v)] || '';
      }
      if (v === '') return;
      const n = colNo(c.getAttribute('r'));
      const isNum = t !== 's' && t !== 'inlineStr' && t !== 'str' && /^-?\d+(\.\d+)?(E[+-]?\d+)?$/i.test(v);
      cells[n] = { v: isNum ? Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v, num: isNum };
      if (n > maxC) maxC = n;
    });
    if (Object.keys(cells).length) rows.push(cells);
  });
  return dashHtml(rows);
}

// فتح مسودة موجودة للتعديل والإرسال (من قائمة النماذج)
async function openDraft(id, acc, start, end) {
  ZMODE = 'edit'; ZLOAD = null; ZROW = { draft: true, accountId: acc, typeId: 'VTF1', start: start || '', end: end || '', period: '' };
  $('zTitle').textContent = 'تعديل وتقديم المسودة ' + id;
  $('zUpBox').style.display = 'grid'; zUpReset(); fillKinds();
  $('zPeriod').textContent = 'جارٍ تحميل المسودة…'; $('zPrepare').disabled = true; $('zErr').textContent = '';
  $('zKind').innerHTML = ''; $('zTP').value = '';
  $('dlgZero').showModal();
  const r = await send({ type: 'DRAFT', step: 'load', params: { bundleId: id } });
  if (!r || !r.ok) { $('zPeriod').textContent = ''; $('zErr').textContent = (r && r.error) || 'تعذّر تحميل المسودة.'; return; }
  ZLOAD = r;
  const sd = (v) => (v && /^\d{8}$/.test(v) ? v.slice(0, 4) + '-' + v.slice(4, 6) + '-' + v.slice(6) : '');
  $('zPeriod').textContent = 'إقرار ' + id + ' — فترة ' + r.bundle.periodId + ' (' + sd(r.periodFrom) + ' → ' + sd(r.periodTo) + ')';
  $('zTP').value = r.tpType === 'T' ? 'table' : 'general';
  const kinds = [['ZERO', 'صفري']].concat(KINDS_UP.general, KINDS_UP.table);
  const k = kinds.find((x) => x[0] === r.kind);
  $('zKind').innerHTML = '<option value="' + esc(r.kind) + '">' + esc(k ? k[1] : 'غير معروف') + '</option>';
  if (!r.kind) { $('zErr').textContent = 'نوع الإقرار (A_215/A_258) غير معروف في المسودة؛ لا يمكن تعديلها من هنا.'; return; }
  $('zRole').value = r.sign.role || '1'; $('zName').value = r.sign.name || ''; $('zIdType').value = r.sign.idType || '1';
  $('zNid').value = r.sign.nid || ''; $('zPass').value = r.sign.passport || ''; $('zAuth').value = r.sign.authNo || '';
  $('zDate').value = sd(r.sign.date) || today8();
  ZUP.sales = r.sales.length ? { rows: r.sales } : null; ZUP.purchases = r.purchases.length ? { rows: r.purchases } : null;
  zUpRender();
  $('zUpSum').innerHTML += '<div class="warn">هذه المستندات محمّلة من المسودة. رفع ملف جديد يستبدل الجهة نفسها (مبيعات/مشتريات)، وزر الحذف يفرّغ الجهتين.</div>';
  $('zPrepare').disabled = false;
}

(async function init() {
  DATA = await send({ type: 'GET_OBLIG' });
  fillTypeFilter();
  render();
  refresh('');   // كل فتح للصفحة يجلب أحدث بيانات من الموقع (المخزَّن يظهر أولًا)
  const q = new URLSearchParams(location.search);
  if (q.get('draft')) openDraft(q.get('draft'), q.get('acc') || (DATA && DATA.accountId) || '', q.get('from'), q.get('to'));
})();

// ===== لوحة ملخص الضريبة (بدل جدول Excel الأفقي) =====
const dnum = (c) => (c && c.num ? Number(String(c.v).replace(/,/g, '')) : NaN);
function dashHtml(rows) {
  const dense = rows.map((r) => { const m = Math.max.apply(null, Object.keys(r).map(Number)); const a = []; for (let i = 1; i <= m; i++) a.push(r[i] || null); return a; });
  const txt = (c) => (c ? String(c.v).replace(/ضريبة القيمة المضافة/g, 'ض.ق.م') : '');
  let title = '', meta = [], secs = [], cur = null;
  dense.forEach((r, i) => {
    const filled = r.filter(Boolean);
    const next = dense[i + 1] && dense[i + 1].filter(Boolean);
    const singleTitle = filled.length === 1 && r[0] && !r[0].num && !(next && next.length === 1 && next[0].num);
    if (i === 0) { title = txt(r[0]); return; }
    if (!cur && filled.length === 2 && /:$/.test(txt(r[0]))) { if (false) meta.push([txt(r[0]).replace(/:$/, ''), txt(r[1])]); return; }
    if (singleTitle) { cur = { t: txt(r[0]), rows: [] }; secs.push(cur); return; }
    if (cur) cur.rows.push(r);
  });
  const kcls = (n) => (isNaN(n) ? '' : n < 0 ? ' neg' : n === 0 ? ' zero' : '');
  let h = '<div class="dash">';
  if (meta.length) h += '<div class="chips">' + meta.map((m) => '<span class="chip">' + esc(m[0]) + '<b>' + esc(m[1]) + '</b></span>').join('') + '</div>';
  // بطاقات الملخص أولًا
  const rank = (t) => (/مدخلات/.test(t) ? 2 : /الجدول/.test(t) ? 0 : /ق\.م|القيمة المضافة/.test(t) ? 1 : 3);
  secs = secs.map((x, i) => [x, i]).sort((a, b) => rank(a[0].t) - rank(b[0].t) || a[1] - b[1]).map((x) => x[0]);
  const sums = secs.filter((s) => /^ملخص/.test(s.t));
  let kp = '';
  sums.forEach((s) => {
    const r = s.rows;
    if (r.length >= 2 && r[0].filter(Boolean).length > 1) {
      const labels = r[0], vals = r[1]; const last = labels.length - 1;
      labels.forEach((l, j) => { if (!l) return; const n = dnum(vals[j]);
        kp += '<div class="kpi c' + (2 + (j % 3)) + (j === last ? ' main' : '') + kcls(n) + '"><div class="l">' + esc(txt(l)) + '</div><div class="v">' + esc(txt(vals[j]) || '0.00') + '</div></div>'; });
    } else if (r.length >= 2) {
      const n = dnum(r[1][0]);
      kp += '<div class="kpi c3' + kcls(n) + '"><div class="l">' + esc(txt(r[0][0])) + '</div><div class="v">' + esc(txt(r[1][0]) || '0.00') + '</div></div>';
    }
  });
  // شريط المركز الضريبي: ضريبة الجدول + الرصيد الدائن السابق + ضريبة القيمة المضافة (دفع/خصم) + الإجمالي المطلوب سداده
  const vs = sums.find((s) => /ق\.م|القيمة المضافة/.test(s.t)), ts = sums.find((s) => /الجدول/.test(s.t));
  const vv = vs && vs.rows[1], tv = ts && ts.rows[1] && ts.rows[1][0];
  if (vv && vv.length >= 5) {
    const tbl = tv ? dnum(tv) || 0 : 0, prev = dnum(vv[3]) || 0, pay = dnum(vv[4]) || 0;
    const fm = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const payTxt = pay > 0 ? 'ض.ق.م مستحقة السداد (بعد خصم الرصيد الدائن)' : 'رصيد دائن يُرحَّل للفترة التالية (ض.ق.م)';
    h += '<div class="pos"><div class="pi"><span>ضريبة الجدول واجبة الأداء</span><b>' + fm(tbl) + '</b></div>' +
      '<div class="pi"><span>الرصيد الدائن السابق (ض.ق.م)</span><b>' + fm(prev) + '</b></div>' +
      '<div class="pi tot"><span>' + payTxt + '</span><b>' + fm(Math.abs(pay)) + '</b></div></div>';
  }
  if (kp) h += '<div class="kpis">' + kp + '</div>';
  // باقي الأقسام جداول عريضة بلا تمرير أفقي
  let k = 0;
  secs.filter((s) => !/^ملخص/.test(s.t)).forEach((s) => {
    k++;
    const tbl = s.rows.filter((r) => r.filter(Boolean).length > 2);
    const foot = s.rows.filter((r) => r.filter(Boolean).length === 2);
    if (!tbl.length && !foot.length) return;
    h += '<div class="card s' + (((k - 1) % 4) + 1) + '"><h3>' + esc(s.t) + '</h3>';
    if (tbl.length) {
      const cols = Math.max.apply(null, tbl.map((r) => r.length));
      const cell = (c, tag, extra) => { const n = dnum(c); const cl = c && c.num ? (n === 0 ? ' class="z"' : n < 0 ? ' class="ng"' : '') : ''; return '<' + tag + cl + '>' + esc(c ? txt(c) : '') + '</' + tag + '>'; };
      h += '<table class="dt"><thead><tr>' + Array.from({ length: cols }, (_, j) => cell(tbl[0][j], 'th')).join('') + '</tr></thead><tbody>' +
        tbl.slice(1).map((r) => '<tr' + (/^الإجمالي/.test(txt(r[0])) ? ' class="tot"' : '') + '>' + Array.from({ length: cols }, (_, j) => cell(r[j], 'td')).join('') + '</tr>').join('') + '</tbody></table>';
    }
    foot.forEach((r) => { h += '<div class="foot"><span>' + esc(txt(r[0]).replace(/:$/, '')) + '</span><span class="num">' + esc(txt(r[1])) + '</span></div>'; });
    h += '</div>';
  });
  return h + '</div>';
}

// أي تحديث للقائمة في الخلفية (بعد حفظ/إرسال/دخول) ينعكس مباشرة على الصفحة المفتوحة
try { chrome.storage.onChanged.addListener((ch) => { if (ch.vtf1_oblig) { send({ type: 'GET_OBLIG' }).then((d) => { if (d) { DATA = d; try { fillTypeFilter(); } catch (e) { /* ignore */ } render(); } }); } }); } catch (e) { /* ignore */ }
