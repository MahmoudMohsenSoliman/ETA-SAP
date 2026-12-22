// يعمل داخل سياق الصفحة نفسها (MAIN world) ليعترض XHR و fetch الخاصة بـ UI5/OData
(function () {
  if (window.__vtf1Hooked) return;
  window.__vtf1Hooked = true;

  // نقتصر على $batch فقط (حيث تصل بيانات GetFormData)، لتفادي ضجيج ملفات مكتبة UI5
  const RX = /\$batch/i;
  let seq = 0;
  // مُعرّف فريد لهذا التحميل الفعلي للصفحة: يتغيّر فقط عند F5/إعادة تحميل كاملة
  // (سكربتات المحتوى تُعاد حقنها فقط عند تنقّل حقيقي، وليس عند تنقّل UI5 الداخلي SPA)
  const SESSION_ID = Date.now() + '-' + Math.random().toString(36).slice(2, 8);

  // آخر AccountID ظهر في طلبات الصفحة (يتغيّر عند تبديل الممول في المنظومة)
  const ACCT_RX = /Accounts\(\s*(?:'|%27)?(\d{6,})/;
  function noteAccount(str) {
    try {
      if (typeof str !== 'string' || !str) return;
      const m = ACCT_RX.exec(str.length > 30000 ? str.slice(0, 30000) : str);
      if (m) window.__vtf1Acct = m[1];
    } catch (e) { /* ignore */ }
  }

  function post(rec) {
    try {
      rec.id = Date.now() + '-' + (++seq) + '-' + Math.random().toString(36).slice(2, 6);
      rec.ts = new Date().toISOString();
      rec.frame = location.href;
      rec.session = SESSION_ID;
      window.postMessage({ __vtf1: true, rec: rec }, '*');
    } catch (e) { /* ignore */ }
  }

  // ---------- XMLHttpRequest ----------
  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  const XH = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function (method, url) {
    try { this.__v = { method: String(method), url: String(url), reqHeaders: {} }; noteAccount(String(url)); } catch (e) {}
    return XO.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    try { if (this.__v) this.__v.reqHeaders[String(k).toLowerCase()] = String(v); } catch (e) {}
    return XH.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    const xhr = this;
    const meta = xhr.__v;
    if (typeof body === 'string') noteAccount(body);
    if (meta && RX.test(meta.url)) {
      meta.reqBody = typeof body === 'string' ? body : null;
      xhr.addEventListener('loadend', function () {
        try {
          const finish = function (text) {
            post({
              kind: 'xhr',
              method: meta.method,
              url: meta.url,
              status: xhr.status,
              reqCT: meta.reqHeaders['content-type'] || '',
              reqBody: meta.reqBody,
              resCT: xhr.getResponseHeader('content-type') || '',
              resBody: text
            });
          };
          const rt = xhr.responseType;
          if (rt === '' || rt === 'text') finish(xhr.responseText);
          else if (rt === 'json') finish(JSON.stringify(xhr.response));
          else if (rt === 'arraybuffer') finish(new TextDecoder('utf-8').decode(xhr.response));
          else if (rt === 'blob' && xhr.response) xhr.response.text().then(finish);
        } catch (e) { /* ignore */ }
      });
    }
    return XS.apply(this, arguments);
  };

  // ---------- fetch ----------
  const F = window.fetch;
  if (F) {
    window.fetch = function (input, init) {
      const p = F.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        noteAccount(url);
        if (init && typeof init.body === 'string') noteAccount(init.body);
        if (RX.test(url)) {
          const method = (init && init.method) || (input && input.method) || 'GET';
          let reqCT = '';
          const h = init && init.headers;
          if (h) {
            if (typeof h.get === 'function') reqCT = h.get('content-type') || '';
            else {
              for (const k in h) if (k.toLowerCase() === 'content-type') reqCT = h[k];
            }
          }
          const reqBody = init && typeof init.body === 'string' ? init.body : null;
          p.then(function (res) {
            const clone = res.clone();
            clone.text().then(function (text) {
              post({
                kind: 'fetch',
                method: method,
                url: url,
                status: res.status,
                reqCT: reqCT,
                reqBody: reqBody,
                resCT: res.headers.get('content-type') || '',
                resBody: text
              });
            });
          }).catch(function () {});
        }
      } catch (e) { /* ignore */ }
      return p;
    };
  }

  // ---------- أوامر من الإضافة: جلب قائمة النماذج (كل الحالات) بجلسة المستخدم ----------
  // تُنفَّذ هنا (من أصل الصفحة نفسه) كي تُرسَل كوكيز الجلسة. نستعمل fetch الأصلية F
  // حتى لا تُسجَّل هذه الطلبات كباتشات التقاط.
  const SVC = '/sap/opu/odata/sap/ERP_FMCA_MC_SRV/';
  const HDRS = {
    'Accept': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept-Language': 'ar',
    'DataServiceVersion': '2.0',
    'MaxDataServiceVersion': '2.0'
  };

  // المسار حسب القائمة: النماذج (كل الحالات بلا $filter) أو التزامات التقديم (بالفلتر الذي تستعمله الصفحة)
  function listPath(what, accountId) {
    if (what === 'OBLIG') {
      return "Accounts('" + accountId + "')/FilingObligations?$format=json&$expand=Period&$filter=FormBundleSubmitted%20eq%20%27%27%20and%20ClearingReason%20eq%20%27%27";
    }
    return "Accounts('" + accountId + "')/FormBundles?$format=json&$expand=Period&$orderby=ReceiptDate%20asc";
  }

  async function listViaGet(what, accountId) {
    let url = location.origin + SVC + listPath(what, accountId);
    const all = [];
    for (let guard = 0; url && guard < 100; guard++) {
      const r = await F.call(window, url, { credentials: 'include', headers: HDRS });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const d = j.d || {};
      (d.results || []).forEach(function (x) { all.push(x); });
      url = d.__next || null;
    }
    return all;
  }

  // بديل: نفس الطلب عبر $batch (كما تفعل الصفحة) إن رفض الخادم GET المباشر
  async function listViaBatch(what, accountId) {
    const tokRes = await F.call(window, location.origin + SVC, { credentials: 'include', headers: Object.assign({ 'x-csrf-token': 'Fetch' }, HDRS) });
    const token = tokRes.headers.get('x-csrf-token') || '';
    const b = 'batch_vtf1_' + Math.random().toString(36).slice(2, 8);
    const body = '--' + b + '\r\nContent-Type: application/http\r\nContent-Transfer-Encoding: binary\r\n\r\n' +
      'GET ' + listPath(what, accountId) + ' HTTP/1.1\r\n' +
      'Accept: application/json\r\nMaxDataServiceVersion: 2.0\r\nDataServiceVersion: 2.0\r\n\r\n\r\n--' + b + '--\r\n';
    const r = await F.call(window, location.origin + SVC + '$batch', {
      method: 'POST', credentials: 'include',
      headers: Object.assign({}, HDRS, { 'x-csrf-token': token, 'Content-Type': 'multipart/mixed;boundary=' + b }),
      body: body
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    const m = text.match(/\{"d":[\s\S]*\}(?=\r?\n--)/);
    if (!m) throw new Error('تعذّر قراءة رد القائمة');
    const d = JSON.parse(m[0]).d || {};
    return d.results || [];
  }

  window.addEventListener('message', async function (ev) {
    const d = ev.data;
    if (ev.source !== window || !d || d.__vtf1cmd !== true || d.cmd !== 'LIST') return;
    const reply = function (p) { window.postMessage(Object.assign({ __vtf1res: true, reqId: d.reqId }, p), '*'); };
    // الأولوية: ما كتبه المستخدم، ثم الحساب الظاهر الآن في الصفحة، ثم المحفوظ سابقًا
    const acct = d.accountId || window.__vtf1Acct || d.fallbackAccount || '';
    if (!acct) { reply({ ok: false, error: 'NO_ACCOUNT' }); return; }
    try {
      let results, via = 'GET';
      try { results = await listViaGet(d.what, acct); }
      catch (e1) { via = 'BATCH'; results = await listViaBatch(d.what, acct); }
      reply({ ok: true, results: results, via: via, accountId: acct });
    } catch (e) {
      reply({ ok: false, error: String((e && e.message) || e) });
    }
  });

  // ---------- جلب بيانات نموذج واحد (GetFormData) لعدة FormID بجلسة المستخدم ----------
  function gfdPath(bundleId, f) {
    return "GetFormData?FormBundleID='" + bundleId + "'&FormID='" + f.id + "'&FormNo='" + f.no + "'&TableForm='" + f.table + "'&$format=json";
  }
  async function formViaGet(bundleId, f) {
    const r = await F.call(window, location.origin + SVC + gfdPath(bundleId, f), { credentials: 'include', headers: HDRS });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  }
  async function formViaBatch(bundleId, f) {
    const tokRes = await F.call(window, location.origin + SVC, { credentials: 'include', headers: Object.assign({ 'x-csrf-token': 'Fetch' }, HDRS) });
    const token = tokRes.headers.get('x-csrf-token') || '';
    const b = 'batch_vtf1_' + Math.random().toString(36).slice(2, 8);
    const body = '--' + b + '\r\nContent-Type: application/http\r\nContent-Transfer-Encoding: binary\r\n\r\n' +
      'GET ' + gfdPath(bundleId, f) + ' HTTP/1.1\r\nAccept: application/json\r\nMaxDataServiceVersion: 2.0\r\nDataServiceVersion: 2.0\r\n\r\n\r\n--' + b + '--\r\n';
    const r = await F.call(window, location.origin + SVC + '$batch', {
      method: 'POST', credentials: 'include',
      headers: Object.assign({}, HDRS, { 'x-csrf-token': token, 'Content-Type': 'multipart/mixed;boundary=' + b }),
      body: body
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    const m = text.match(/\{"d":[\s\S]*\}(?=\r?\n--)/);
    if (!m) throw new Error('تعذّر قراءة الرد');
    return m[0];
  }

  window.addEventListener('message', async function (ev) {
    const d = ev.data;
    if (ev.source !== window || !d || d.__vtf1cmd !== true || d.cmd !== 'GETFORM') return;
    const reply = function (p) { window.postMessage(Object.assign({ __vtf1res: true, reqId: d.reqId }, p), '*'); };
    const out = [];
    for (let i = 0; i < d.forms.length; i++) {
      const f = d.forms[i];
      try {
        let body;
        try { body = await formViaGet(d.bundleId, f); } catch (e1) { body = await formViaBatch(d.bundleId, f); }
        out.push({ id: f.id, ok: true, body: body });
      } catch (e) {
        out.push({ id: f.id, ok: false, error: String((e && e.message) || e) });
      }
      await new Promise(function (r) { setTimeout(r, 400); });
    }
    reply({ ok: true, results: out });
  });

  // ---------- تنزيل PDF نموذج (FormPDFSet) بجلسة المستخدم ----------
  function bufToB64(buf) {
    const u = new Uint8Array(buf); let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  window.addEventListener('message', async function (ev) {
    const d = ev.data;
    if (ev.source !== window || !d || d.__vtf1cmd !== true || d.cmd !== 'GETPDF') return;
    const reply = function (p) { window.postMessage(Object.assign({ __vtf1res: true, reqId: d.reqId }, p), '*'); };
    const base = location.origin + '/sap/opu/odata/sap/ZGW_SEARCHHELPS_MCF_SRV/FormPDFSet';
    const tries = [base + "('" + d.bundleId + "')/$value", base + '(' + d.bundleId + ')/$value'];
    let lastErr = 'تعذّر تنزيل الملف';
    for (let i = 0; i < tries.length; i++) {
      try {
        const r = await F.call(window, tries[i], { credentials: 'include', headers: { 'Accept': '*/*', 'X-Requested-With': 'XMLHttpRequest', 'Accept-Language': 'ar' } });
        if (!r.ok) { lastErr = 'HTTP ' + r.status; continue; }
        const buf = await r.arrayBuffer();
        const head = String.fromCharCode.apply(null, new Uint8Array(buf.slice(0, 5)));
        if (head.indexOf('%PDF') !== 0) { lastErr = 'الرد ليس ملف PDF'; continue; }
        reply({ ok: true, b64: bufToB64(buf) });
        return;
      } catch (e) { lastErr = String((e && e.message) || e); }
    }
    reply({ ok: false, error: lastErr });
  });

  // ---------- تجهيز إقرار ض.ق.م كمسودة (DRAFT فقط — لا تسليم) ----------
  // خطوتان: prepare (تهيئة + تحقق + معاينة، بلا حفظ) ثم save (مسودة، مرة واحدة، بنفس البيانات المعاينة).
  const PENDING = {};
  async function csrf() {
    const r = await F.call(window, location.origin + SVC, { credentials: 'include', headers: Object.assign({ 'x-csrf-token': 'Fetch' }, HDRS) });
    return r.headers.get('x-csrf-token') || '';
  }
  async function batchPost(token, path, bodyStr, method, etag) {
    const b = 'batch_vtf1_' + Math.random().toString(36).slice(2, 8);
    const c = 'changeset_vtf1_' + Math.random().toString(36).slice(2, 8);
    const body = '--' + b + '\r\nContent-Type: multipart/mixed; boundary=' + c + '\r\n\r\n--' + c + '\r\nContent-Type: application/http\r\nContent-Transfer-Encoding: binary\r\n\r\n' +
      (method || 'POST') + ' ' + path + ' HTTP/1.1\r\n' + (etag ? 'If-Match: ' + etag + '\r\n' : '') + 'X-REQUESTED-WITH: XMLHttpRequest\r\nAccept-Language: ar\r\nAccept: application/json\r\nMaxDataServiceVersion: 2.0\r\nDataServiceVersion: 2.0\r\nx-csrf-token: ' + token + '\r\nContent-Type: application/json\r\n\r\n' +
      bodyStr + '\r\n--' + c + '--\r\n\r\n--' + b + '--\r\n';
    const r = await F.call(window, location.origin + SVC + '$batch', {
      method: 'POST', credentials: 'include',
      headers: Object.assign({}, HDRS, { 'x-csrf-token': token, 'Content-Type': 'multipart/mixed;boundary=' + b }),
      body: body
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return window.VTFSubmit.parseBatchResponse(await r.text());
  }
  async function existingForms(accountId, typeId, periodId) {
    try {
      const u = location.origin + SVC + "Accounts('" + accountId + "')/FormBundles?$format=json&$filter=" + encodeURIComponent("FormBundleTypeID eq '" + typeId + "' and PeriodID eq '" + periodId + "'");
      const r = await F.call(window, u, { credentials: 'include', headers: HDRS });
      if (!r.ok) return null;
      const j = await r.json();
      return ((j.d && j.d.results) || []).map(function (x) { return { id: x.FormBundleID, status: x.StatusText || x.StatusID || '', statusId: x.StatusID || '' }; });
    } catch (e) { return null; }
  }

  // قراءة إقرار مسودة موجود كما تفعل الصفحة عند فتحه (FormBundles + GetFormData)
  const LOADED = {};
  async function loadDraft(p) {
    const V = window.VTFSubmit;
    if (!p.bundleId) throw new Error('رقم الإقرار ناقص.');
    const r = await F.call(window, location.origin + SVC + "FormBundles('" + p.bundleId + "')?$format=json", { credentials: 'include', headers: HDRS });
    if (!r.ok) throw new Error('تعذّر قراءة الإقرار (HTTP ' + r.status + ').');
    const e = (await r.json()).d;
    const get = async function (f) {
      let body; try { body = await formViaGet(p.bundleId, f); } catch (e1) { body = await formViaBatch(p.bundleId, f); }
      const j = JSON.parse(body); const d = j.d || j;
      return V.parseServerForm(d.FormData || '[]');
    };
    const vtf3 = await get({ id: 'VTF3', no: '1', table: '' });
    if (!V.findBlock(vtf3, 'VTF3', '1')) throw new Error('بيانات النموذج VTF3 غير موجودة في هذا الإقرار.');
    const purchases = V.rowsFromBlocks(await get({ id: 'ZVTF1_PURCHASES', no: '0001', table: 'X' }), 'ZVTF1_PURCHASES');
    const sales = V.rowsFromBlocks(await get({ id: 'ZVTF1_SALES', no: '0001', table: 'X' }), 'ZVTF1_SALES');
    const bundle = { bundleId: e.FormBundleID || p.bundleId, accountId: e.AccountID, typeId: e.FormBundleTypeID, periodId: e.PeriodID, revenueType: e.RevenueType, statusId: e.StatusID || '', statusText: e.StatusText || '', etag: (e.__metadata && e.__metadata.etag) || '' };
    LOADED[p.bundleId] = { bundle: bundle, vtf3: vtf3 };
    const b1 = V.findBlock(vtf3, 'VTF3', '1');
    return { ok: true, bundle: bundle, kind: V.kindFromBlocks(vtf3), tpType: V.getField(b1, 'A_220_EMAIL'), sign: V.signFromBlocks(vtf3),
      periodFrom: V.getField(b1, 'A_010_BAS_PER'), periodTo: V.getField(b1, 'A_012_BAS_END'), purchases: purchases, sales: sales };
  }

  async function draftPrepare(p) {
    const V = window.VTFSubmit;
    if (!V) throw new Error('مكتبة التجهيز غير محمّلة. أعد تحميل الصفحة (F5).');
    if (!p.accountId || !p.typeId || !p.periodId || !p.revenueType) throw new Error('بيانات الالتزام ناقصة (حساب/نوع/فترة).');
    let up = p.upload; const off = { sales: 0, purchases: 0 };
    const errs = V.validateSign(p.sign || {});
    if (errs.length) throw new Error(errs.join(' '));
    const token = await csrf();
    let blocks, existing = null, bundleId = '';
    if (!p.draftId && p.upload && p.checkExisting) {
      const ex0 = await existingForms(p.accountId, p.typeId, p.periodId);
      const dr = (ex0 || []).filter(function (x) { return !x.statusId || x.statusId === 'DRAFT'; })[0];
      if (dr && !p.draftMode) return { ok: false, needChoice: true, existingDraft: dr.id, error: 'يوجد مسودة لنفس الفترة.' };
      if (dr && p.draftMode === 'append') {
        const L0 = await loadDraft({ bundleId: dr.id });
        off.sales = L0.sales.length; off.purchases = L0.purchases.length;
        up = { sales: L0.sales.concat(up.sales || []), purchases: L0.purchases.concat(up.purchases || []) };
        p = Object.assign({}, p, { draftId: dr.id });
      }
      if (dr && p.draftMode === 'replace') p = Object.assign({}, p, { replaceId: dr.id });
    }
    if (p.draftId) {
      const L = LOADED[p.draftId];
      if (!L) throw new Error('لم تُحمَّل المسودة. أعد فتحها من قائمة النماذج.');
      bundleId = p.draftId;
      // لا نعيد استعمال كتل VTF3 المحفوظة في المسودة (قد تحوي صفوف ضريبة جدول مكررة من حفظ سابق ويُعيد الخادم تكرارها)،
      // بل نبدأ من تهيئة نظيفة كما تفعل الصفحة، ونحتفظ برقم المسودة لتحديثها (PUT)
      const initD = await batchPost(token, 'FormBundleRules', V.initRequest(p));
      if (initD.status < 200 || initD.status > 299 || !initD.json || !initD.json.d || initD.json.d.MessageData) throw new Error('فشلت التهيئة: ' + (initD.json && initD.json.d && initD.json.d.MessageData ? initD.json.d.MessageData : V.errorText(initD)));
      blocks = V.prepareBlocks(V.parseServerForm(initD.json.d.FormData), p.kind, p.sign);
      await new Promise(function (r) { setTimeout(r, 400); });
    } else {
      existing = await existingForms(p.accountId, p.typeId, p.periodId);
      const init = await batchPost(token, 'FormBundleRules', V.initRequest(p));
      if (init.status < 200 || init.status > 299 || !init.json || !init.json.d) throw new Error('فشلت التهيئة: ' + V.errorText(init));
      if (init.json.d.MessageData) throw new Error('رسالة من المنظومة عند التهيئة: ' + init.json.d.MessageData);
      const initBlocks = V.parseServerForm(init.json.d.FormData);
      const tpType = V.getField(V.findBlock(initBlocks, 'VTF3', '1'), 'A_220_EMAIL'); // A عامة، T جدول
      if (tpType === 'T' && p.kind === 'VAT_GENERAL') throw new Error('هذا الحساب ممول سلع جدول؛ نوع "قيمة مضافة" (A-A) للسلع العامة فقط. اختر "جدول وقيمة مضافة".');
      if (tpType === 'A' && (p.kind === 'VAT_TABLE' || p.kind === 'TABLE_AGREEMENTS')) throw new Error('هذا الحساب ممول سلع عامة؛ أنواع الجدول غير مناسبة. اختر "قيمة مضافة" أو "اتفاقيات".');
      blocks = V.prepareBlocks(initBlocks, p.kind, p.sign);
      await new Promise(function (r) { setTimeout(r, 400); });
    }
    if (up) {
      V.uploadBlocks('ZVTF1_PURCHASES', up.purchases || []).concat(V.uploadBlocks('ZVTF1_SALES', up.sales || [])).forEach(function (b) { blocks.push(b); });
      if (!(up.purchases || []).length) blocks.push({ FormNo: '1', FormId: 'ZVTF1_PURCHASES', FieldIndex: '1', TableForm: 'X', Data: [] });
      if (!(up.sales || []).length) blocks.push({ FormNo: '1', FormId: 'ZVTF1_SALES', FieldIndex: '1', TableForm: 'X', Data: [] });
    }
    const vp = Object.assign({}, p, { bundleId: bundleId });
    const verReq = V.verifyRequest(vp, blocks);
    const ver = await batchPost(token, 'FormBundleRules', verReq);
    if (ver.status < 200 || ver.status > 299 || !ver.json || !ver.json.d) throw new Error('فشل التحقق: ' + V.errorText(ver));
    if (ver.json.d.MessageData) {
      let msgs = V.parseMessages(ver.json.d.MessageData);
      // المنظومة تعيد عددًا محدودًا من الرسائل في كل مرة (~11): نكرر التحقق بعد استبعاد الصفوف المعروفة خطؤها لنجمع كل الأخطاء
      if (up) {
        try {
          const base = blocks.filter(function (b) { return b.FormId !== 'ZVTF1_PURCHASES' && b.FormId !== 'ZVTF1_SALES'; });
          const FIDS = ['ZVTF1_PURCHASES', 'ZVTF1_SALES'];
          const rowsOf = { ZVTF1_PURCHASES: up.purchases || [], ZVTF1_SALES: up.sales || [] };
          const orig = {}; FIDS.forEach(function (f) { orig[f] = rowsOf[f].map(function (_, i) { return i + 1; }); });
          const seen = {}; const all = [];
          const addMsgs = function (list) { list.forEach(function (m) { const k = m.formId + '|' + m.line + '|' + m.field + '|' + m.text; if (!seen[k]) { seen[k] = 1; all.push(m); } }); };
          addMsgs(msgs);
          let cur = msgs, rounds = 0;
          while (rounds++ < 40) {
            // استبعاد الصفوف التي ظهر لها خطأ (حسب ترقيم الجولة الحالية)
            let removed = 0;
            FIDS.forEach(function (f) {
              const bad = {}; cur.forEach(function (m) { if (m.formId === f && m.line > 0) bad[m.line] = 1; });
              const nr = [], no = [];
              rowsOf[f].forEach(function (r, i) { if (!bad[i + 1]) { nr.push(r); no.push(orig[f][i]); } else removed++; });
              rowsOf[f] = nr; orig[f] = no;
            });
            if (!removed) break;
            const nb = JSON.parse(JSON.stringify(base));
            FIDS.forEach(function (f) { if (rowsOf[f].length) V.uploadBlocks(f, rowsOf[f]).forEach(function (b) { nb.push(b); }); else nb.push({ FormNo: '1', FormId: f, FieldIndex: '1', TableForm: 'X', Data: [] }); });
            await new Promise(function (r) { setTimeout(r, 400); });
            const v2 = await batchPost(token, 'FormBundleRules', V.verifyRequest(vp, nb));
            if (!v2.json || !v2.json.d || !v2.json.d.MessageData) break;
            const m2 = V.parseMessages(v2.json.d.MessageData);
            // إعادة الترقيم إلى أرقام الصفوف الأصلية
            cur = m2;
            addMsgs(m2.map(function (m) { const o = orig[m.formId]; return o && m.line > 0 && o[m.line - 1] ? Object.assign({}, m, { line: o[m.line - 1] }) : m; }));
            if (!m2.some(function (m) { return m.line > 0; })) break;
          }
          msgs = all;
        } catch (e) { /* نكتفي بالرسائل الأولى */ }
      }
      if (off.sales || off.purchases) msgs = msgs.map(function (m) {
        const o = m.formId === 'ZVTF1_SALES' ? off.sales : m.formId === 'ZVTF1_PURCHASES' ? off.purchases : 0;
        if (!o || m.line <= 0) return m;
        return m.line > o ? Object.assign({}, m, { line: m.line - o }) : Object.assign({}, m, { line: 0, text: '[مستند موجود مسبقًا في المسودة، صف ' + m.line + '] ' + m.text });
      });
      return { ok: false, stage: 'verify', error: 'المنظومة ترفض التحقق (' + msgs.length + ' رسالة).', messages: msgs, debug: { verifyRequest: verReq, verifyResponse: ver.json.d } };
    }
    V.mergeVerify(blocks, ver.json.d.FormData);
    const sum = V.summary(blocks);
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
    PENDING[id] = { p: { accountId: p.accountId, typeId: p.typeId, periodId: p.periodId, revenueType: p.revenueType, bundleId: bundleId }, formData: V.finalFormData(blocks), blocks: JSON.parse(JSON.stringify(blocks)), debug: { verifyRequest: verReq, verifyResponse: ver.json.d }, at: Date.now() };
    return { ok: true, token: id, appended: !!(off.sales || off.purchases || (p.draftId && up)), replaceId: p.replaceId || '', summary: sum, existing: existing, formData: PENDING[id].formData, debug: PENDING[id].debug };
  }

  // يحدّد نوع الممول (A عامة / T جدول) من رد التهيئة فقط، بلا أي حفظ
  async function draftDetect(p) {
    const V = window.VTFSubmit;
    if (!p.accountId || !p.typeId || !p.periodId || !p.revenueType) throw new Error('بيانات الالتزام ناقصة (حساب/نوع/فترة).');
    const token = await csrf();
    const init = await batchPost(token, 'FormBundleRules', V.initRequest(p));
    if (init.status < 200 || init.status > 299 || !init.json || !init.json.d) throw new Error('فشل تحديد نوع الممول: ' + V.errorText(init));
    const t = V.getField(V.findBlock(V.parseServerForm(init.json.d.FormData), 'VTF3', '1'), 'A_220_EMAIL');
    if (t !== 'A' && t !== 'T') throw new Error('تعذّر تحديد نوع الممول (القيمة: ' + (t || 'فارغة') + ').');
    return { ok: true, tpType: t };
  }

  async function freshEtag(bundleId) {
    const r = await F.call(window, location.origin + SVC + "FormBundles('" + bundleId + "')?$format=json", { credentials: 'include', headers: HDRS });
    if (!r.ok) throw new Error('تعذّر قراءة الإقرار قبل التعديل (HTTP ' + r.status + ').');
    const e = (await r.json()).d;
    return (e.__metadata && e.__metadata.etag) || '';
  }
  async function putBundle(pend, statusId) {
    const V = window.VTFSubmit;
    const token = await csrf();
    const etag = await freshEtag(pend.p.bundleId);
    if (!etag) throw new Error('لا يوجد etag للإقرار؛ لا يمكن التعديل.');
    const r = await batchPost(token, "FormBundles('" + pend.p.bundleId + "')", V.updateRequest(pend.p, pend.formData, statusId), 'PUT', etag);
    if (r.status < 200 || r.status > 299) throw new Error('رفضت المنظومة الطلب: ' + V.errorText(r) + ' [' + r.status + ']');
    return r;
  }
  async function draftSave(tokenId, replaceId) {
    const V = window.VTFSubmit;
    const pend = PENDING[tokenId];
    if (!pend) throw new Error('انتهت صلاحية المعاينة. أعد "تحضير ومعاينة".');
    if (Date.now() - pend.at > 15 * 60 * 1000) { delete PENDING[tokenId]; throw new Error('مرّت أكثر من 15 دقيقة على المعاينة. أعد التحضير.'); }
    if (pend.p.bundleId) { // مسودة موجودة: تحديثها (تبقى مسودة، ويبقى الرمز صالحًا للإرسال)
      await putBundle(pend, 'DRAFT');
      return { ok: true, bundleId: pend.p.bundleId, updated: true };
    }
    // استبدال بيانات مسودة موجودة لنفس الفترة (بعد موافقة المستخدم): نتأكد أنها مسودة فعلًا لنفس الحساب/النوع/الفترة ثم PUT
    if (replaceId) {
      const ex = await existingForms(pend.p.accountId, pend.p.typeId, pend.p.periodId);
      const hit = (ex || []).filter(function (x) { return x.id === replaceId; })[0];
      if (!hit) throw new Error('المسودة ' + replaceId + ' غير موجودة لهذه الفترة.');
      if (hit.statusId && hit.statusId !== 'DRAFT') throw new Error('الإقرار ' + replaceId + ' ليس مسودة (' + hit.status + ') ولا يمكن تعديله.');
      delete PENDING[tokenId];
      pend.p.bundleId = replaceId;
      await putBundle(pend, 'DRAFT');
      return { ok: true, bundleId: replaceId, updated: true, replaced: true };
    }
    const token = await csrf();
    const r = await batchPost(token, 'FormBundles', V.draftRequest(pend.p, pend.formData));
    if (r.status < 200 || r.status > 299 || !r.json || !r.json.d) {
      const et = V.errorText(r); // يوجد مسودة لنفس الفترة: نُرجع رقمها لتسأل الواجهة المستخدم عن الاستبدال (الرمز يبقى صالحًا)
      const m = /(\d{8,})/.exec(et || '');
      if (/مسودة/.test(et || '') && m) return { ok: false, existingDraft: m[1], error: 'فشل حفظ المسودة: ' + et };
      delete PENDING[tokenId];
      throw new Error('فشل حفظ المسودة: ' + et);
    }
    delete PENDING[tokenId]; // استعمال واحد فقط
    const d = r.json.d;
    const out = { ok: true, bundleId: d.FormBundleID || '', etag: (d.__metadata && d.__metadata.etag) || '' };
    // تحقق إضافي (قراءة فقط) بمعرّف الإقرار كما تفعل الصفحة، لعرض أرقام مطابقة لها
    try {
      const reqAfter = V.verifyRequest(Object.assign({}, pend.p, { bundleId: out.bundleId }), pend.blocks);
      const v2 = await batchPost(token, 'FormBundleRules', reqAfter);
      if (v2.json && v2.json.d && !v2.json.d.MessageData) {
        const b2 = JSON.parse(JSON.stringify(pend.blocks));
        V.mergeVerify(b2, v2.json.d.FormData);
        out.formData2 = V.finalFormData(b2);
        out.debug = { verifyRequest: pend.debug.verifyRequest, verifyResponse: pend.debug.verifyResponse, verifyAfterRequest: reqAfter, verifyAfterResponse: v2.json.d };
      } else out.afterError = v2.json && v2.json.d && v2.json.d.MessageData ? String(v2.json.d.MessageData) : V.errorText(v2);
    } catch (e) { out.afterError = String((e && e.message) || e); }
    return out;
  }
  // إرسال (تسليم) مسودة موجودة: PUT بالحالة التي تمرّرها الواجهة بعد تأكيد المستخدم الصريح
  async function draftSend(tokenId, statusId) {
    const pend = PENDING[tokenId];
    if (!pend || !pend.p.bundleId) throw new Error('لا توجد معاينة صالحة لمسودة. أعد "تحضير ومعاينة".');
    if (Date.now() - pend.at > 15 * 60 * 1000) { delete PENDING[tokenId]; throw new Error('مرّت أكثر من 15 دقيقة على المعاينة. أعد التحضير.'); }
    if (statusId !== 'SUBMITTED') throw new Error('حالة غير مدعومة.');
    delete PENDING[tokenId]; // مرة واحدة فقط
    await putBundle(pend, statusId);
    return { ok: true, bundleId: pend.p.bundleId, sent: true };
  }

  // حفظ كمسودة ثم إرسال نهائي في خطوة واحدة (للإقرار الصفري/رفع المستندات قبل وجود مسودة)
  async function draftSaveSend(tokenId, replaceId, statusId) {
    if (statusId !== 'SUBMITTED') throw new Error('حالة غير مدعومة.');
    const pend = PENDING[tokenId];
    if (!pend) throw new Error('انتهت صلاحية المعاينة. أعد "تحضير ومعاينة".');
    const sv = await draftSave(tokenId, replaceId);
    if (!sv || !sv.ok) return sv; // مسودة موجودة لنفس الفترة: ترجع الواجهة للمستخدم ولا نرسل شيئًا
    pend.p.bundleId = sv.bundleId;
    await new Promise(function (r) { setTimeout(r, 1000); });
    delete PENDING[tokenId];
    try { await putBundle(pend, statusId); }
    catch (e) { throw new Error('حُفظت المسودة برقم ' + sv.bundleId + ' لكن فشل الإرسال النهائي: ' + ((e && e.message) || e)); }
    return { ok: true, bundleId: sv.bundleId, sent: true };
  }

  window.addEventListener('message', async function (ev) {
    const d = ev.data;
    if (ev.source !== window || !d || d.__vtf1cmd !== true || d.cmd !== 'DRAFT') return;
    const reply = function (p) { window.postMessage(Object.assign({ __vtf1res: true, reqId: d.reqId }, p), '*'); };
    try {
      reply(d.step === 'save' ? await draftSave(d.token, d.replaceId) : d.step === 'send' ? await draftSend(d.token, d.status) : d.step === 'saveSend' ? await draftSaveSend(d.token, d.replaceId, d.status) : d.step === 'load' ? await loadDraft(d.params || {}) : d.step === 'detect' ? await draftDetect(d.params || {}) : await draftPrepare(d.params || {}));
    } catch (e) { reply({ ok: false, error: String((e && e.message) || e) }); }
  });
})();

// ===== تسجيل الخروج من المنظومة: نُبلغ الإضافة لتمسح البيانات المسجلة =====
(function () {
  if (window.__vtf1LogoutHooked || typeof document === 'undefined') return;
  window.__vtf1LogoutHooked = true;
  const URL_RX = /logoff|logout|sign-?out|sap-sessioncmd=(?:close|logoff)/i;
  const TXT_RX = /^\s*(?:تسجيل\s*(?:ال)?خروج|خروج|log\s*out|log\s*off|sign\s*out)\s*$/i;
  let last = 0;
  function notify() {
    const now = Date.now(); if (now - last < 3000) return; last = now;
    try { window.postMessage({ __vtf1: true, rec: { __logout: true } }, '*'); } catch (e) { /* ignore */ }
  }
  try { if (URL_RX.test(location.pathname + location.search)) notify(); } catch (e) { /* ignore */ }
  try {
    const oo = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) { try { if (URL_RX.test(String(u))) notify(); } catch (e) { /* ignore */ } return oo.apply(this, arguments); };
    const of = window.fetch;
    if (of) window.fetch = function (u) { try { if (URL_RX.test(String((u && u.url) || u))) notify(); } catch (e) { /* ignore */ } return of.apply(this, arguments); };
  } catch (e) { /* ignore */ }
  // نقرة على عنصر نصه "تسجيل الخروج" (قائمة المستخدم في UI5)
  document.addEventListener('click', function (e) {
    try {
      let el = e.target;
      for (let i = 0; el && i < 5; i++, el = el.parentElement) {
        const t = (el.innerText || el.textContent || '').trim();
        const lab = (el.getAttribute && (el.getAttribute('title') || el.getAttribute('aria-label') || '')) || '';
        if ((t && t.length < 30 && TXT_RX.test(t)) || (lab && TXT_RX.test(lab))) { notify(); return; }
      }
    } catch (x) { /* ignore */ }
  }, true);
})();

// ===== رصد تسجيل الدخول: عند الضغط على "Log in" نضع علامة، وبعد دخول المنظومة نُبلغ الإضافة لتحديث القوائم =====
(function () {
  if (window.__vtf1LoginHooked || typeof document === 'undefined') return;
  window.__vtf1LoginHooked = true;
  const K = 'vtf1_login_pending';
  const mark = function () { try { localStorage.setItem(K, String(Date.now())); } catch (e) { /* ignore */ } };
  const hasPwd = function () { return !!document.querySelector('input[type="password"]'); };
  document.addEventListener('click', function (e) {
    try {
      if (!hasPwd()) return;
      const el = e.target.closest && e.target.closest('button,input[type="submit"],a,[role="button"]');
      if (el) mark();
    } catch (x) { /* ignore */ }
  }, true);
  document.addEventListener('submit', function () { try { if (hasPwd()) mark(); } catch (x) { /* ignore */ } }, true);
  document.addEventListener('keydown', function (e) { try { if (e.key === 'Enter' && e.target && e.target.type === 'password') mark(); } catch (x) { /* ignore */ } }, true);
  // عند تحميل صفحة بعد الدخول: لا توجد خانة كلمة مرور + علامة حديثة => تم الدخول
  setTimeout(function () {
    try {
      const t = parseInt(localStorage.getItem(K) || '0', 10);
      if (!t) return;
      if (Date.now() - t > 10 * 60 * 1000) { localStorage.removeItem(K); return; }
      if (hasPwd()) return; // ما زلنا في صفحة الدخول
      localStorage.removeItem(K);
      window.postMessage({ __vtf1: true, rec: { __loggedin: true } }, '*');
    } catch (x) { /* ignore */ }
  }, 3000);
})();
