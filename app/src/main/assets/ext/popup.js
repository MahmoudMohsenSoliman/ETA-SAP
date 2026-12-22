const $ = (id) => document.getElementById(id);

function send(msg) {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve));
}

async function refresh() {
  const res = await send({ type: 'STATUS' });
  const c = (res && res.counts) || {};
  const sales = c.ZVTF1_SALES || 0;
  const purch = c.ZVTF1_PURCHASES || 0;
  const tax = c.VTF3 || 0;
  const lines = [
    'مبيعات: ' + sales + ' صف | مشتريات: ' + purch + ' صف',
    'ملخص الضريبة: ' + (tax ? (tax + ' فترة مجمَّعة في ملف واحد') : 'لم يُلتقط بعد')
  ];
  $('status').innerHTML = (sales || purch || tax)
    ? '<span class="ok">' + lines.join('<br>') + '</span>'
    : 'لم يُلتقط شيء بعد.<br>افتح نموذج VTF1 وحمّل البيانات.';
  $('btnSales').disabled = !sales;
  $('btnPurch').disabled = !purch;
  $('btnTax').disabled = !tax;
  $('optText').checked = !!(res && res.opts && res.opts.codesAsText);
}

async function exportNow(btn, which) {
  btn.disabled = true;
  $('status').textContent = 'جارٍ التصدير…';
  const res = await send({ type: 'EXPORT_FORCE', which: which });
  if (res && res.ok) {
    $('status').textContent = res.any ? 'تم التصدير.' : 'لا توجد بيانات لتصديرها.';
  } else {
    $('status').textContent = 'خطأ: ' + ((res && res.error) || 'غير معروف');
  }
  setTimeout(refresh, 1200);
}

$('btnTax').onclick = () => exportNow($('btnTax'), 'tax_summary');
$('btnSales').onclick = () => exportNow($('btnSales'), 'sales');
$('btnPurch').onclick = () => exportNow($('btnPurch'), 'purchases');

async function refreshCounts() {
  const c = await send({ type: 'GET_COUNTS' });
  $('cntForms').textContent = c && c.forms ? '(' + c.forms + ')' : '';
  $('cntOblig').textContent = c && c.oblig ? '(' + c.oblig + ')' : '';
}
$('btnOblig').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('obligations.html') });
$('btnForms').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('forms.html') });
$('optText').onchange = () => send({ type: 'SET_OPTS', opts: { codesAsText: $('optText').checked } });
$('btnClear').onclick = async () => {
  if (!confirm('مسح كل البيانات المجمَّعة؟')) return;
  await send({ type: 'CLEAR' });
  refresh();
};

refresh();
refreshCounts();
chrome.storage.onChanged.addListener((ch) => { if (ch.vtf1_batches) refresh(); if (ch.vtf1_forms || ch.vtf1_oblig) refreshCounts(); });
