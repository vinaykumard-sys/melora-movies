package com.freedooom.tv;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.Dialog;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.text.TextUtils;
import android.view.DisplayCutout;
import android.view.GestureDetector;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.Locale;
import java.util.function.Consumer;
import org.json.JSONArray;
import org.json.JSONObject;

/** Touch controls for native playback on phones and tablets. */
final class PlayerControls extends FrameLayout {
    private static final long AUTO_HIDE_MS = 3600L;

    private final Activity activity;
    private final Consumer<String> send;
    private final FrameLayout chrome;
    private final LinearLayout top, bottom;
    private final TextView title, info, elapsed, total, scrubLabel;
    private final Icon playPause, rewind, forward;
    private final Timeline timeline;
    private final TextView[] tabs;
    private final String[] keys = {"audio", "subs", "quality", "speed", "fit", "sources"};
    private final String[] names = {"Audio", "Subtitles", "Quality", "Speed", "Screen", "Streams"};
    private final TextView seekLeft, seekRight;
    private final GestureDetector gestures;
    private final ScaleGestureDetector pinch;
    private final Runnable hide = () -> setChromeVisible(false, true);
    private final Runnable hideLeft, hideRight;

    private JSONObject state = new JSONObject();
    private Dialog dialog;
    private boolean shown, introduced, pinching, compact;
    private int skipLeft, skipRight;
    private final int basePad;

    PlayerControls(Activity a, String heading, Consumer<String> control) {
        super(a);
        activity = a;
        send = control;
        basePad = dp(16);
        setClickable(true);
        setFocusable(false);

        // Skip feedback shown on either side when double-tapping.
        seekLeft = skipBubble();
        seekRight = skipBubble();
        addView(seekLeft, new LayoutParams(-2, -2, Gravity.CENTER_VERTICAL | Gravity.START));
        addView(seekRight, new LayoutParams(-2, -2, Gravity.CENTER_VERTICAL | Gravity.END));
        hideLeft = () -> fade(seekLeft, () -> skipLeft = 0);
        hideRight = () -> fade(seekRight, () -> skipRight = 0);

        chrome = new FrameLayout(a);
        chrome.setClipToPadding(false);
        addView(chrome, new LayoutParams(-1, -1));

        View scrimTop = new View(a);
        scrimTop.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
            new int[]{0xd9050505, 0x66050505, 0x00050505}));
        chrome.addView(scrimTop, new LayoutParams(-1, dp(148), Gravity.TOP));
        View scrimBottom = new View(a);
        scrimBottom.setBackground(new GradientDrawable(GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{0xf0050505, 0x99050505, 0x00050505}));
        chrome.addView(scrimBottom, new LayoutParams(-1, dp(210), Gravity.BOTTOM));
        View dim = new View(a);
        dim.setBackgroundColor(0x59050505);
        chrome.addView(dim, new LayoutParams(-1, -1));

        // Top bar: back, title and audio/quality summary, picture-in-picture, quick CC & quality.
        top = new LinearLayout(a);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        chrome.addView(top, new LayoutParams(-1, -2, Gravity.TOP));
        Icon back = new Icon(a, Icon.BACK);
        back.setContentDescription("Back");
        back.setOnClickListener(v -> activity.onBackPressed());
        top.addView(back, new LinearLayout.LayoutParams(dp(48), dp(48)));
        LinearLayout titles = new LinearLayout(a);
        titles.setOrientation(LinearLayout.VERTICAL);
        titles.setPadding(dp(6), 0, dp(8), 0);
        top.addView(titles, new LinearLayout.LayoutParams(0, -2, 1));
        title = text(17);
        title.setText(heading);
        title.setTypeface(TvUi.display(a));
        title.setSingleLine(true);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setShadowLayer(dp(4), 0, dp(1), 0xb0000000);
        titles.addView(title);
        info = text(12.5f);
        info.setTextColor(0xffb8b8c4);
        info.setTypeface(TvUi.medium(a));
        info.setSingleLine(true);
        info.setEllipsize(TextUtils.TruncateAt.END);
        info.setFontFeatureSettings("tnum");
        titles.addView(info);
        if (MainActivity.canUsePip(a)) {
            Icon pip = new Icon(a, Icon.PIP);
            pip.setContentDescription("Picture in picture");
            pip.setOnClickListener(v -> ((MainActivity) activity).enterPip());
            top.addView(pip, new LinearLayout.LayoutParams(dp(46), dp(46)));
        }
        TextView ccQuick = pill("CC");
        ccQuick.setPadding(dp(11), 0, dp(11), 0);
        ccQuick.setContentDescription("Subtitles");
        ccQuick.setOnClickListener(v -> openChoices(1));
        LinearLayout.LayoutParams ccLp = new LinearLayout.LayoutParams(-2, dp(34));
        ccLp.leftMargin = dp(4);
        top.addView(ccQuick, ccLp);

        // Center transport: rewind 10, play/pause, forward 10.
        LinearLayout center = new LinearLayout(a);
        center.setOrientation(LinearLayout.HORIZONTAL);
        center.setGravity(Gravity.CENTER);
        chrome.addView(center, new LayoutParams(-2, -2, Gravity.CENTER));
        rewind = new Icon(a, Icon.REWIND);
        rewind.setContentDescription("Back 10 seconds");
        rewind.setOnClickListener(v -> { send.accept("rewind"); bump(); });
        playPause = new Icon(a, Icon.PAUSE);
        playPause.setContentDescription("Pause");
        GradientDrawable ppBg = new GradientDrawable();
        ppBg.setShape(GradientDrawable.OVAL);
        ppBg.setColor(0x38ffffff);
        ppBg.setStroke(Math.max(1, dp(1)), 0x28ffffff);
        playPause.setBackground(ppBg);
        playPause.setOnClickListener(v -> {
            if (ValueAnimator.areAnimatorsEnabled()) {
                v.animate().scaleX(0.88f).scaleY(0.88f).setDuration(75).withEndAction(() ->
                    v.animate().scaleX(1f).scaleY(1f).setDuration(130).setInterpolator(TvUi.EASE).start()
                ).start();
            }
            send.accept("toggle");
            bump();
        });
        forward = new Icon(a, Icon.FORWARD);
        forward.setContentDescription("Forward 10 seconds");
        forward.setOnClickListener(v -> { send.accept("forward"); bump(); });
        LinearLayout.LayoutParams side = new LinearLayout.LayoutParams(dp(56), dp(56));
        LinearLayout.LayoutParams mid = new LinearLayout.LayoutParams(dp(76), dp(76));
        mid.leftMargin = mid.rightMargin = dp(44);
        center.addView(rewind, side);
        center.addView(playPause, mid);
        center.addView(forward, new LinearLayout.LayoutParams(dp(56), dp(56)));

        // Bottom: timeline with times, then settings pills.
        bottom = new LinearLayout(a);
        bottom.setOrientation(LinearLayout.VERTICAL);
        chrome.addView(bottom, new LayoutParams(-1, -2, Gravity.BOTTOM));

        scrubLabel = text(15);
        scrubLabel.setTypeface(TvUi.semi(a));
        scrubLabel.setFontFeatureSettings("tnum");
        scrubLabel.setGravity(Gravity.CENTER);
        scrubLabel.setPadding(dp(12), dp(5), dp(12), dp(5));
        GradientDrawable sb = new GradientDrawable();
        sb.setColor(0xe6161616);
        sb.setCornerRadius(dp(8));
        scrubLabel.setBackground(sb);
        scrubLabel.setVisibility(INVISIBLE);
        LinearLayout.LayoutParams slp = new LinearLayout.LayoutParams(-2, -2);
        slp.gravity = Gravity.CENTER_HORIZONTAL;
        slp.bottomMargin = dp(4);
        bottom.addView(scrubLabel, slp);

        LinearLayout bar = new LinearLayout(a);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bottom.addView(bar, new LinearLayout.LayoutParams(-1, dp(44)));
        elapsed = timeText();
        total = timeText();
        timeline = new Timeline(a);
        timeline.setContentDescription("Timeline");
        bar.addView(elapsed, new LinearLayout.LayoutParams(-2, -2));
        bar.addView(timeline, new LinearLayout.LayoutParams(0, -1, 1));
        bar.addView(total, new LinearLayout.LayoutParams(-2, -2));

        HorizontalScrollView tabScroll = new HorizontalScrollView(a);
        tabScroll.setHorizontalScrollBarEnabled(false);
        tabScroll.setOverScrollMode(OVER_SCROLL_NEVER);
        LinearLayout row = new LinearLayout(a);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        tabScroll.addView(row);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(-2, -2);
        rowLp.gravity = Gravity.CENTER_HORIZONTAL;
        rowLp.topMargin = dp(2);
        bottom.addView(tabScroll, rowLp);
        tabs = new TextView[names.length];
        for (int i = 0; i < names.length; i++) {
            int index = i;
            TextView t = tabs[i] = pill(names[i]);
            t.setOnClickListener(v -> openChoices(index));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, dp(40));
            lp.rightMargin = i == names.length - 1 ? 0 : dp(8);
            row.addView(t, lp);
        }

        gestures = new GestureDetector(a, new GestureDetector.SimpleOnGestureListener() {
            @Override public boolean onDown(MotionEvent e) { return true; }
            @Override public boolean onSingleTapConfirmed(MotionEvent e) {
                if (skipLeft > 0 || skipRight > 0) return true;
                setChromeVisible(!shown, true);
                return true;
            }
            @Override public boolean onDoubleTap(MotionEvent e) {
                float third = getWidth() / 3f;
                if (e.getX() < third) skip(false);
                else if (e.getX() > getWidth() - third) skip(true);
                else { send.accept("toggle"); bump(); }
                return true;
            }
        });
        pinch = new ScaleGestureDetector(a, new ScaleGestureDetector.SimpleOnScaleGestureListener() {
            private float scale = 1f;
            @Override public boolean onScaleBegin(ScaleGestureDetector d) { scale = 1f; pinching = true; return true; }
            @Override public boolean onScale(ScaleGestureDetector d) { scale *= d.getScaleFactor(); return true; }
            @Override public void onScaleEnd(ScaleGestureDetector d) {
                if (scale > 1.08f) send.accept("fit:1");
                else if (scale < 0.92f) send.accept("fit:0");
            }
        });

        chrome.setAlpha(0f);
        chrome.setVisibility(INVISIBLE);
        applyPadding(0, 0, 0, 0);
    }

    // ---- public API used by NativePlayer and MainActivity ----

    boolean active() { return shown; }

    int panelHeight() { return shown ? bottom.getHeight() + dp(12) : 0; }

    void update(JSONObject next) {
        state = next;
        if (!introduced && state.optInt("duration") > 0) {
            introduced = true;
            setChromeVisible(true, true);
        }
        render();
    }

    void ended() {
        setChromeVisible(true, false);
        render();
    }

    /** Hardware keys (keyboards, Bluetooth remotes): arrows skip, settings keys open menus. */
    boolean key(KeyEvent e) {
        int code = e.getKeyCode();
        if (code == KeyEvent.KEYCODE_CAPTIONS || code == KeyEvent.KEYCODE_MEDIA_AUDIO_TRACK) {
            if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
                openChoices(code == KeyEvent.KEYCODE_CAPTIONS ? 1 : 0);
            }
            return true;
        }
        if (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT) {
            if (e.getAction() == KeyEvent.ACTION_DOWN) {
                send.accept(code == KeyEvent.KEYCODE_DPAD_LEFT ? "rewind" : "forward");
                setChromeVisible(true, true);
            }
            return true;
        }
        if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN) {
            if (e.getAction() == KeyEvent.ACTION_DOWN) setChromeVisible(true, true);
            return true;
        }
        return false;
    }

    /** Back always leaves the player; menus are dialogs and close themselves. */
    boolean back() { return false; }

    /** Hides every control while in picture-in-picture. */
    void setPictureInPicture(boolean pip) {
        if (pip) {
            if (dialog != null) dialog.dismiss();
            removeCallbacks(hide);
            chrome.animate().cancel();
            chrome.setAlpha(0f);
            chrome.setVisibility(INVISIBLE);
            shown = false;
            setVisibility(GONE);
        } else {
            setVisibility(VISIBLE);
            setChromeVisible(true, true);
        }
    }

    void dispose() {
        chrome.animate().cancel();
        removeCallbacks(hide);
        removeCallbacks(hideLeft);
        removeCallbacks(hideRight);
        if (dialog != null) dialog.dismiss();
    }

    // ---- touch ----

    @Override public boolean onTouchEvent(MotionEvent e) {
        pinch.onTouchEvent(e);
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN) pinching = false;
        if (pinching || e.getPointerCount() > 1) return true;
        gestures.onTouchEvent(e);
        return true;
    }

    @Override public WindowInsets onApplyWindowInsets(WindowInsets insets) {
        int l = 0, t = 0, r = 0, b = 0;
        if (android.os.Build.VERSION.SDK_INT >= 28) {
            DisplayCutout cut = insets.getDisplayCutout();
            if (cut != null) {
                l = cut.getSafeInsetLeft();
                t = cut.getSafeInsetTop();
                r = cut.getSafeInsetRight();
                b = cut.getSafeInsetBottom();
            }
        }
        applyPadding(l, t, r, b);
        return insets;
    }

    @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        compact = h < dp(360) || w < dp(480);
        // Resizing children inside a layout pass leaves the centre row with its stale
        // measured width (the forward button got clipped after rotating), so re-layout next frame.
        post(this::sizeTransport);
    }

    private void sizeTransport() {
        float s = compact ? 0.82f : 1f;
        scaleIcon(rewind, 56 * s);
        scaleIcon(forward, 56 * s);
        scaleIcon(playPause, 76 * s);
        LinearLayout.LayoutParams mid = (LinearLayout.LayoutParams) playPause.getLayoutParams();
        mid.leftMargin = mid.rightMargin = dp(compact ? 28 : 44);
        playPause.setLayoutParams(mid);
        ((View) playPause.getParent()).requestLayout();
    }

    private void scaleIcon(View v, float sizeDp) {
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) v.getLayoutParams();
        lp.width = lp.height = dp(Math.round(sizeDp));
        v.setLayoutParams(lp);
    }

    private void applyPadding(int l, int t, int r, int b) {
        int side = basePad + dp(8);
        top.setPadding(Math.max(side, l + dp(8)), Math.max(dp(10), t + dp(6)), Math.max(side, r + dp(8)), 0);
        bottom.setPadding(Math.max(side, l + dp(8)), 0, Math.max(side, r + dp(8)), Math.max(dp(14), b + dp(10)));
    }

    private void skip(boolean ahead) {
        if (!state.optBoolean("seekable", true)) {
            send.accept(ahead ? "forward" : "rewind");
            return;
        }
        send.accept(ahead ? "forward" : "rewind");
        TextView bubble = ahead ? seekRight : seekLeft;
        Runnable hider = ahead ? hideRight : hideLeft;
        int total = ahead ? (skipRight += 10) : (skipLeft += 10);
        bubble.setText(ahead ? ("+" + total + "s  »") : ("«  −" + total + "s"));
        bubble.animate().cancel();
        bubble.setAlpha(1f);
        bubble.setVisibility(VISIBLE);
        removeCallbacks(hider);
        postDelayed(hider, 700L);
    }

    private void bump() {
        removeCallbacks(hide);
        if (shouldAutoHide()) postDelayed(hide, AUTO_HIDE_MS);
    }

    private boolean shouldAutoHide() {
        return !state.optBoolean("paused") && !state.optBoolean("ended") && !timeline.dragging && dialog == null;
    }

    private void setChromeVisible(boolean visible, boolean animate) {
        removeCallbacks(hide);
        if (visible == shown && (!visible || chrome.getVisibility() == VISIBLE)) {
            if (visible) bump();
            return;
        }
        shown = visible;
        chrome.animate().cancel();
        boolean anim = animate && ValueAnimator.areAnimatorsEnabled();
        if (visible) {
            chrome.setVisibility(VISIBLE);
            render();
            if (anim) chrome.animate().alpha(1f).setDuration(160).setInterpolator(TvUi.EASE).start();
            else chrome.setAlpha(1f);
            bump();
        } else if (anim) {
            chrome.animate().alpha(0f).setDuration(200).setInterpolator(TvUi.EASE)
                .withEndAction(() -> { if (!shown) chrome.setVisibility(INVISIBLE); }).start();
        } else {
            chrome.setAlpha(0f);
            chrome.setVisibility(INVISIBLE);
        }
    }

    private void render() {
        int duration = Math.max(0, state.optInt("duration"));
        int position = Math.max(0, state.optInt("time"));
        boolean seekable = state.optBoolean("seekable", true) && duration > 0;
        boolean ended = state.optBoolean("ended");
        boolean paused = state.optBoolean("paused");
        boolean buffering = state.optBoolean("buffering");

        timeline.setEnabled(seekable);
        timeline.setRange(position, duration);
        if (!timeline.dragging) elapsed.setText(time(position));
        total.setText(duration > 0 ? time(duration) : "--:--");

        playPause.setKind(ended ? Icon.REPLAY : paused ? Icon.PLAY : Icon.PAUSE);
        playPause.setContentDescription(ended ? "Replay" : paused ? "Play" : "Pause");
        playPause.setVisibility(buffering && !paused ? INVISIBLE : VISIBLE);
        rewind.setAlpha(seekable ? 1f : 0.35f);
        forward.setAlpha(seekable ? 1f : 0.35f);

        StringBuilder meta = new StringBuilder();
        String qTag = state.optString("qualityTag", "");
        int height = state.optInt("height");
        if (qTag.isEmpty() && height > 0) qTag = height + "p";
        if (!qTag.isEmpty()) meta.append(qTag);
        String audio = state.optString("activeAudio", "");
        if (!audio.isEmpty() && !audio.startsWith("Track ")) {
            if (meta.length() > 0) meta.append("  ·  ");
            meta.append(audio);
        }
        if (duration > 0) {
            if (meta.length() > 0) meta.append("  ·  ");
            meta.append(seekable ? "Seekable" : "No seek");
        }
        info.setText(meta);
        info.setVisibility(meta.length() > 0 ? VISIBLE : GONE);

        JSONArray sources = state.optJSONArray("sources");
        tabs[5].setVisibility(sources != null && sources.length() > 0 ? VISIBLE : GONE);
    }

    boolean choosing() { return dialog != null && dialog.isShowing(); }

    private void openChoices(int tab) {
        String key = keys[tab];
        JSONArray list = state.optJSONArray(key);
        java.util.function.IntConsumer pick = "sources".equals(key)
            ? ((MainActivity) activity).sourcePicker() : i -> send.accept(key + ":" + i);
        int count = list == null ? 0 : list.length();
        String[] labels = new String[count];
        for (int i = 0; i < count; i++) labels[i] = list.optString(i);
        int active = state.optInt(key + "Index", -1);
        if ("sources".equals(key) && active >= 0 && active < count && state.optBoolean("rendered")) {
            String[] lines = labels[active].split("\n", 2);
            if (lines.length == 2) {
                String actual = state.optString("qualityTag", "");
                if (actual.isEmpty()) actual = "Unknown";
                String languages = state.optString("currentLanguages", "");
                if (!languages.isEmpty()) lines[1] = "Audio  " + languages;
                int w = state.optInt("width"), h = state.optInt("height");
                if (w > 0 && h > 0) actual += " (" + w + "×" + h + ")";
                labels[active] = actual + (state.optBoolean("seekable") ? "  ·  Seekable" : "  ·  No seek")
                    + "\n" + lines[1];
            }
        }
        String heading = "audio".equals(key) ? "Audio track" : names[tab];
        String note = count == 0 ? "No options are available for this title." : null;
        if ("sources".equals(key)) {
            String audio = state.optString("activeAudio", "");
            String languages = state.optString("sourceLanguages", "");
            if (!audio.isEmpty()) note = "Playing · " + audio;
            if (!languages.isEmpty()) note = (note == null ? "" : note + "\n") + "Available audio · " + languages;
        }
        removeCallbacks(hide);
        if (dialog != null) dialog.dismiss();
        dialog = TvUi.choices(activity, heading, note, labels, active, i -> {
            dialog = null;
            pick.accept(i);
            bump();
        }, () -> {
            dialog = null;
            bump();
        });
        dialog.setOnDismissListener(d -> {
            dialog = null;
            bump();
            ((MainActivity) activity).applySystemUi();
        });
    }

    // ---- small builders ----

    private int dp(float n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private TextView text(float size) {
        TextView t = new TextView(activity);
        t.setTextSize(size);
        t.setTextColor(0xffffffff);
        return t;
    }

    private TextView timeText() {
        TextView t = text(13);
        t.setTypeface(TvUi.medium(activity));
        t.setFontFeatureSettings("tnum");
        t.setMinWidth(dp(52));
        t.setGravity(Gravity.CENTER);
        t.setShadowLayer(dp(3), 0, dp(1), 0xa0000000);
        return t;
    }

    private TextView skipBubble() {
        TextView t = text(15);
        t.setTypeface(TvUi.semi(activity));
        t.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0x99000000);
        bg.setCornerRadius(dp(99));
        t.setBackground(bg);
        t.setVisibility(GONE);
        LayoutParams lp = new LayoutParams(-2, -2);
        t.setLayoutParams(lp);
        return t;
    }

    private void fade(View v, Runnable end) {
        if (!ValueAnimator.areAnimatorsEnabled()) { v.setVisibility(GONE); end.run(); return; }
        v.animate().alpha(0f).setDuration(220).withEndAction(() -> { v.setVisibility(GONE); end.run(); }).start();
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        // Keep skip bubbles a comfortable distance from the edges.
        int inset = (r - l) / 7;
        seekLeft.offsetLeftAndRight(inset - seekLeft.getLeft());
        seekRight.offsetLeftAndRight((r - l - inset) - seekRight.getRight());
    }

    private TextView pill(String label) {
        TextView t = text(13.5f);
        t.setText(label);
        t.setTypeface(TvUi.medium(activity));
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(16), 0, dp(16), 0);
        t.setClickable(true);
        GradientDrawable rest = new GradientDrawable();
        rest.setColor(0x26ffffff);
        rest.setStroke(Math.max(1, dp(1)), 0x1fffffff);
        rest.setCornerRadius(dp(99));
        GradientDrawable down = new GradientDrawable();
        down.setColor(0xffffffff);
        down.setCornerRadius(dp(99));
        StateListDrawable bg = new StateListDrawable();
        bg.addState(new int[]{android.R.attr.state_pressed}, down);
        bg.addState(new int[]{android.R.attr.state_focused}, down);
        bg.addState(new int[]{}, rest);
        t.setBackground(bg);
        t.setTextColor(new android.content.res.ColorStateList(
            new int[][]{{android.R.attr.state_pressed}, {android.R.attr.state_focused}, {}},
            new int[]{TvUi.INK_DARK, TvUi.INK_DARK, 0xffffffff}));
        return t;
    }

    private static String time(int seconds) {
        int h = seconds / 3600, m = seconds / 60 % 60, s = seconds % 60;
        return h > 0 ? String.format(Locale.ROOT, "%d:%02d:%02d", h, m, s)
            : String.format(Locale.ROOT, "%d:%02d", m, s);
    }

    /** Draggable timeline. Dragging previews the target time and seeks on release. */
    private final class Timeline extends View {
        private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
        private int position, duration, target = -1;
        boolean dragging;

        Timeline(android.content.Context c) {
            super(c);
            setClickable(true);
        }

        void setRange(int pos, int dur) {
            position = pos;
            duration = dur;
            invalidate();
        }

        private int at(float x) {
            float pad = dp(10);
            float f = (x - pad) / Math.max(1f, getWidth() - 2 * pad);
            return Math.max(0, Math.min(Math.max(0, duration - 1), Math.round(f * duration)));
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if (!isEnabled() || duration <= 0) {
                if (e.getAction() == MotionEvent.ACTION_UP) send.accept("seek:" + position);
                return true;
            }
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    getParent().requestDisallowInterceptTouchEvent(true);
                    dragging = true;
                    removeCallbacks(hide);
                    // fall through
                case MotionEvent.ACTION_MOVE:
                    target = at(e.getX());
                    elapsed.setText(time(target));
                    scrubLabel.setText(time(target) + "  /  " + time(duration));
                    scrubLabel.setVisibility(VISIBLE);
                    invalidate();
                    return true;
                case MotionEvent.ACTION_UP:
                    if (target >= 0) {
                        send.accept("seek:" + target);
                        position = target;
                    }
                    // fall through
                case MotionEvent.ACTION_CANCEL:
                    dragging = false;
                    target = -1;
                    scrubLabel.setVisibility(INVISIBLE);
                    invalidate();
                    bump();
                    return true;
            }
            return true;
        }

        @Override protected void onDraw(Canvas canvas) {
            float pad = dp(10), mid = getHeight() / 2f, end = getWidth() - pad;
            int shown = dragging && target >= 0 ? target : position;
            float x = pad + (end - pad) * shown / Math.max(1, duration);
            ink.setStyle(Paint.Style.STROKE);
            ink.setStrokeCap(Paint.Cap.ROUND);
            ink.setStrokeWidth(dp(dragging ? 6 : 4));
            ink.setColor(0x4dffffff);
            canvas.drawLine(pad, mid, end, mid, ink);
            if (!isEnabled()) return;
            ink.setColor(TvUi.RED);
            canvas.drawLine(pad, mid, Math.max(pad, x), mid, ink);
            ink.setStyle(Paint.Style.FILL);
            if (dragging) {
                ink.setColor(0xffffffff);
                canvas.drawCircle(x, mid, dp(12), ink);
            }
            ink.setColor(TvUi.RED);
            canvas.drawCircle(x, mid, dp(dragging ? 9 : 7), ink);
        }
    }

    /** Vector-drawn control icons so they stay crisp at any density. */
    static final class Icon extends View {
        static final int BACK = 0, PLAY = 1, PAUSE = 2, REWIND = 3, FORWARD = 4, REPLAY = 5, PIP = 6;
        private final Paint ink = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        private final RectF box = new RectF();
        private int kind;

        Icon(android.content.Context c, int kind) {
            super(c);
            this.kind = kind;
            setClickable(true);
            setFocusable(true);
            GradientDrawable press = new GradientDrawable();
            press.setShape(GradientDrawable.OVAL);
            press.setColor(0x33ffffff);
            StateListDrawable bg = new StateListDrawable();
            bg.addState(new int[]{android.R.attr.state_pressed}, press);
            bg.addState(new int[]{android.R.attr.state_focused}, press);
            setBackground(bg);
        }

        void setKind(int k) {
            if (k != kind) { kind = k; invalidate(); }
        }

        @Override protected void onDraw(Canvas c) {
            float s = Math.min(getWidth(), getHeight()) / 24f;
            c.save();
            c.translate((getWidth() - 24 * s) / 2f, (getHeight() - 24 * s) / 2f);
            c.scale(s, s);
            ink.setColor(0xffffffff);
            ink.setShadowLayer(1.2f, 0, .3f, 0x80000000);
            ink.setStrokeCap(Paint.Cap.ROUND);
            ink.setStrokeJoin(Paint.Join.ROUND);
            path.reset();
            switch (kind) {
                case BACK:
                    ink.setStyle(Paint.Style.STROKE);
                    ink.setStrokeWidth(2.1f);
                    path.moveTo(14.5f, 5.5f); path.lineTo(8f, 12f); path.lineTo(14.5f, 18.5f);
                    c.drawPath(path, ink);
                    break;
                case PLAY:
                    ink.setStyle(Paint.Style.FILL);
                    path.moveTo(8.2f, 4.8f); path.lineTo(19.4f, 12f); path.lineTo(8.2f, 19.2f); path.close();
                    c.drawPath(path, ink);
                    break;
                case PAUSE:
                    ink.setStyle(Paint.Style.FILL);
                    box.set(6.5f, 5f, 10.3f, 19f); c.drawRoundRect(box, 1f, 1f, ink);
                    box.set(13.7f, 5f, 17.5f, 19f); c.drawRoundRect(box, 1f, 1f, ink);
                    break;
                case REWIND:
                case FORWARD:
                case REPLAY: {
                    boolean fwd = kind == FORWARD;
                    ink.setStyle(Paint.Style.STROKE);
                    ink.setStrokeWidth(1.7f);
                    box.set(3.5f, 3.5f, 20.5f, 20.5f);
                    if (fwd) c.drawArc(box, -60f, 300f, false, ink);
                    else c.drawArc(box, 240f, -300f, false, ink);
                    // arrow head at the open end of the arc
                    ink.setStyle(Paint.Style.FILL);
                    if (fwd) { path.moveTo(16.6f, 1.6f); path.lineTo(20.6f, 4.9f); path.lineTo(15.4f, 6.6f); }
                    else { path.moveTo(7.4f, 1.6f); path.lineTo(3.4f, 4.9f); path.lineTo(8.6f, 6.6f); }
                    path.close();
                    c.drawPath(path, ink);
                    if (kind != REPLAY) {
                        ink.setTextSize(7.4f);
                        ink.setTextAlign(Paint.Align.CENTER);
                        ink.setTypeface(TvUi.semi(getContext()));
                        c.drawText("10", 12f, 14.7f, ink);
                    }
                    break;
                }
                case PIP:
                    ink.setStyle(Paint.Style.STROKE);
                    ink.setStrokeWidth(1.8f);
                    box.set(3f, 5f, 21f, 19f); c.drawRoundRect(box, 2f, 2f, ink);
                    ink.setStyle(Paint.Style.FILL);
                    box.set(12f, 11.5f, 18.5f, 16.5f); c.drawRoundRect(box, 1f, 1f, ink);
                    break;
            }
            c.restore();
        }
    }
}
