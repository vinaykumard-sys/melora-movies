package com.freedooom.tv;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.animation.Interpolator;
import android.view.animation.PathInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.function.IntConsumer;

/** Shared presentation for playback and source selection. */
final class TvUi {
    static final int RED = 0xfff20d2d;
    static final int SURFACE = 0xff101010;
    static final int SURFACE_ELEVATED = 0xff171717;
    static final int BORDER = 0x1affffff;
    static final int MUTED = 0xff9a9aa4;
    static final int INK_DARK = 0xff050505;
    static final Interpolator EASE = new PathInterpolator(0.2f, 0f, 0f, 1f);

    private static volatile Typeface fontDisplay, fontSemi, fontMedium, fontRegular;

    private TvUi() {}

    /** Pre-warms native TTF fonts on a background thread during startup so dialogs/controls never stall the UI thread. */
    static void warmFonts(Context context) {
        if (context == null) return;
        Context app = context.getApplicationContext();
        display(app);
        semi(app);
        medium(app);
        regular(app);
    }

    private static Typeface loadFont(Context context, String asset, Typeface fallback) {
        try {
            return Typeface.createFromAsset(context.getApplicationContext().getAssets(), asset);
        } catch (Exception ignored) {
            return fallback;
        }
    }

    static Typeface display(Context context) {
        if (fontDisplay == null) {
            fontDisplay = loadFont(context, "fonts/plus-jakarta-sans-700.ttf", Typeface.DEFAULT_BOLD);
        }
        return fontDisplay;
    }

    static Typeface semi(Context context) {
        if (fontSemi == null) {
            fontSemi = loadFont(context, "fonts/inter-600.ttf", Typeface.DEFAULT_BOLD);
        }
        return fontSemi;
    }

    static Typeface medium(Context context) {
        if (fontMedium == null) {
            fontMedium = loadFont(context, "fonts/inter-500.ttf", Typeface.create("sans-serif-medium", Typeface.NORMAL));
        }
        return fontMedium;
    }

    static Typeface regular(Context context) {
        if (fontRegular == null) {
            fontRegular = loadFont(context, "fonts/inter-400.ttf", Typeface.DEFAULT);
        }
        return fontRegular;
    }

    private static int dp(Context context, int n) {
        return Math.round(n * context.getResources().getDisplayMetrics().density);
    }

    private static TextView text(Context context, String label, float size, int color, Typeface face) {
        TextView t = new TextView(context);
        t.setText(label);
        t.setTextSize(size);
        t.setTextColor(color);
        t.setTypeface(face);
        return t;
    }

    static final class Loading extends FrameLayout {
        final TextView status, detail, hint;

        Loading(Context context, String name, String message) {
            super(context);
            setFocusable(true);
            setClickable(true);
            setBackgroundColor(Color.BLACK);
            LinearLayout box = new LinearLayout(context);
            box.setGravity(Gravity.CENTER_HORIZONTAL);
            box.setOrientation(LinearLayout.VERTICAL);
            int pad = dp(context, 48);
            box.setPadding(pad, 0, pad, 0);

            TextView brand = text(context, "FREEDOOOM", 11, RED, semi(context));
            brand.setLetterSpacing(0.24f);
            brand.setGravity(Gravity.CENTER);
            LinearLayout.LayoutParams bp = new LinearLayout.LayoutParams(-2, -2);
            bp.bottomMargin = dp(context, 10);
            box.addView(brand, bp);

            TextView title = text(context, name == null || name.isEmpty() ? "Preparing playback" : name,
                    28, Color.WHITE, display(context));
            title.setLetterSpacing(-0.025f);
            title.setMaxLines(2);
            title.setEllipsize(TextUtils.TruncateAt.END);
            title.setGravity(Gravity.CENTER);
            box.addView(title);

            ProgressBar spinner = new ProgressBar(context);
            spinner.setIndeterminateTintList(ColorStateList.valueOf(RED));
            int size = dp(context, 44);
            LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(size, size);
            sp.topMargin = dp(context, 24);
            sp.bottomMargin = dp(context, 20);
            box.addView(spinner, sp);

            status = text(context, message, 16.5f, Color.WHITE, semi(context));
            detail = text(context, "", 14, MUTED, regular(context));
            hint = text(context, "Press Back to cancel", 13, 0xff8a8a8a, regular(context));
            detail.setPadding(0, dp(context, 7), 0, 0);
            hint.setPadding(0, dp(context, 28), 0, 0);
            for (TextView t : new TextView[]{status, detail, hint}) {
                t.setGravity(Gravity.CENTER);
                box.addView(t);
            }
            addView(box, new LayoutParams(-1, -2, Gravity.CENTER));
        }
    }

    private static GradientDrawable surface(Context a, int color, int strokeColor) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(color);
        bg.setCornerRadius(dp(a, 7));
        if (strokeColor != 0) bg.setStroke(Math.max(1, dp(a, 1)), strokeColor);
        return bg;
    }

    private static LayerDrawable drawerBackground(Context a) {
        ColorDrawable fill = new ColorDrawable(SURFACE);
        ColorDrawable border = new ColorDrawable(BORDER);
        LayerDrawable layer = new LayerDrawable(new android.graphics.drawable.Drawable[]{border, fill});
        layer.setLayerInset(1, Math.max(1, dp(a, 1)), 0, 0, 0);
        return layer;
    }

    /** Focus moves independently of the checked item. Only OK commits a choice. */
    static Dialog choices(Activity a, String title, String subtitle, String[] choices, int checked,
                          IntConsumer onChoose, Runnable onCancel) {
        Dialog dialog = new Dialog(a, android.R.style.Theme_Material_NoActionBar);
        Window window = dialog.getWindow();
        window.setGravity(Gravity.END);
        window.setBackgroundDrawable(drawerBackground(a));
        window.setDimAmount(.60f);
        window.setWindowAnimations(0);
        window.getDecorView().setSystemUiVisibility(a.getWindow().getDecorView().getSystemUiVisibility());
        dialog.setTitle(title);
        dialog.setOnCancelListener(d -> onCancel.run());

        LinearLayout panel = new LinearLayout(a);
        panel.setOrientation(LinearLayout.VERTICAL);
        int padH = dp(a, 28);
        panel.setPadding(padH, dp(a, 34), padH, dp(a, 22));

        TextView heading = text(a, title, 23, Color.WHITE, display(a));
        heading.setLetterSpacing(-0.024f);
        panel.addView(heading);
        if (subtitle != null && !subtitle.isEmpty()) {
            TextView explanation = text(a, subtitle, 13.5f, MUTED, regular(a));
            explanation.setLineSpacing(0, 1.32f);
            explanation.setPadding(0, dp(a, 8), 0, 0);
            panel.addView(explanation);
        }

        ScrollView scroll = new ScrollView(a);
        scroll.setFocusable(false);
        scroll.setVerticalScrollBarEnabled(false);
        LinearLayout list = new LinearLayout(a);
        list.setOrientation(LinearLayout.VERTICAL);
        list.setPadding(0, dp(a, 4), 0, dp(a, 12));
        scroll.addView(list);
        LinearLayout.LayoutParams content = new LinearLayout.LayoutParams(-1, 0, 1);
        content.topMargin = dp(a, 14);
        content.bottomMargin = dp(a, 8);
        panel.addView(scroll, content);

        View divider = new View(a);
        divider.setBackgroundColor(0x14ffffff);
        panel.addView(divider, new LinearLayout.LayoutParams(-1, Math.max(1, dp(a, 1))));

        LinearLayout footer = new LinearLayout(a);
        footer.setOrientation(LinearLayout.HORIZONTAL);
        footer.setGravity(Gravity.CENTER_VERTICAL);
        footer.setPadding(0, dp(a, 12), 0, 0);

        TextView back = footerButton(a, "←   Back");
        back.setOnClickListener(v -> dialog.cancel());
        footer.addView(back, new LinearLayout.LayoutParams(-2, -2));

        View spacer = new View(a);
        footer.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1));

        int initialIndex = checked >= 0 && checked < choices.length ? checked : 0;
        TextView counter = text(a, choices.length > 0 ? (initialIndex + 1) + " of " + choices.length : "", 12.5f, MUTED, regular(a));
        counter.setFontFeatureSettings("tnum");
        footer.addView(counter);
        panel.addView(footer, new LinearLayout.LayoutParams(-1, -2));

        for (int i = 0; i < choices.length; i++) {
            int index = i;
            View row = optionRow(a, choices[i], i == checked);
            row.setOnFocusChangeListener((v, hasFocus) -> {
                if (hasFocus) counter.setText((index + 1) + " of " + choices.length);
            });
            row.setOnClickListener(v -> {
                dialog.dismiss();
                onChoose.accept(index);
            });
            LinearLayout.LayoutParams slot = new LinearLayout.LayoutParams(-1, -2);
            slot.bottomMargin = dp(a, 3);
            list.addView(row, slot);
        }

        dialog.setContentView(panel);
        int width = Math.max(dp(a, 360), Math.round(a.getResources().getDisplayMetrics().widthPixels * .39f));
        window.setLayout(width, -1);
        dialog.show();
        View first = choices.length == 0 ? back :
                list.getChildAt(checked >= 0 && checked < choices.length ? checked : 0);
        first.requestFocus();
        if (ValueAnimator.areAnimatorsEnabled()) {
            panel.setTranslationX(width * .12f);
            panel.setAlpha(.7f);
            panel.animate().translationX(0).alpha(1).setDuration(240)
                    .setInterpolator(EASE).start();
        }
        return dialog;
    }

    private static View optionRow(Activity a, String title, boolean checked) {
        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(a, 46));
        row.setPadding(dp(a, 14), dp(a, 10), dp(a, 14), dp(a, 10));
        row.setFocusable(true);
        row.setClickable(true);
        row.setContentDescription(title);

        int[] focus = {android.R.attr.state_focused};
        int[] pressed = {android.R.attr.state_pressed};
        int[] rest = {};
        StateListDrawable bg = new StateListDrawable();
        bg.addState(focus, surface(a, Color.WHITE, 0));
        bg.addState(pressed, surface(a, 0xffeeeeee, 0));
        bg.addState(rest, surface(a, checked ? SURFACE_ELEVATED : Color.TRANSPARENT, checked ? 0x16ffffff : 0));
        row.setBackground(bg);

        ColorStateList ink = new ColorStateList(new int[][]{focus, pressed, rest},
                new int[]{INK_DARK, INK_DARK, Color.WHITE});

        TextView label = text(a, title, 14.5f, Color.WHITE, checked ? semi(a) : medium(a));
        label.setTextColor(ink);
        label.setDuplicateParentStateEnabled(true);
        label.setLineSpacing(0, 1.2f);
        row.addView(label, new LinearLayout.LayoutParams(0, -2, 1));

        if (checked) {
            TextView mark = text(a, "✓", 15, Color.WHITE, semi(a));
            mark.setTextColor(ink);
            mark.setDuplicateParentStateEnabled(true);
            mark.setPadding(dp(a, 12), 0, 0, 0);
            row.addView(mark);
        }
        return row;
    }

    private static TextView footerButton(Activity a, String label) {
        TextView btn = text(a, label, 13, 0xffe2e2e2, medium(a));
        btn.setGravity(Gravity.CENTER_VERTICAL);
        btn.setMinimumHeight(dp(a, 36));
        btn.setPadding(dp(a, 10), dp(a, 6), dp(a, 12), dp(a, 6));
        btn.setFocusable(true);
        btn.setClickable(true);
        int[] focus = {android.R.attr.state_focused};
        int[] pressed = {android.R.attr.state_pressed};
        int[] rest = {};
        StateListDrawable bg = new StateListDrawable();
        bg.addState(focus, surface(a, Color.WHITE, 0));
        bg.addState(pressed, surface(a, 0xffeeeeee, 0));
        bg.addState(rest, surface(a, Color.TRANSPARENT, 0));
        btn.setBackground(bg);
        btn.setTextColor(new ColorStateList(new int[][]{focus, pressed, rest},
                new int[]{INK_DARK, INK_DARK, 0xffe2e2e2}));
        return btn;
    }
}
