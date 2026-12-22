// يعمل في العالم المعزول: يستقبل الرسائل من injector.js ويمررها للـ background
window.addEventListener('message', function (e) {
  if (e.source !== window) return;
  const d = e.data;
  if (!d || d.__vtf1 !== true || !d.rec) return;
  try {
    chrome.runtime.sendMessage({ type: 'ADD', rec: d.rec }).catch(function () {});
  } catch (err) { /* extension reloaded */ }
});

// طلب جلب قائمة النماذج من الصفحة (يصل من background) ← injector.js ينفّذه في سياق الصفحة
chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || (msg.type !== 'PAGE_LIST' && msg.type !== 'PAGE_GETFORM' && msg.type !== 'PAGE_GETPDF' && msg.type !== 'PAGE_DRAFT')) return;
  const reqId = Math.random().toString(36).slice(2);
  let timer = null;
  const onMsg = function (ev) {
    const d = ev.data;
    if (ev.source !== window || !d || d.__vtf1res !== true || d.reqId !== reqId) return;
    window.removeEventListener('message', onMsg);
    clearTimeout(timer);
    sendResponse(d);
  };
  window.addEventListener('message', onMsg);
  timer = setTimeout(function () {
    window.removeEventListener('message', onMsg);
    sendResponse({ ok: false, error: 'انتهت المهلة دون رد من الصفحة' });
  }, 90000);
  if (msg.type === 'PAGE_GETFORM') window.postMessage({ __vtf1cmd: true, cmd: 'GETFORM', bundleId: msg.bundleId, forms: msg.forms, reqId: reqId }, '*');
  else if (msg.type === 'PAGE_DRAFT') window.postMessage({ __vtf1cmd: true, cmd: 'DRAFT', step: msg.step, params: msg.params, token: msg.token, status: msg.status, replaceId: msg.replaceId, reqId: reqId }, '*');
  else if (msg.type === 'PAGE_GETPDF') window.postMessage({ __vtf1cmd: true, cmd: 'GETPDF', bundleId: msg.bundleId, reqId: reqId }, '*');
  else window.postMessage({ __vtf1cmd: true, cmd: 'LIST', what: msg.what || 'FORMS', accountId: msg.accountId, fallbackAccount: msg.fallbackAccount, reqId: reqId }, '*');
  return true;
});
