package com.vtf1.capture;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.List;

/**
 * تطبيق ض.ق.م: شاشتان WebView
 *  1) "المنظومة": موقع مصلحة الضرائب، يُحقن فيه injector.js لالتقاط $batch (مثل الإضافة)، مع تعبئة بيانات الدخول المحفوظة.
 *  2) "الواجهة": صفحات الإضافة (الرئيسية/النماذج/الالتزامات) + منطق background.js، وتتحدث مع المنظومة عبر هذا النشاط.
 */
public class MainActivity extends Activity {
    private static final String SHELL_URL = "https://appassets.androidplatform.net/assets/ext/shell.html";
    private static final String PORTAL_URL = "https://fpascs.eta.gov.eg:44300/sap/bc/ui5_ui5/sap/ZETA_MCFAPP/index.html#/Form/VTF1";
    private static final int GREEN = Color.parseColor("#0B7A4B"), GREEN_D = Color.parseColor("#075C38");
    private static final int REQ_FILE = 7;

    private WebView portal, shell;
    private BusyOverlay busy;
    private final android.os.Handler ui = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable busyTimeout = () -> hideBusy(false);
    private ProgressBar progress;
    private TextView title;
    private ImageButton btnDesktop;
    private final View[] navItems = new View[4];
    private final TextView[] navLabels = new TextView[4];
    private final ImageView[] navIcons = new ImageView[4];
    private TextView badgeView;
    private final String[] tabNames = {"home", "portal", "forms", "oblig"};
    private final String[] tabTitles = {"الرئيسية", "المنظومة", "النماذج", "التزامات التقديم"};
    private int tab = -1;
    private boolean portalLoaded = false, autoSubmitUsed = false;
    private long lastBack = 0;
    private CredStore creds;
    private WebViewAssetLoader assetLoader;
    private String portalScript = "";
    private ValueCallback<Uri[]> fileCb;
    // تحميل ملف قيد الاستلام
    private ByteArrayOutputStream saveBuf;
    private String saveName, saveMime;

    private float dp;
    private int dp(int v) { return Math.round(v * dp); }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        dp = getResources().getDisplayMetrics().density;
        creds = new CredStore(this);
        assetLoader = new WebViewAssetLoader.Builder().addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        portalScript = readAsset("portal/submitlib.js") + "\n;" + readAsset("portal/injector.js") + "\n;" + readAsset("portal/portal-bridge.js");
        buildUi();
        setupShell();
        setupPortal();
        select(creds.list().isEmpty() ? 1 : 1, true);
        portal.loadUrl(PORTAL_URL);
        shell.loadUrl(SHELL_URL);
    }

    // ---------------- الواجهة ----------------
    private void buildUi() {
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        root.setBackgroundColor(Color.parseColor("#F4F7F6"));

        // الشريط العلوي
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(GREEN);
        top.setPadding(dp(16), 0, dp(4), 0);
        title = new TextView(this);
        title.setTextColor(Color.WHITE);
        title.setTextSize(18);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setText("ض.ق.م — التقاط");
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        btnDesktop = iconBtn(R.drawable.ic_desktop, "نسخة سطح المكتب للموقع");
        btnDesktop.setOnClickListener(v -> toggleDesktop());
        top.addView(btnDesktop, new LinearLayout.LayoutParams(dp(48), dp(56)));
        ImageButton reload = iconBtn(R.drawable.ic_refresh, "تحديث");
        reload.setOnClickListener(v -> { if (tab == 1) portal.reload(); else shell.evaluateJavascript("__core.showPage(__core.current||'home', '')", null); });
        top.addView(reload, new LinearLayout.LayoutParams(dp(48), dp(56)));
        ImageButton key = iconBtn(R.drawable.ic_key, "حسابات الدخول");
        key.setOnClickListener(v -> manageAccounts());
        top.addView(key, new LinearLayout.LayoutParams(dp(48), dp(56)));
        root.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.parseColor("#9BE0BC")));
        progress.setVisibility(View.GONE);
        root.addView(progress, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(3)));

        FrameLayout content = new FrameLayout(this);
        portal = new WebView(this);
        shell = new WebView(this);
        content.addView(shell, new FrameLayout.LayoutParams(-1, -1));
        content.addView(portal, new FrameLayout.LayoutParams(-1, -1));
        busy = new BusyOverlay(this);
        content.addView(busy, new FrameLayout.LayoutParams(-1, -1));
        root.addView(content, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // الشريط السفلي (منطقة الإبهام)
        View sep = new View(this);
        sep.setBackgroundColor(Color.parseColor("#DFE5E8"));
        root.addView(sep, new LinearLayout.LayoutParams(-1, dp(1)));
        LinearLayout nav = new LinearLayout(this);
        nav.setOrientation(LinearLayout.HORIZONTAL);
        nav.setBackgroundColor(Color.WHITE);
        int[] icons = {R.drawable.ic_home, R.drawable.ic_web, R.drawable.ic_forms, R.drawable.ic_oblig};
        String[] labels = {"الرئيسية", "المنظومة", "النماذج", "الالتزامات"};
        for (int i = 0; i < 4; i++) {
            final int idx = i;
            LinearLayout item = new LinearLayout(this);
            item.setOrientation(LinearLayout.VERTICAL);
            item.setGravity(Gravity.CENTER);
            item.setContentDescription(labels[i]);
            ImageView ic = new ImageView(this);
            ic.setImageResource(icons[i]);
            FrameLayout pillWrap = new FrameLayout(this);
            pillWrap.addView(ic, new FrameLayout.LayoutParams(dp(24), dp(24), Gravity.CENTER));
            item.addView(pillWrap, new LinearLayout.LayoutParams(dp(64), dp(32)));
            TextView t = new TextView(this);
            t.setText(labels[i]);
            t.setTextSize(12);
            t.setGravity(Gravity.CENTER);
            item.addView(t, new LinearLayout.LayoutParams(-2, -2));
            if (i == 0) {
                badgeView = new TextView(this);
                badgeView.setTextColor(Color.WHITE);
                badgeView.setTextSize(10);
                badgeView.setGravity(Gravity.CENTER);
                GradientDrawable g = new GradientDrawable();
                g.setColor(Color.parseColor("#D32F2F"));
                g.setCornerRadius(dp(8));
                badgeView.setBackground(g);
                badgeView.setPadding(dp(5), 0, dp(5), 0);
                badgeView.setVisibility(View.GONE);
                pillWrap.addView(badgeView, new FrameLayout.LayoutParams(-2, dp(16), Gravity.TOP | Gravity.END));
            }
            item.setOnClickListener(v -> select(idx, true));
            navItems[i] = pillWrap; navLabels[i] = t; navIcons[i] = ic;
            nav.addView(item, new LinearLayout.LayoutParams(0, dp(64), 1f));
        }
        root.addView(nav, new LinearLayout.LayoutParams(-1, dp(64)));
        setContentView(root);
    }

    private ImageButton iconBtn(int res, String desc) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(res);
        b.setColorFilter(Color.WHITE);
        b.setBackground(null);
        b.setContentDescription(desc);
        return b;
    }

    private void select(int idx, boolean notifyShell) {
        if (idx == tab && !notifyShell) return;
        tab = idx;
        portal.setVisibility(idx == 1 ? View.VISIBLE : View.INVISIBLE);
        shell.setVisibility(idx == 1 ? View.INVISIBLE : View.VISIBLE);
        title.setText(tabTitles[idx]);
        btnDesktop.setVisibility(idx == 1 ? View.VISIBLE : View.GONE);
        for (int i = 0; i < 4; i++) {
            boolean on = i == idx;
            int c = on ? GREEN_D : Color.parseColor("#5B6B64");
            navIcons[i].setColorFilter(c);
            navLabels[i].setTextColor(c);
            navLabels[i].setTypeface(on ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            GradientDrawable g = new GradientDrawable();
            g.setCornerRadius(dp(16));
            g.setColor(on ? Color.parseColor("#D8EFE3") : Color.TRANSPARENT);
            navItems[i].setBackground(g);
        }
        if (idx != 1 && notifyShell) shell.evaluateJavascript("__core.showPage('" + tabNames[idx] + "')", null);
        progress.setVisibility(idx == 1 && portal.getProgress() < 100 ? View.VISIBLE : View.GONE);
    }

    // ---------------- WebView المنظومة ----------------
    private void setupPortal() {
        WebSettings s = portal.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        applyUa();
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(portal, true);
        portal.addJavascriptInterface(new PortalBridge(), "PortalBridge");
        boolean docStart = false;
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                java.util.Set<String> origins = new java.util.HashSet<>();
                origins.add("https://fpascs.eta.gov.eg:44300");
                origins.add("https://fpascs.eta.gov.eg");
                WebViewCompat.addDocumentStartJavaScript(portal, portalScript, origins);
                docStart = true;
            } catch (Exception e) { docStart = false; }
        }
        final boolean viaDocStart = docStart;
        portal.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView v, String url, android.graphics.Bitmap f) {
                if (!viaDocStart && isEta(url)) v.evaluateJavascript(portalScript, null);
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (isEta(url)) { portalLoaded = true; probeLogin(); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String u = r.getUrl().toString();
                if (isEta(u)) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) { /* ignore */ }
                return true;
            }
        });
        portal.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView v, int p) {
                progress.setProgress(p);
                progress.setVisibility(tab == 1 && p < 100 ? View.VISIBLE : View.GONE);
            }
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) { return chooseFile(cb, p); }
        });
    }

    private void applyUa() {
        WebSettings s = portal.getSettings();
        if (creds.desktop()) {
            s.setUserAgentString("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36");
            btnDesktop.setAlpha(1f);
        } else {
            s.setUserAgentString(null);
            btnDesktop.setAlpha(0.55f);
        }
    }

    private void toggleDesktop() {
        creds.setDesktop(!creds.desktop());
        applyUa();
        Toast.makeText(this, creds.desktop() ? "نسخة سطح المكتب مفعّلة" : "نسخة الموبايل مفعّلة", Toast.LENGTH_SHORT).show();
        portal.reload();
    }

    private static boolean isEta(String url) {
        try { String h = Uri.parse(url).getHost(); return h != null && (h.equals("eta.gov.eg") || h.endsWith(".eta.gov.eg")); } catch (Exception e) { return false; }
    }

    // ---------------- تسجيل الدخول ----------------
    private static final String PROBE =
        "(function(){if(window.__vtfProbe)return;window.__vtfProbe=1;var n=0,t=setInterval(function(){n++;" +
        "var pw=[].slice.call(document.querySelectorAll('input[type=password]')).filter(function(e){return e.offsetParent!==null;})[0];" +
        "if(pw){clearInterval(t);window.__vtfProbe=0;try{PortalBridge.loginFound();}catch(e){}}" +
        "else if(n>40){clearInterval(t);window.__vtfProbe=0;}},500);})();";

    private void probeLogin() { portal.evaluateJavascript(PROBE, null); }

    private static String fillScript(String user, String pass, boolean submit) {
        return "(function(u,p,sub){function vis(e){return e.offsetParent!==null;}" +
            "function setv(el,v){var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');d.set.call(el,v);" +
            "el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}" +
            "var pw=[].slice.call(document.querySelectorAll('input[type=password]')).filter(vis)[0];if(!pw)return 'nopw';" +
            "var scope=pw.form||document;var cands=[].slice.call(scope.querySelectorAll('input')).filter(function(i){" +
            "var t=(i.type||'text').toLowerCase();return ['text','email','tel','number'].indexOf(t)>=0&&vis(i);});" +
            "var user=null;cands.forEach(function(i){if(i.compareDocumentPosition(pw)&Node.DOCUMENT_POSITION_FOLLOWING)user=i;});" +
            "if(!user)user=cands[0];if(user)setv(user,u);setv(pw,p);" +
            "if(sub){var btn=(pw.form&&pw.form.querySelector('button[type=submit],input[type=submit]'))||" +
            "document.querySelector('#LOGON_BUTTON,button[type=submit],input[type=submit]');" +
            "setTimeout(function(){if(btn)btn.click();else if(pw.form)pw.form.submit();},350);}return 'ok';})(" +
            JSONObject.quote(user) + "," + JSONObject.quote(pass) + "," + (submit ? "true" : "false") + ");";
    }

    private void fillLogin(CredStore.Account a) {
        boolean sub = creds.autoSubmit() && !autoSubmitUsed;
        if (sub) autoSubmitUsed = true;   // محاولة واحدة تلقائية فقط لتفادي قفل الحساب بكلمة مرور خاطئة
        if (sub) showBusy(BusyOverlay.LOCK, "جارٍ تسجيل الدخول", "نتحقق من بيانات الحساب…\nمن فضلك انتظر لحظات", 30000);
        portal.evaluateJavascript(fillScript(a.user, a.pass, sub), null);
        Toast.makeText(this, sub ? "تم إدخال بيانات الدخول والدخول…" : "تم إدخال بيانات الدخول", Toast.LENGTH_SHORT).show();
    }

    // ---------------- غطاء التحميل (دخول/خروج/تحديث) ----------------
    private void showBusy(int icon, String title, String sub, long maxMs) {
        ui.removeCallbacks(busyTimeout);
        busy.show(icon, title, sub);
        ui.postDelayed(busyTimeout, maxMs);
    }

    private void hideBusy(boolean check) {
        ui.removeCallbacks(busyTimeout);
        if (busy != null) busy.hide(check);
    }

    private void onLoginFound() {
        hideBusy(false);
        if (tab != 1) select(1, true);
        List<CredStore.Account> list = creds.list();
        if (list.isEmpty()) { editAccount(-1, true); return; }
        if (list.size() == 1) { creds.setLast(0); fillLogin(list.get(0)); return; }
        chooseAccount(list);
    }

    private void chooseAccount(List<CredStore.Account> list) {
        String[] names = new String[list.size()];
        for (int i = 0; i < names.length; i++) names[i] = label(list.get(i));
        new AlertDialog.Builder(this).setTitle("اختر الحساب للدخول").setItems(names, (d, i) -> { creds.setLast(i); fillLogin(list.get(i)); })
            .setNegativeButton("إلغاء", null).show();
    }

    private static String label(CredStore.Account a) { return (a.label.isEmpty() ? a.user : a.label) + "  —  " + a.user; }

    // تمرير رأسي لمحتوى النوافذ عند كثرة الحسابات أو ظهور لوحة المفاتيح
    private ScrollView scrolled(View content) {
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(false);
        sv.setScrollbarFadingEnabled(false);
        sv.setVerticalScrollBarEnabled(true);
        sv.addView(content, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return sv;
    }

    private void manageAccounts() {
        List<CredStore.Account> list = creds.list();
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setPadding(dp(20), dp(8), dp(20), dp(8));
        final AlertDialog[] dlg = new AlertDialog[1];
        if (list.isEmpty()) {
            TextView t = new TextView(this);
            t.setText("لا توجد حسابات محفوظة. أضف اسم المستخدم وكلمة المرور ليُعبَّآ تلقائيًا في صفحة الدخول.");
            t.setPadding(0, dp(8), 0, dp(8));
            box.addView(t);
        }
        for (int i = 0; i < list.size(); i++) {
            final int idx = i;
            TextView row = new TextView(this);
            row.setText(label(list.get(i)));
            row.setTextSize(16);
            row.setPadding(dp(4), dp(14), dp(4), dp(14));
            row.setMinHeight(dp(48));
            row.setOnClickListener(v -> { dlg[0].dismiss(); editAccount(idx, false); });
            box.addView(row);
        }
        android.widget.CheckBox auto = new android.widget.CheckBox(this);
        auto.setText("الضغط على «دخول» تلقائيًا (مرة واحدة لكل تشغيل)");
        auto.setChecked(creds.autoSubmit());
        auto.setOnCheckedChangeListener((b, c) -> creds.setAutoSubmit(c));
        box.addView(auto);
        dlg[0] = new AlertDialog.Builder(this).setTitle("حسابات الدخول").setView(scrolled(box))
            .setPositiveButton("إضافة حساب", (d, w) -> editAccount(-1, false))
            .setNegativeButton("إغلاق", null).show();
    }

    private void editAccount(int idx, boolean fillAfter) {
        List<CredStore.Account> list = creds.list();
        CredStore.Account cur = idx >= 0 && idx < list.size() ? list.get(idx) : null;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        box.setPadding(dp(20), dp(8), dp(20), 0);
        EditText l = field("اسم للحساب (اختياري)", InputType.TYPE_CLASS_TEXT, cur == null ? "" : cur.label);
        EditText u = field("اسم المستخدم", InputType.TYPE_CLASS_TEXT, cur == null ? "" : cur.user);
        EditText p = field("كلمة المرور", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD, cur == null ? "" : cur.pass);
        u.setTextDirection(View.TEXT_DIRECTION_LTR); p.setTextDirection(View.TEXT_DIRECTION_LTR);
        box.addView(l); box.addView(u); box.addView(p);
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle(cur == null ? "إضافة حساب" : "تعديل الحساب").setView(scrolled(box))
            .setPositiveButton("حفظ", (d, w) -> {
                String us = u.getText().toString().trim(), pa = p.getText().toString();
                if (us.isEmpty() || pa.isEmpty()) { Toast.makeText(this, "أدخل اسم المستخدم وكلمة المرور", Toast.LENGTH_SHORT).show(); return; }
                CredStore.Account a = new CredStore.Account(l.getText().toString().trim(), us, pa);
                List<CredStore.Account> all = creds.list();
                if (cur != null && idx < all.size()) all.set(idx, a); else all.add(a);
                creds.save(all);
                if (fillAfter || cur == null) fillLogin(a);
            })
            .setNegativeButton("إلغاء", null);
        if (cur != null) b.setNeutralButton("حذف", (d, w) -> new AlertDialog.Builder(this).setMessage("حذف هذا الحساب؟")
            .setPositiveButton("حذف", (d2, w2) -> { List<CredStore.Account> all = creds.list(); if (idx < all.size()) all.remove(idx); creds.save(all); })
            .setNegativeButton("إلغاء", null).show());
        b.show();
    }

    private EditText field(String hint, int type, String val) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setInputType(type);
        e.setText(val);
        e.setSingleLine(true);
        e.setMinHeight(dp(52));
        return e;
    }

    // ---------------- WebView الواجهة ----------------
    private void setupShell() {
        WebSettings s = shell.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        shell.addJavascriptInterface(new ShellBridge(), "AndroidBridge");
        shell.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return assetLoader.shouldInterceptRequest(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return !r.getUrl().getHost().equals("appassets.androidplatform.net");
            }
        });
        shell.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) { return chooseFile(cb, p); }
            @Override public boolean onJsConfirm(WebView v, String url, String msg, android.webkit.JsResult r) {
                new AlertDialog.Builder(MainActivity.this).setMessage(msg).setCancelable(false)
                    .setPositiveButton("موافق", (d, w) -> r.confirm()).setNegativeButton("إلغاء", (d, w) -> r.cancel()).show();
                return true;
            }
            @Override public boolean onJsAlert(WebView v, String url, String msg, android.webkit.JsResult r) {
                new AlertDialog.Builder(MainActivity.this).setMessage(msg).setCancelable(false).setPositiveButton("موافق", (d, w) -> r.confirm()).show();
                return true;
            }
        });
    }

    private boolean chooseFile(ValueCallback<Uri[]> cb, WebChromeClient.FileChooserParams p) {
        if (fileCb != null) fileCb.onReceiveValue(null);
        fileCb = cb;
        try {
            Intent i = p.createIntent();
            startActivityForResult(i, REQ_FILE);
        } catch (Exception e) { fileCb = null; return false; }
        return true;
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE && fileCb != null) {
            fileCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data));
            fileCb = null;
        } else super.onActivityResult(req, res, data);
    }

    // الجسر: صفحة المنظومة ← التطبيق
    private final class PortalBridge {
        @JavascriptInterface public void record(String json) {
            if (json != null && json.length() < 300) {
                if (json.contains("\"__logout\"")) runOnUiThread(() ->
                    showBusy(BusyOverlay.EXIT, "جارٍ تسجيل الخروج", "نُنهي الجلسة ونمسح بيانات هذا الحساب من التطبيق…", 15000));
                else if (json.contains("\"__loggedin\"")) runOnUiThread(() -> {
                    busy.update(BusyOverlay.SYNC, "تم الدخول بنجاح", "نحدّث قوائم النماذج والالتزامات من المنظومة…");
                    ui.removeCallbacks(busyTimeout);
                    ui.postDelayed(() -> hideBusy(true), 5500);
                });
            }
            runOnUiThread(() -> shell.evaluateJavascript("__core.fromPortal(" + json + ")", null));
        }
        @JavascriptInterface public void reply(String id, String json) {
            runOnUiThread(() -> shell.evaluateJavascript("__core.portalReply(" + JSONObject.quote(id) + "," + json + ")", null));
        }
        @JavascriptInterface public void busyLogin() { runOnUiThread(() -> showBusy(BusyOverlay.LOCK, "جارٍ تسجيل الدخول", "نتحقق من بيانات الحساب…\nمن فضلك انتظر لحظات", 30000)); }
        @JavascriptInterface public void loginFound() { runOnUiThread(MainActivity.this::onLoginFound); }
    }

    // الجسر: الواجهة ← التطبيق
    private final class ShellBridge {
        @JavascriptInterface public boolean portalReady() { return portalLoaded; }
        @JavascriptInterface public void toPortal(String id, String json) {
            runOnUiThread(() -> portal.evaluateJavascript(
                "(function(){if(window.__vtfApp){window.__vtfApp.handle(" + JSONObject.quote(id) + "," + JSONObject.quote(json) + ");}" +
                "else{PortalBridge.reply(" + JSONObject.quote(id) + ",JSON.stringify({ok:false,error:'صفحة المنظومة غير جاهزة: افتح تبويب «المنظومة» وسجّل الدخول أولًا.'}));}})();", null));
        }
        @JavascriptInterface public void badge(String text) {
            runOnUiThread(() -> { badgeView.setText(text); badgeView.setVisibility(text == null || text.isEmpty() ? View.GONE : View.VISIBLE); });
        }
        @JavascriptInterface public void selectTab(String name) {
            runOnUiThread(() -> { for (int i = 0; i < 4; i++) if (tabNames[i].equals(name)) select(i, false); });
        }
        @JavascriptInterface public void pageShown(String name) { }
        @JavascriptInterface public void reloadPortal() { runOnUiThread(() -> { if (portal != null) portal.reload(); }); }
        @JavascriptInterface public void saveBegin(String name, String mime) { saveBuf = new ByteArrayOutputStream(); saveName = name; saveMime = mime; }
        @JavascriptInterface public void saveChunk(String b64) {
            try { if (saveBuf != null) saveBuf.write(Base64.decode(b64, Base64.DEFAULT)); } catch (Exception e) { /* ignore */ }
        }
        @JavascriptInterface public void saveEnd() {
            final byte[] data = saveBuf == null ? new byte[0] : saveBuf.toByteArray();
            final String name = saveName, mime = saveMime;
            saveBuf = null;
            runOnUiThread(() -> saveToDownloads(name, mime, data));
        }
    }

    private void saveToDownloads(String name, String mime, byte[] data) {
        String safe = name == null ? "file" : name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (mime == null || mime.isEmpty() || mime.equals("application/octet-stream")) {
            if (safe.endsWith(".xlsx")) mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
            else if (safe.endsWith(".pdf")) mime = "application/pdf";
            else if (safe.endsWith(".zip")) mime = "application/zip";
            else if (safe.endsWith(".json")) mime = "application/json";
        }
        try {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/VTF1");
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("insert");
            try (OutputStream os = getContentResolver().openOutputStream(uri)) { os.write(data); }
            final Uri fu = uri; final String fm = mime;
            new AlertDialog.Builder(this).setTitle("تم حفظ الملف").setMessage(safe + "\nالمجلد: التنزيلات/VTF1")
                .setPositiveButton("فتح", (d, w) -> {
                    try { startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(fu, fm).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)); }
                    catch (Exception e) { Toast.makeText(this, "لا يوجد تطبيق لفتح هذا الملف", Toast.LENGTH_SHORT).show(); }
                })
                .setNeutralButton("مشاركة", (d, w) -> startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType(fm)
                    .putExtra(Intent.EXTRA_STREAM, fu).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), "مشاركة الملف")))
                .setNegativeButton("إغلاق", null).show();
        } catch (Exception e) {
            Toast.makeText(this, "تعذّر حفظ الملف: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private String readAsset(String path) {
        try (InputStream is = getAssets().open(path)) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = is.read(buf)) > 0) o.write(buf, 0, n);
            return o.toString("UTF-8");
        } catch (Exception e) { return ""; }
    }

    // ---------------- زر الرجوع ----------------
    @Override
    public void onBackPressed() {
        if (tab == 1) {
            if (portal.canGoBack()) { portal.goBack(); return; }
        } else {
            shell.evaluateJavascript("__core.back()", v -> {
                if ("true".equals(v)) return;
                if (tab != 0) select(0, true); else exitOnDouble();
            });
            return;
        }
        if (tab != 0) select(0, true); else exitOnDouble();
    }

    private void exitOnDouble() {
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) finish();
        else { lastBack = now; Toast.makeText(this, "اضغط رجوع مرة أخرى للخروج", Toast.LENGTH_SHORT).show(); }
    }

    @Override protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }
}
