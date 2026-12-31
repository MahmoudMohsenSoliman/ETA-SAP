package com.vtf1.capture;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.view.Gravity;
import android.view.View;
import android.view.animation.LinearInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/** غطاء كامل يخفي صفحة المنظومة أثناء الدخول/الخروج/تحديث القوائم، مع حلقة تحميل متحركة. */
final class BusyOverlay extends FrameLayout {
    static final int LOCK = 0, EXIT = 1, SYNC = 2, CHECK = 3;

    private final Spinner spinner;
    private final TextView titleV, subV;
    private final Paint bg = new Paint();
    private ValueAnimator spin, pulse;
    private int generation = 0;

    BusyOverlay(Context c) {
        super(c);
        setClickable(true);          // يمنع لمس الصفحة خلف الغطاء
        setFocusable(true);
        setVisibility(GONE);
        setAlpha(0f);
        setWillNotDraw(false);
        float dp = c.getResources().getDisplayMetrics().density;

        LinearLayout col = new LinearLayout(c);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setGravity(Gravity.CENTER_HORIZONTAL);
        col.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        spinner = new Spinner(c, dp);
        col.addView(spinner, new LinearLayout.LayoutParams((int) (132 * dp), (int) (132 * dp)));

        titleV = new TextView(c);
        titleV.setTextColor(Color.WHITE);
        titleV.setTextSize(21);
        titleV.setTypeface(Typeface.DEFAULT_BOLD);
        titleV.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(-2, -2);
        tp.topMargin = (int) (28 * dp);
        col.addView(titleV, tp);

        subV = new TextView(c);
        subV.setTextColor(Color.parseColor("#B9E5CF"));
        subV.setTextSize(14);
        subV.setGravity(Gravity.CENTER);
        subV.setLineSpacing(0, 1.25f);
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(-2, -2);
        sp.topMargin = (int) (8 * dp);
        col.addView(subV, sp);

        Dots dots = new Dots(c, dp);
        LinearLayout.LayoutParams dp2 = new LinearLayout.LayoutParams((int) (60 * dp), (int) (12 * dp));
        dp2.topMargin = (int) (26 * dp);
        col.addView(dots, dp2);

        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        lp.leftMargin = lp.rightMargin = (int) (32 * dp);
        addView(col, lp);
    }

    @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
        bg.setShader(new LinearGradient(0, 0, w * 0.6f, h,
            new int[]{Color.parseColor("#0E8A56"), Color.parseColor("#0B7A4B"), Color.parseColor("#04301E")},
            new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP));
    }

    @Override protected void onDraw(Canvas cv) { cv.drawRect(0, 0, getWidth(), getHeight(), bg); }

    /** إظهار الغطاء برسالة وأيقونة. */
    void show(int icon, String title, String sub) {
        generation++;
        titleV.setText(title);
        subV.setText(sub);
        spinner.setIcon(icon);
        if (getVisibility() != VISIBLE) {
            setVisibility(VISIBLE);
            animate().cancel();
            animate().alpha(1f).setDuration(220).start();
        } else {
            animate().cancel();
            setAlpha(1f);
        }
        startAnim();
    }

    /** تحديث النص دون إعادة الظهور. */
    void update(int icon, String title, String sub) {
        if (getVisibility() != VISIBLE) { show(icon, title, sub); return; }
        titleV.setText(title);
        subV.setText(sub);
        spinner.setIcon(icon);
    }

    /** إخفاء بتلاشٍ ناعم، مع علامة ✓ قصيرة إن طُلب. */
    void hide(boolean withCheck) {
        if (getVisibility() != VISIBLE) return;
        final int g = ++generation;
        if (withCheck) {
            spinner.setIcon(CHECK);
            postDelayed(() -> { if (g == generation) fadeOut(); }, 650);
        } else fadeOut();
    }

    boolean isShown2() { return getVisibility() == VISIBLE; }

    private void fadeOut() {
        animate().cancel();
        animate().alpha(0f).setDuration(260).withEndAction(() -> { setVisibility(GONE); stopAnim(); }).start();
    }

    private void startAnim() {
        if (spin == null) {
            spin = ValueAnimator.ofFloat(0f, 360f);
            spin.setDuration(1300);
            spin.setRepeatCount(ValueAnimator.INFINITE);
            spin.setInterpolator(new LinearInterpolator());
            spin.addUpdateListener(a -> spinner.setAngle((float) a.getAnimatedValue()));
            pulse = ValueAnimator.ofFloat(0f, 1f);
            pulse.setDuration(1600);
            pulse.setRepeatCount(ValueAnimator.INFINITE);
            pulse.setRepeatMode(ValueAnimator.REVERSE);
            pulse.addUpdateListener(a -> spinner.setPulse((float) a.getAnimatedValue()));
        }
        if (!spin.isStarted()) { spin.start(); pulse.start(); }
    }

    private void stopAnim() {
        if (spin != null) { spin.cancel(); pulse.cancel(); spin = null; pulse = null; }
    }

    @Override protected void onDetachedFromWindow() { stopAnim(); super.onDetachedFromWindow(); }

    // ---- حلقة التحميل + الأيقونة المركزية ----
    private static final class Spinner extends View {
        private final Paint ring = new Paint(Paint.ANTI_ALIAS_FLAG), arc = new Paint(Paint.ANTI_ALIAS_FLAG),
            arc2 = new Paint(Paint.ANTI_ALIAS_FLAG), glow = new Paint(Paint.ANTI_ALIAS_FLAG),
            disc = new Paint(Paint.ANTI_ALIAS_FLAG), ic = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF r = new RectF(), r2 = new RectF();
        private final Path p = new Path();
        private float angle, pulse;
        private int icon = LOCK;
        private final float dp;

        Spinner(Context c, float dp) {
            super(c);
            this.dp = dp;
            ring.setStyle(Paint.Style.STROKE); ring.setStrokeWidth(5 * dp); ring.setColor(Color.argb(46, 255, 255, 255));
            arc.setStyle(Paint.Style.STROKE); arc.setStrokeWidth(5 * dp); arc.setStrokeCap(Paint.Cap.ROUND); arc.setColor(Color.WHITE);
            arc2.setStyle(Paint.Style.STROKE); arc2.setStrokeWidth(3 * dp); arc2.setStrokeCap(Paint.Cap.ROUND); arc2.setColor(Color.parseColor("#9BE0BC"));
            glow.setColor(Color.argb(40, 255, 255, 255));
            disc.setColor(Color.argb(255, 255, 255, 255));
            ic.setStyle(Paint.Style.STROKE); ic.setStrokeCap(Paint.Cap.ROUND); ic.setStrokeJoin(Paint.Join.ROUND);
            ic.setColor(Color.parseColor("#0B7A4B")); ic.setStrokeWidth(3.2f * dp);
        }

        void setAngle(float a) { angle = a; invalidate(); }
        void setPulse(float v) { pulse = v; invalidate(); }
        void setIcon(int i) { icon = i; invalidate(); }

        @Override protected void onDraw(Canvas c) {
            float cx = getWidth() / 2f, cy = getHeight() / 2f, R = Math.min(cx, cy) - 6 * dp;
            // هالة نابضة
            c.drawCircle(cx, cy, R * (0.66f + 0.10f * pulse), glow);
            // الحلقة
            r.set(cx - R, cy - R, cx + R, cy + R);
            c.drawCircle(cx, cy, R, ring);
            if (icon != CHECK) {
                c.drawArc(r, angle, 95, false, arc);
                float R2 = R - 11 * dp;
                r2.set(cx - R2, cy - R2, cx + R2, cy + R2);
                c.drawArc(r2, -angle * 1.6f + 180, 55, false, arc2);
            } else {
                c.drawCircle(cx, cy, R, arc);
            }
            // القرص المركزي
            float D = R * 0.55f;
            c.drawCircle(cx, cy, D, disc);
            drawIcon(c, cx, cy, D * 0.55f);
        }

        private void drawIcon(Canvas c, float cx, float cy, float s) {
            p.reset();
            if (icon == LOCK) {
                RectF body = new RectF(cx - s * 0.8f, cy - s * 0.05f, cx + s * 0.8f, cy + s * 0.85f);
                ic.setStyle(Paint.Style.FILL); c.drawRoundRect(body, s * 0.2f, s * 0.2f, ic);
                ic.setStyle(Paint.Style.STROKE);
                RectF sh = new RectF(cx - s * 0.5f, cy - s * 0.85f, cx + s * 0.5f, cy + s * 0.35f);
                p.moveTo(cx - s * 0.5f, cy - s * 0.05f); p.lineTo(cx - s * 0.5f, cy - s * 0.3f);
                p.arcTo(sh, 180, 180); p.lineTo(cx + s * 0.5f, cy - s * 0.05f);
                c.drawPath(p, ic);
            } else if (icon == EXIT) {
                // باب + سهم خارج
                p.moveTo(cx - s * 0.1f, cy - s * 0.8f); p.lineTo(cx - s * 0.8f, cy - s * 0.8f);
                p.lineTo(cx - s * 0.8f, cy + s * 0.8f); p.lineTo(cx - s * 0.1f, cy + s * 0.8f);
                p.moveTo(cx - s * 0.2f, cy); p.lineTo(cx + s * 0.8f, cy);
                p.moveTo(cx + s * 0.35f, cy - s * 0.45f); p.lineTo(cx + s * 0.8f, cy); p.lineTo(cx + s * 0.35f, cy + s * 0.45f);
                c.drawPath(p, ic);
            } else if (icon == SYNC) {
                RectF a = new RectF(cx - s * 0.7f, cy - s * 0.7f, cx + s * 0.7f, cy + s * 0.7f);
                p.addArc(a, 200, 140); c.drawPath(p, ic);
                p.reset(); p.addArc(a, 20, 140); c.drawPath(p, ic);
                p.reset(); p.moveTo(cx + s * 0.72f, cy - s * 0.55f); p.lineTo(cx + s * 0.62f, cy - s * 0.1f); p.lineTo(cx + s * 0.2f, cy - s * 0.3f);
                p.moveTo(cx - s * 0.72f, cy + s * 0.55f); p.lineTo(cx - s * 0.62f, cy + s * 0.1f); p.lineTo(cx - s * 0.2f, cy + s * 0.3f);
                c.drawPath(p, ic);
            } else {
                p.moveTo(cx - s * 0.65f, cy + s * 0.05f); p.lineTo(cx - s * 0.15f, cy + s * 0.55f); p.lineTo(cx + s * 0.7f, cy - s * 0.5f);
                c.drawPath(p, ic);
            }
        }
    }

    // ---- ثلاث نقاط نابضة ----
    private static final class Dots extends View {
        private final Paint pt = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float dp;
        Dots(Context c, float dp) { super(c); this.dp = dp; pt.setColor(Color.WHITE); }
        @Override protected void onDraw(Canvas c) {
            long t = System.currentTimeMillis();
            for (int i = 0; i < 3; i++) {
                float ph = (float) ((Math.sin((t / 260.0) - i * 0.9) + 1) / 2);
                pt.setAlpha((int) (70 + 185 * ph));
                c.drawCircle(getWidth() / 2f + (i - 1) * 20 * dp, getHeight() / 2f, (3f + 1.6f * ph) * dp, pt);
            }
            postInvalidateOnAnimation();
        }
    }
}
