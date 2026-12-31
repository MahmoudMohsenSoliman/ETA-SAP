/* الملخص السنوي في الصفحة الرئيسية: آخر إقرار مقدَّم لكل شهر فقط (بدون مسودات). */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const send = (m) => new Promise((res) => chrome.runtime.sendMessage(m, res));
  const fmt = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const mLabel = (ym) => ym.slice(5);
  let missing = [], fetching = false, lastError = '';

  function card(title, head, rows) {
    return '<div class="dcard"><h3>' + esc(title) + '</h3><table class="xl"><tr>' +
      head.map((h, i) => '<th' + (i ? ' class="n"' : '') + '>' + esc(h) + '</th>').join('') + '</tr>' +
      rows.map((r) => '<tr' + (r.tot ? ' class="tot"' : '') + '>' + r.cells.map((c, i) => '<td' + (i ? ' class="n"' : '') + '>' + c + '</td>').join('') + '</tr>').join('') +
      '</table></div>';
  }

  // جدول مختصر: قيمة كل بند قبل الإشعارات، ثم إشعار الإضافة (+) وإشعار الخصم (-) كبندين، ثم الإجمالي الصافي
  function shortTable(title, labelHead, rows, base) {
    const list = rows.filter((r) => base(r) || r.tax).map((r) => ({ cells: [esc(r.label), fmt(base(r)), fmt(r.tax)] }));
    const t = VATSum.totalRow(rows);
    list.push({ cells: ['<span class="plus">إشعار إضافة (+)</span>', '<span class="plus">+ ' + fmt(Math.abs(t.add || 0)) + '</span>', '—'] });
    list.push({ cells: ['<span class="minus">إشعار خصم (-)</span>', '<span class="minus">- ' + fmt(Math.abs(t.ded || 0)) + '</span>', '—'] });
    list.push({ tot: true, cells: ['الإجمالي', fmt(t.total), fmt(t.tax)] });
    return card(title, [labelHead, 'القيمة', 'الضريبة'], list);
  }

  function render(agg) {
    if (!agg.balance) return '';
    const multi = agg.kinds.length > 1;
    const goods = (r) => (r.goods || 0) + (r.services || 0);
    let html = '';
    agg.kinds.forEach((k) => {
      const table = k.kind === 'table';
      const tag = multi ? (table ? ' — ممول الجدول' : ' — سلع عامة') : '';
      html += shortTable((table ? 'المبيعات (ض.ق.م)' : 'المبيعات') + tag, 'الفئة', k.sales, table ? (r) => r.base || 0 : goods);
      html += shortTable('المدخلات' + tag, 'البند', k.inputs, (r) => (r.local || 0) + (r.imported || 0));
      if (table) html += shortTable('ضريبة الجدول' + tag, 'الفئة', k.table, goods);
    });
    const b = agg.balance;
    const sum = [['ضريبة القيمة المضافة', b.vat], ['ضريبة المدخلات', b.inputs], ['الضريبة المستحقة', b.due], ['الرصيد الدائن السابق (أول شهر)', b.prev], ['دفع / خصم (رصيد آخر شهر)', b.net]];
    if (b.hasTable) sum.push(['ضريبة الجدول واجبة الأداء', b.tableDue]);
    html += card('ملخص الضريبة', ['البيان', 'القيمة'], sum.map((x) => ({ cells: [x[0], fmt(x[1])] })));
    return html;
  }

  async function refresh() {
    const forms = await send({ type: 'GET_FORMS' });
    const rows = (forms && forms.rows) || [];
    const years = Array.from(new Set(VATSum.select(rows, {}).map((x) => x.ym.slice(0, 4)))).sort().reverse();
    const sel = $('dashYear'), prev = sel.value || localStorageGet();
    sel.innerHTML = years.map((y) => '<option>' + y + '</option>').join('');
    if (years.indexOf(prev) >= 0) sel.value = prev;
    sel.style.display = years.length ? '' : 'none';
    if (!years.length) {
      $('dashFetch').style.display = 'none'; $('dashBody').innerHTML = '';
      $('dashInfo').textContent = 'لا توجد إقرارات مقدَّمة في القائمة بعد. افتح «قائمة النماذج» واضغط تحديث.';
      return;
    }
    const items = VATSum.select(rows, { year: sel.value });
    const got = await chrome.storage.local.get('vtf1_dash');
    const cache = got.vtf1_dash || {};
    const have = items.filter((x) => cache[x.r.id]);
    missing = items.filter((x) => !cache[x.r.id]).map((x) => x.r.id);
    const btn = $('dashFetch');
    btn.style.display = missing.length ? '' : 'none';
    btn.disabled = fetching;
    btn.textContent = fetching ? 'جارٍ الجلب… متبقٍ ' + missing.length + ' شهر' : 'جلب بيانات ' + sel.value + ' (' + missing.length + ' شهر)';
    let info = have.length ? 'الشهور المحسوبة: ' + have.map((x) => mLabel(x.ym)).join('، ') + ' — آخر إقرار مقدَّم لكل شهر، بدون مسودات.' : 'لم تُجلب بيانات هذا العام بعد.';
    if (have.length && missing.length) info += '<br><span class="warnt">الأرقام ناقصة: ' + missing.length + ' شهر لم تُجلب بعد.</span>';
    if (lastError) info += '<br><span class="warnt">' + esc(lastError) + '</span>';
    $('dashInfo').innerHTML = info;
    $('dashBody').innerHTML = render(VATSum.aggregate(have.map((x) => ({ ym: x.ym, data: cache[x.r.id] }))));
  }

  function localStorageGet() { try { return localStorage.getItem('vtf1_year') || ''; } catch (e) { return ''; } }

  $('dashYear').onchange = () => { try { localStorage.setItem('vtf1_year', $('dashYear').value); } catch (e) { /* ignore */ } lastError = ''; refresh(); };
  $('dashFetch').onclick = async () => {
    if (fetching || !missing.length) return;
    fetching = true; lastError = ''; refresh();
    const res = await send({ type: 'DASH_FETCH', ids: missing.slice() });
    fetching = false;
    if (res && !res.ok) lastError = (res.failed && res.failed[0]) || res.error || 'فشل الجلب';
    refresh();
  };
  chrome.storage.onChanged.addListener((ch) => { if (ch.vtf1_dash || ch.vtf1_forms) refresh(); });
  refresh();
})();
