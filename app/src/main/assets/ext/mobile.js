// يضيف data-label لخلايا الجداول (تُعرض كبطاقات في CSS) ويراقب الجداول التي تُبنى لاحقًا
(function () {
  function label(t) {
    var heads = [];
    var th = t.querySelectorAll('thead th');
    if (!th.length) return;
    th.forEach(function (h) { heads.push((h.textContent || '').trim()); });
    t.querySelectorAll('tbody tr, tr').forEach(function (tr) {
      if (tr.parentNode && tr.parentNode.tagName === 'THEAD') return;
      var i = 0;
      Array.prototype.forEach.call(tr.children, function (td) {
        if (td.tagName !== 'TD') return;
        if (!td.getAttribute('data-label')) td.setAttribute('data-label', heads[i] || '');
        if (td.querySelector('button')) td.classList.add('hasbtn');
        i += td.colSpan || 1;
      });
    });
  }
  function run() { document.querySelectorAll('table').forEach(label); }
  var timer = null;
  new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(run, 30); }).observe(document.documentElement, { childList: true, subtree: true });
  run();
})();
