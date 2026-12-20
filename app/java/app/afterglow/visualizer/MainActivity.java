package app.afterglow.visualizer;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.view.GestureDetector;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;

/**
 * Full-screen WebView that runs the visualizations from assets/web, plus the audio engine
 * and the input mapping for the RayNeo temple touchpad.
 *
 * Touchpad and keys are turned into five inputs for the page: next, prev, tap, long, back.
 */
public class MainActivity extends Activity {
    private static final int REQ_AUDIO = 1;

    private WebView web;
    private AudioEngine engine;
    private GestureDetector gestures;
    private volatile boolean menuOpen;
    private volatile String desiredSource;
    private boolean resumed;
    private boolean centerLongPressed;
    private float downX, downY;
    private boolean flung;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                | WindowManager.LayoutParams.FLAG_FULLSCREEN);

        engine = new AudioEngine(getApplicationContext());

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setFocusable(false);
        web.setFocusableInTouchMode(false);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "AndroidAudio");
        WebView.setWebContentsDebuggingEnabled(true);
        web.loadUrl("file:///android_asset/web/index.html");
        setContentView(web);

        gestures = new GestureDetector(this, new Gestures());
        gestures.setIsLongpressEnabled(true);
        hideSystemUi();
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        web.onResume();
        hideSystemUi();
        if (desiredSource != null && (needsNoPermission(desiredSource) || hasAudioPermission())) {
            engine.start(desiredSource);
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        engine.stop();
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        engine.stop();
        web.destroy();
        super.onDestroy();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }

    // ---- audio source and permission ----

    /** The built-in player reads its own samples and needs no microphone access. */
    private static boolean needsNoPermission(String src) {
        return "music".equals(src);
    }

    private boolean hasAudioPermission() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void selectSource(String src) {
        desiredSource = src;
        if (!resumed) return;
        if (needsNoPermission(src) || hasAudioPermission()) {
            engine.start(src);
        } else {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_AUDIO);
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != REQ_AUDIO) return;
        boolean granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (granted && desiredSource != null) engine.start(desiredSource);
        else if (!granted) engine.markNoPermission();
    }

    /** Called from JavaScript on the WebView's bridge thread. */
    final class Bridge {
        @JavascriptInterface
        public String frame() { return engine.frame(); }

        @JavascriptInterface
        public String status() { return engine.status(); }

        @JavascriptInterface
        public void setSource(final String src) { runOnUiThread(() -> selectSource(src)); }

        @JavascriptInterface
        public void setMenuOpen(boolean open) { menuOpen = open; }

        @JavascriptInterface
        public void musicSkip(int d) { engine.musicSkip(d); }

        @JavascriptInterface
        public void musicTogglePause() { engine.musicTogglePause(); }
    }

    // ---- input ----

    private void send(final String name) {
        runOnUiThread(() -> web.evaluateJavascript("window.viz && viz.input('" + name + "')", null));
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        handleMotion(e);
        return true;
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) {
        int src = e.getSource();
        boolean pad = (src & InputDevice.SOURCE_TOUCHPAD) == InputDevice.SOURCE_TOUCHPAD
                || (src & InputDevice.SOURCE_CLASS_POSITION) != 0;
        int action = e.getActionMasked();
        boolean contact = action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_MOVE
                || action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL;
        if (pad && contact) {
            handleMotion(e);
            return true;
        }
        return super.dispatchGenericMotionEvent(e);
    }

    private void handleMotion(MotionEvent e) {
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            downX = e.getX();
            downY = e.getY();
            flung = false;
        }
        gestures.onTouchEvent(e);
        if (action == MotionEvent.ACTION_UP && !flung) {
            // Slow swipes that are too gentle to count as a fling.
            float dx = e.getX() - downX, dy = e.getY() - downY;
            float min = 60 * getResources().getDisplayMetrics().density;
            if (Math.abs(dx) > min || Math.abs(dy) > min) swipe(dx, dy);
        }
    }

    private void swipe(float dx, float dy) {
        float d = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
        send(d > 0 ? "next" : "prev");
    }

    private final class Gestures extends GestureDetector.SimpleOnGestureListener {
        @Override
        public boolean onDown(MotionEvent e) { return true; }

        @Override
        public boolean onSingleTapConfirmed(MotionEvent e) {
            send("tap");
            return true;
        }

        @Override
        public boolean onDoubleTap(MotionEvent e) {
            if (menuOpen) send("back");
            else finish();
            return true;
        }

        @Override
        public void onLongPress(MotionEvent e) {
            flung = true; // the finger may drift during a long press; do not read it as a swipe
            send("long");
        }

        @Override
        public boolean onFling(MotionEvent e1, MotionEvent e2, float vx, float vy) {
            flung = true;
            swipe(vx, vy);
            return true;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        switch (keyCode) {
            case KeyEvent.KEYCODE_DPAD_RIGHT:
            case KeyEvent.KEYCODE_DPAD_DOWN:
                send("next");
                return true;
            case KeyEvent.KEYCODE_DPAD_LEFT:
            case KeyEvent.KEYCODE_DPAD_UP:
                send("prev");
                return true;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (event.getRepeatCount() == 0) centerLongPressed = false;
                event.startTracking();
                return true;
            case KeyEvent.KEYCODE_MENU:
                send("long");
                return true;
            case KeyEvent.KEYCODE_BACK:
                if (menuOpen) {
                    send("back");
                    return true;
                }
                break;
            default:
                break;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyLongPress(int keyCode, KeyEvent event) {
        if (isCenterKey(keyCode)) {
            centerLongPressed = true;
            send("long");
            return true;
        }
        return super.onKeyLongPress(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (isCenterKey(keyCode)) {
            if (!centerLongPressed && !event.isCanceled()) send("tap");
            centerLongPressed = false;
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_BACK && menuOpen) return true;
        return super.onKeyUp(keyCode, event);
    }

    private static boolean isCenterKey(int keyCode) {
        return keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_ENTER
                || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER;
    }
}
