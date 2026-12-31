// جسر التطبيق داخل صفحة المنظومة (بديل bridge.js في الإضافة). يعمل في نفس سياق injector.js.
(function () {
  if (window.__vtfAppBridge || typeof PortalBridge === 'undefined') return;
  window.__vtfAppBridge = true;
  window.addEventListener('message', function (e) {
    if (e.source !== window) return;
    var d = e.data;
    if (!d || d.__vtf1 !== true || !d.rec) return;
    try { PortalBridge.record(JSON.stringify(d.rec)); } catch (err) { /* ignore */ }
  });
  if (window !== window.top) return;
  // تسجيل الدخول اليدوي: أول نقرة على زر الدخول بعد كتابة كلمة المرور → غطاء التحميل
  (function () {
    function pwFilled() {
      var l = document.querySelectorAll('input[type=password]');
      for (var i = 0; i < l.length; i++) if (l[i].offsetParent !== null && l[i].value) return true;
      return false;
    }
    function fire() { try { PortalBridge.busyLogin(); } catch (e) { /* ignore */ } }
    document.addEventListener('click', function (e) {
      var b = e.target && e.target.closest && e.target.closest('button,input[type=submit],input[type=button],[role=button]');
      if (!b || !pwFilled()) return;
      var txt = (b.id || '') + ' ' + (b.name || '') + ' ' + (b.value || '') + ' ' + (b.textContent || '');
      if (b.type === 'submit' || /log\s*-?on|log\s*-?in|sign\s*-?in|دخول|تسجيل/i.test(txt)) fire();
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target && e.target.type === 'password' && e.target.value) fire();
    }, true);
  })();
  window.__vtfApp = {
    handle: function (reqId, json) {
      var msg = JSON.parse(json), done = false, timer = null;
      function reply(obj) { if (done) return; done = true; clearTimeout(timer); window.removeEventListener('message', onMsg); try { PortalBridge.reply(reqId, JSON.stringify(obj)); } catch (e) { /* ignore */ } }
      function onMsg(ev) { var d = ev.data; if (ev.source !== window || !d || d.__vtf1res !== true || d.reqId !== reqId) return; reply(d); }
      window.addEventListener('message', onMsg);
      timer = setTimeout(function () { reply({ ok: false, error: 'انتهت المهلة دون رد من الصفحة' }); }, 90000);
      var t = msg.type;
      if (t === 'PAGE_GETFORM') window.postMessage({ __vtf1cmd: true, cmd: 'GETFORM', bundleId: msg.bundleId, forms: msg.forms, reqId: reqId }, '*');
      else if (t === 'PAGE_DRAFT') window.postMessage({ __vtf1cmd: true, cmd: 'DRAFT', step: msg.step, params: msg.params, token: msg.token, status: msg.status, replaceId: msg.replaceId, reqId: reqId }, '*');
      else if (t === 'PAGE_GETPDF') window.postMessage({ __vtf1cmd: true, cmd: 'GETPDF', bundleId: msg.bundleId, reqId: reqId }, '*');
      else window.postMessage({ __vtf1cmd: true, cmd: 'LIST', what: msg.what || 'FORMS', accountId: msg.accountId, fallbackAccount: msg.fallbackAccount, reqId: reqId }, '*');
    }
  };
})();
