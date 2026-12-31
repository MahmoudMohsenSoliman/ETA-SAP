const $ = (id) => document.getElementById(id);
const CATS = ['قيمة مضافة', 'دخل', 'خصم وتحصيل', 'مرتبات', 'أخرى'];
// تعريف «مقدَّم» وتوحيد الحالة في vatsum.js (مشترك مع الملف المجمّع والصفحة الرئيسية)
const normStatus = VATSum.normStatus;
const isSubmitted = VATSum.statusSubmitted;
const ORIG_CATS = new Set(['قيمة مضافة', 'دخل']);
let DATA = null; // {rows, raw, fetchedAt, ...}
let NUMS = {};    // رقم الإقرار ضمن الفترة: 0 = أصلي، 1 = معدل 1، 2 = معدل 2 ...

function send(msg) {
  return new Promise((resolve) => {
    try { chrome.runtime.sendMessage(msg, (r) => resolve(r)); } catch (e) { resolve(null); }
  });
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// حدود الفلتر الشهري: من أول يوم في "من" إلى آخر يوم في "إلى"
function monthStart(v) { return v ? v + '-01' : ''; }
function monthEnd(v) {
  if (!v) return '';
  const [y, m] = v.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return v + '-' + String(last).padStart(2, '0');
}

function visibleRows() {
  if (!DATA) return [];
  const cat = $('fType').value;
  const from = monthStart($('fFrom').value);
  const to = monthEnd($('fTo').value);
  return DATA.rows.filter((r) => {
    if (cat && r.category !== cat) return false;
    if (from || to) {
      if (!r.start || !r.end) return false; // لا فترة محددة → لا تطابق فلتر الفترة
      if (from && r.start < from) return false;
      if (to && r.end > to) return false;
    }
    return true;
  }).sort((a, b) => (b.start || '').localeCompare(a.start || '') || a.id.localeCompare(b.id));
}

// وسم "أصلي" / "معدل": لكل (نوع + فترة) نقارن الإقرارات المقدَّمة؛ أصغر رقم = أصلي والباقي معدل.
function computeOrigTags(rows) {
  const groups = new Map();
  rows.forEach((r) => {
    if (!ORIG_CATS.has(r.category) || !r.start || !r.end) return;
    if (!isSubmitted(r.status)) return;
    const k = [r.category, r.typeId, r.start, r.end].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  const tags = {};
  NUMS = {};
  groups.forEach((list) => {
    list.sort((a, b) => (a.id.length - b.id.length) || a.id.localeCompare(b.id));
    list.forEach((r, i) => { tags[r.id] = i === 0 ? 'orig' : 'amend'; NUMS[r.id] = i; });
  });
  return tags;
}

// اسم الملف: نوع النموذج + الوسم (أصلي/معدل إن وُجد) + الفترة mm-yyyy (أو السنة فقط للفترة السنوية)
function periodLabel(r) {
  if (!r.start) return r.id;
  const y = r.start.slice(0, 4), m = r.start.slice(5, 7);
  if (m === '01' && r.end && r.end.slice(0, 4) === y && r.end.slice(5, 7) === '12') return y;
  return m + '-' + y;
}
function fileNames(rows, TAGS) {
  const names = {}, count = {};
  rows.forEach((r) => {
    const tag = TAGS[r.id] === 'orig' ? 'أصلي' : TAGS[r.id] === 'amend' ? 'معدل ' + NUMS[r.id] : '';
    const n = [r.category, tag, periodLabel(r)].filter(Boolean).join(' ');
    names[r.id] = n; count[n] = (count[n] || 0) + 1;
  });
  rows.forEach((r) => { if (count[names[r.id]] > 1) names[r.id] += ' ' + r.id; }); // تشابه الأسماء: نُلحق رقم النموذج
  return names;
}
let FNAMES = {};
let VISIBLE = [];
let STOP = false, BUSY = false;

function render() {
  FNAMES = DATA ? fileNames(DATA.rows, computeOrigTags(DATA.rows)) : {};
  const TAGS = DATA ? computeOrigTags(DATA.rows) : {};
  const rows = visibleRows();
  const total = DATA ? DATA.rows.length : 0;
  $('rows').innerHTML = rows.map((r) => (
    '<tr>' +
    '<td class="num">' + esc(r.id) + '</td>' +
    '<td class="wrapc"><span class="tag">' + esc(r.category) + '</span> ' +
      (TAGS[r.id] === 'orig' ? '<span class="tag tag-orig">أصلي</span> ' : TAGS[r.id] === 'amend' ? '<span class="tag tag-amend">معدل ' + NUMS[r.id] + '</span> ' : '') +
      esc(r.type) + '</td>' +
    '<td>' + esc(r.period) + '</td>' +
    '<td class="num">' + esc(r.start) + '</td>' +
    '<td class="num">' + esc(r.end) + '</td>' +
    '<td>' + esc(String(r.process || '').replace(/\u0640/g, '')) + '</td>' +
    '<td>' + esc(r.status) + '</td>' +
    '<td class="num">' + esc(r.receipt) + '</td>' +
    '<td>' + (r.typeId === 'VTF1'
      ? '<button class="sec dl-x" data-id="' + esc(r.id) + '">Excel</button> '
      : '<button class="sec" disabled title="غير متاح لهذا النوع بعد">Excel</button> ') +
    '<button class="pdf dl-p" data-id="' + esc(r.id) + '">PDF</button>' +
    (r.typeId === 'VTF1' && r.category === 'قيمة مضافة' && normStatus(r.status).indexOf('مسود') !== -1
      ? ' <button class="sub-d" data-id="' + esc(r.id) + '" data-s="' + esc(r.start) + '" data-e="' + esc(r.end) + '" style="background:#1d4ed8;color:#fff">تقديم</button>' : '') + '</td>' +
    '</tr>'
  )).join('');
  $('empty').style.display = rows.length ? 'none' : 'block';
  VISIBLE = rows;
  bulkCounts();
  if (DATA) {
    const when = DATA.fetchedAt ? new Date(DATA.fetchedAt).toLocaleString('ar-EG') : '';
    const statuses = Array.from(new Set(DATA.rows.map((r) => r.status || '—'))).join('، ');
    $('meta').textContent = 'الظاهر: ' + rows.length + ' من ' + total + ' نموذج — الحالات الموجودة: ' + statuses + ' — آخر تحديث: ' + when;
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
  const res = await send({ type: 'LIST_FORMS', accountId: accountId || '' });
  $('btnRefresh').disabled = false;
  $('btnRefresh').textContent = 'تحديث القائمة من الموقع';
  if (!res || !res.ok) {
    if (res && res.error === 'NO_ACCOUNT') {
      $('accBox').style.display = 'flex';
      $('err').textContent = 'لم أجد رقم الحساب تلقائياً. أدخله أدناه (يظهر في بيانات النماذج باسم AccountID).';
    } else {
      $('err').textContent = (res && res.error) || 'تعذّر الجلب.';
    }
    return;
  }
  $('accBox').style.display = 'none';
  DATA = await send({ type: 'GET_FORMS' });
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
  a.download = 'form-bundles-raw.json';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
};

(async function init() {
  DATA = await send({ type: 'GET_FORMS' });
  fillTypeFilter();
  render();
  refresh('');   // كل فتح للصفحة يجلب أحدث بيانات من الموقع (المخزَّن يظهر أولًا)
})();

$('rows').addEventListener('click', function (e) {
  const b = e.target.closest('.dl-x, .dl-p');
  if (!b || b.disabled) return;
  const isPdf = b.classList.contains('dl-p');
  const old = b.textContent;
  b.disabled = true; b.textContent = '...';
  chrome.runtime.sendMessage({ type: isPdf ? 'DOWNLOAD_PDF' : 'DOWNLOAD_FORM', id: b.dataset.id, name: FNAMES[b.dataset.id] }, function (r) {
    b.disabled = false; b.textContent = old;
    if (!r || !r.ok) { alert((r && r.error) || 'فشل التنزيل'); return; }
    if (r.notes && r.notes.length) alert('تم التنزيل. ملاحظات: ' + r.notes.join(' | '));
  });
});

// ---------- تحميل كل الظاهر: تجميع الملفات في zip واحد (Excel في zip، PDF في zip آخر) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function b64ToBytes(b64) {
  const bin = atob(b64); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
async function saveBlob(blob, fname) {
  const url = URL.createObjectURL(blob);
  let viaApi = false;
  try {
    if (chrome.downloads && chrome.downloads.download) { await chrome.downloads.download({ url: url, filename: fname, saveAs: false }); viaApi = true; }
  } catch (e) { viaApi = false; }
  if (!viaApi) {
    const a = document.createElement('a');
    a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}
const isDraftRow = (r) => String(r.statusId || '').toUpperCase() === 'DRAFT' || normStatus(r.status).indexOf('مسود') !== -1;
function bulkRows() { return $('cDraft').checked ? VISIBLE : VISIBLE.filter((r) => !isDraftRow(r)); }
function bulkCounts() {
  const pool = bulkRows();
  $('btnAllX').textContent = 'تحميل كل الظاهر Excel (' + pool.filter((r) => r.typeId === 'VTF1').length + ')';
  $('btnAllP').textContent = 'تحميل كل الظاهر PDF (' + pool.length + ')';
  const shown = new Set(VISIBLE.map((r) => r.id));
  const n = VATSum.select(DATA ? DATA.rows : [], { all: $('cAll').checked, drafts: $('cDraft').checked }).filter((x) => shown.has(x.r.id)).length;
  $('btnAllC').textContent = 'ملف مجمّع Excel (' + n + ')';
}
$('cDraft').onchange = bulkCounts;
$('cAll').onchange = bulkCounts;
async function bulk(kind) {
  if (BUSY) return;
  const isPdf = kind === 'pdf';
  const pool = bulkRows();
  const drafted = VISIBLE.length - pool.length;
  const items = pool.filter((r) => isPdf || r.typeId === 'VTF1'); // Excel متاح لنماذج VTF1 فقط
  const skipped = pool.length - items.length;
  if (!items.length) { alert('لا توجد نماذج مناسبة ضمن الظاهر.' + (drafted ? ' (المسودات غير محمَّلة: فعّل «تحميل المسودات»)' : '')); return; }
  const what = isPdf ? 'PDF' : 'Excel';
  if (!confirm('سيتم تنزيل ' + items.length + ' ملف ' + what + ' بالتتابع داخل ملف zip واحد' + (skipped ? ' (تخطي ' + skipped + ' نموذج لا يدعم Excel)' : '') + (drafted ? ' (بدون ' + drafted + ' مسودة)' : '') + '. متابعة؟')) return;
  BUSY = true; STOP = false;
  ['btnAllX', 'btnAllP', 'btnAllC', 'btnRefresh'].forEach((id) => { $(id).disabled = true; });
  $('btnStop').style.display = '';
  const zip = new JSZip(), used = {}, failed = [];
  let ok = 0;
  for (let i = 0; i < items.length && !STOP; i++) {
    const r = items[i];
    $('prog').textContent = what + ': ' + (i + 1) + ' / ' + items.length + ' — ' + (FNAMES[r.id] || r.id);
    const res = await send({ type: 'BUILD_FORM', kind: kind, id: r.id });
    if (res && res.ok && res.b64) {
      let base = (FNAMES[r.id] || r.id).replace(/[\\/:*?"<>|]/g, ' '), n = base, k = 2;
      while (used[n]) n = base + ' (' + (k++) + ')';
      used[n] = true;
      zip.file(n + (isPdf ? '.pdf' : '.xlsx'), b64ToBytes(res.b64));
      ok++;
      if (res.notes && res.notes.length) failed.push(r.id + ' (' + n + '): ' + res.notes.join(' | '));
    } else {
      failed.push(r.id + ' (' + (FNAMES[r.id] || '') + '): ' + ((res && res.error) || 'فشل'));
    }
    await sleep(1000);
  }
  if (failed.length || STOP) {
    zip.file('تقرير.txt', (STOP ? 'تم الإيقاف يدويًا قبل اكتمال القائمة.\r\n' : '') + 'ملاحظات/أخطاء:\r\n' + failed.join('\r\n'));
  }
  if (ok) {
    const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    await saveBlob(blob, 'نماذج ' + what + ' ' + new Date().toISOString().slice(0, 10) + '.zip');
  }
  $('prog').textContent = 'اكتمل: ' + ok + ' ملف' + (failed.length ? ' — ' + failed.length + ' ملاحظة/فشل (مذكورة في تقرير.txt داخل الملف)' : '') + (ok ? '' : ' — لم يُنزَّل شيء');
  $('btnStop').style.display = 'none';
  ['btnAllX', 'btnAllP', 'btnAllC', 'btnRefresh'].forEach((id) => { $(id).disabled = false; });
  BUSY = false;
}

// ---------- ملف مجمّع: ملخص الضريبة (شهر + نوع الإقرار) + المبيعات كاملة + المشتريات كاملة ----------
async function consolidated() {
  if (BUSY) return;
  computeOrigTags(DATA ? DATA.rows : []);
  const all = $('cAll').checked, drafts = $('cDraft').checked;
  // الاختيار من كل الإقرارات ثم حصره فيما يظهر بعد الفلاتر (حتى لا يتغير «المعتمد» بسبب الفلتر)
  const shown = new Set(VISIBLE.map((r) => r.id));
  const sel = VATSum.select(DATA ? DATA.rows : [], { all: all, drafts: drafts }).filter((x) => shown.has(x.r.id));
  if (!sel.length) { alert('لا توجد نماذج قيمة مضافة (VTF1) مطابقة ضمن الظاهر.' + (drafts || all ? '' : ' (المسودات غير محمَّلة: فعّل «تحميل المسودات»)')); return; }
  const months = new Set(sel.map((x) => x.month)).size;
  if (!confirm('سيتم إنشاء ملف Excel واحد من ' + sel.length + ' إقرار (' + months + ' شهر): الإجمالي + ملخص الضريبة بالشهور + المبيعات + المشتريات.\n\n' +
    (all ? 'يشمل الأصلي والمعدل والمسودة مع عمود «نوع الإقرار»، والإجماليات من الإصدار المعتمد لكل شهر فقط.'
         : 'آخر إصدار مقدَّم من كل شهر' + (drafts ? '، والمسودة للشهر الذي لا إقرار مقدَّم له.' : ' (بدون مسودات).')) + '\n\nمتابعة؟')) return;
  BUSY = true; STOP = false;
  ['btnAllX', 'btnAllP', 'btnAllC', 'btnRefresh'].forEach((id) => { $(id).disabled = true; });
  $('btnStop').style.display = '';
  const out = [], failed = [];
  for (let i = 0; i < sel.length && !STOP; i++) {
    const x = sel[i], r = x.r;
    $('prog').textContent = 'ملف مجمّع: ' + (i + 1) + ' / ' + sel.length + ' — ' + x.month + ' ' + x.type;
    const res = await send({ type: 'FETCH_PARTS', id: r.id });
    if (res && res.ok) {
      out.push({ ym: x.ym, month: x.month, type: x.type, eff: x.eff, summary: res.summary, sales: res.sales, purch: res.purch });
      if (res.notes && res.notes.length) failed.push(r.id + ': ' + res.notes.join(' | '));
    } else {
      failed.push(r.id + ' (' + x.month + '): ' + ((res && res.error) || 'فشل'));
    }
    await sleep(1000);
  }
  let msg = '';
  if (out.length) {
    $('prog').textContent = 'جارٍ بناء الملف المجمّع…';
    const res = await send({ type: 'BUILD_CONSOLIDATED', items: out, all: all });
    if (res && res.ok) {
      await saveBlob(new Blob([b64ToBytes(res.b64)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'نماذج مجمعة ' + new Date().toISOString().slice(0, 10) + '.xlsx');
      msg = 'اكتمل الملف المجمّع من ' + out.length + ' نموذج';
    } else msg = 'فشل بناء الملف: ' + ((res && res.error) || '');
  } else msg = 'لم يُجلب أي نموذج';
  $('prog').textContent = msg + (failed.length ? ' — ملاحظات: ' + failed.join(' ؛ ') : '');
  $('btnStop').style.display = 'none';
  ['btnAllX', 'btnAllP', 'btnAllC', 'btnRefresh'].forEach((id) => { $(id).disabled = false; });
  BUSY = false;
}
$('btnAllC').onclick = consolidated;
$('btnAllX').onclick = () => bulk('xlsx');
$('btnAllP').onclick = () => bulk('pdf');
$('btnStop').onclick = () => { STOP = true; $('prog').textContent = 'جارٍ الإيقاف بعد الملف الحالي...'; };

// زر "تقديم" لمسودة قيمة مضافة: يفتح نافذة التعديل/الإرسال في صفحة الالتزامات
document.addEventListener('click', (e) => {
  const b = e.target.closest('.sub-d'); if (!b) return;
  const q = new URLSearchParams({ draft: b.dataset.id, acc: (DATA && DATA.accountId) || '', from: b.dataset.s || '', to: b.dataset.e || '' });
  window.open(chrome.runtime.getURL('obligations.html') + '?' + q.toString(), '_blank');
});

// أي تحديث للقائمة في الخلفية (بعد حفظ/إرسال/دخول) ينعكس مباشرة على الصفحة المفتوحة
try { chrome.storage.onChanged.addListener((ch) => { if (ch.vtf1_forms) { send({ type: 'GET_FORMS' }).then((d) => { if (d) { DATA = d; try { fillTypeFilter(); } catch (e) { /* ignore */ } render(); } }); } }); } catch (e) { /* ignore */ }
