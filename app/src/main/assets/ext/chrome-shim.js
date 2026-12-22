// يوفّر واجهة chrome.* التي تحتاجها صفحات الإضافة داخل تطبيق أندرويد (كل الإطارات تشترك في نفس النواة في النافذة العليا)
(function () {
  var core = window.top.__core;
  if (!core) return;
  window.chrome = core.chromeFor(window);
  try { window.open = function (u) { core.navigate(String(u || '')); return null; }; } catch (e) { /* ignore */ }
  try {
    var oc = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.hasAttribute && this.hasAttribute('download') && this.href) { core.saveUrl(this.href, this.getAttribute('download')); return; }
      return oc.apply(this, arguments);
    };
  } catch (e) { /* ignore */ }
})();
