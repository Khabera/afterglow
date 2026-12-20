package app.afterglow.visualizer;

import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.audiofx.Visualizer;
import android.os.SystemClock;
import android.util.Base64;

/**
 * Reads audio from one of three sources and turns each request into a 1024-byte frame:
 * 512 spectrum bytes (dB mapped to 0..255) followed by 512 waveform bytes (128 = silence).
 *
 * "playback": android.media.audiofx.Visualizer on the output mix (session 0), which sees
 *             whatever music app is playing on the glasses.
 * "mic":      AudioRecord from the microphone, with an FFT computed here.
 * "music":    the app's own player (MusicPlayer), analyzed from the decoded samples at
 *             the playback position, so the spectrum is exact and in sync.
 */
final class AudioEngine {
    private static final int N = 1024;
    private static final int BINS = 512;
    private static final int RATE = 44100;

    private final byte[] out = new byte[BINS * 2];
    private final float[] re = new float[N];
    private final float[] im = new float[N];
    private final float[] hann = new float[N];
    private final float[] ring = new float[N];
    private final float[] snap = new float[N];
    private final Object ringLock = new Object();
    private int ringPos;
    private float micPeak = 0.05f;
    private int micSource = MediaRecorder.AudioSource.MIC;
    private volatile double micSum;
    private volatile long micCount;

    private final AudioManager audioManager;
    private final MusicPlayer music;
    private boolean musicOn;
    private Visualizer visualizer;
    private byte[] vFft;
    private byte[] vWave;
    private long lastSoundMs;
    private long lastRestartMs;

    private AudioRecord record;
    private Thread micThread;
    private volatile boolean micRunning;

    private int generation;
    private volatile String latest = "";

    private String source = "none";
    private String state = "idle";
    private String message = "";

    AudioEngine(Context context) {
        audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        music = new MusicPlayer(context);
        for (int i = 0; i < N; i++) {
            hann[i] = (float) (0.5 * (1 - Math.cos(2 * Math.PI * i / (N - 1))));
        }
        clearOut();
        latest = Base64.encodeToString(out, Base64.NO_WRAP);
    }

    synchronized void start(String src) {
        stop();
        if (src != null && src.startsWith("mic")) {
            // "mic" uses the default mode; "mic:<n>" picks a MediaRecorder.AudioSource for testing.
            int mode = MediaRecorder.AudioSource.MIC;
            if (src.startsWith("mic:")) {
                try { mode = Integer.parseInt(src.substring(4)); } catch (NumberFormatException ignored) { }
            }
            micSource = mode;
            startMic();
        } else if ("music".equals(src)) {
            startMusic();
        } else {
            startPlayback();
        }
        final int gen = generation;
        Thread t = new Thread(() -> captureLoop(gen), "afterglow-capture");
        t.setDaemon(true);
        t.start();
    }

    /**
     * Reads the source about 60 times a second off the page's thread, so frame() only
     * returns the latest result. Ends when start() or stop() moves the generation on.
     */
    private void captureLoop(int gen) {
        while (true) {
            synchronized (this) {
                if (gen != generation) return;
                if (visualizer != null) readPlayback();
                else if (record != null) readMic();
                else if (musicOn) readMusic();
                latest = Base64.encodeToString(out, Base64.NO_WRAP);
            }
            try {
                Thread.sleep(15);
            } catch (InterruptedException e) {
                return;
            }
        }
    }

    synchronized void stop() {
        generation++;
        if (visualizer != null) {
            try { visualizer.setEnabled(false); } catch (Throwable ignored) { }
            visualizer.release();
            visualizer = null;
        }
        if (musicOn) {
            music.stop();
            musicOn = false;
        }
        micRunning = false;
        if (record != null) {
            try { record.stop(); } catch (Throwable ignored) { }
        }
        if (micThread != null) {
            try { micThread.join(500); } catch (InterruptedException ignored) { }
            micThread = null;
        }
        if (record != null) {
            record.release();
            record = null;
        }
        clearOut();
        latest = Base64.encodeToString(out, Base64.NO_WRAP);
        state = "idle";
        message = "";
    }

    synchronized void markNoPermission() {
        stop();
        state = "no_permission";
        message = "Microphone access is needed to read audio.";
    }

    /** The latest frame as base64; never blocks. */
    String frame() {
        return latest;
    }

    synchronized String status() {
        double rms = micCount > 0 ? Math.sqrt(micSum / micCount) : 0;
        micSum = 0;
        micCount = 0;
        String m = "", st = state, msg = message;
        if ("music".equals(source)) {
            int i = music.index();
            m = ",\"track\":\"" + esc(music.title(i)) + "\",\"trackIndex\":" + i
                    + ",\"trackCount\":" + music.count() + ",\"paused\":" + music.paused()
                    + ",\"positionMs\":" + music.positionMs() + ",\"durationMs\":" + music.durationMs();
            String err = music.error();
            if (!err.isEmpty() && "ok".equals(st)) { st = "error"; msg = err; }
        }
        return "{\"source\":\"" + source + "\",\"state\":\"" + st + "\",\"message\":\"" + esc(msg)
                + "\",\"micMode\":" + micSource + ",\"micDb\":" + Math.round(db((float) rms)) + m + "}";
    }

    synchronized void musicSkip(int d) { music.skip(d); }

    synchronized void musicTogglePause() { music.togglePause(); }

    private static String esc(String s) {
        StringBuilder b = new StringBuilder(s.length() + 8);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"' || c == '\\') b.append('\\').append(c);
            else if (c < 0x20) b.append(' ');
            else b.append(c);
        }
        return b.toString();
    }

    // ---- built-in music ----

    private void startMusic() {
        source = "music";
        if (music.count() == 0) {
            state = "error";
            message = "No music is packed into the app. Add files to the music folder and build again.";
            return;
        }
        music.play();
        musicOn = true;
        state = "ok";
        message = "";
    }

    private void readMusic() {
        if (!music.latest(snap)) {
            clearOut();
            return;
        }
        for (int i = 0; i < N; i++) {
            re[i] = snap[i] * hann[i];
            im[i] = 0f;
        }
        fft(re, im);
        // The page expects bins spaced for 44.1 kHz; a track at another rate is resampled
        // onto that spacing.
        float step = (float) RATE / music.sampleRate();
        for (int i = 0; i < BINS; i++) {
            float k = i * step;
            int k0 = (int) k;
            float mag;
            if (k0 >= BINS - 1) {
                mag = 0f;
            } else {
                float t = k - k0;
                float m0 = (float) Math.sqrt(re[k0] * re[k0] + im[k0] * im[k0]);
                float m1 = (float) Math.sqrt(re[k0 + 1] * re[k0 + 1] + im[k0 + 1] * im[k0 + 1]);
                mag = (m0 + (m1 - m0) * t) * 4f / N;
            }
            out[i] = toByte(db(mag), -90f, -10f);
        }
        for (int i = 0; i < BINS; i++) {
            int v = 128 + Math.round(snap[N - BINS + i] * 127f * 1.5f);
            out[BINS + i] = (byte) Math.max(0, Math.min(255, v));
        }
    }

    // ---- media playback ----

    private void startPlayback() {
        source = "playback";
        Visualizer v = null;
        try {
            v = new Visualizer(0);
            v.setEnabled(false);
            int[] range = Visualizer.getCaptureSizeRange();
            int size = Math.max(range[0], Math.min(range[1], N));
            v.setCaptureSize(size);
            v.setScalingMode(Visualizer.SCALING_MODE_NORMALIZED);
            if (v.setEnabled(true) != Visualizer.SUCCESS) throw new IllegalStateException("enable failed");
            vFft = new byte[size];
            vWave = new byte[size];
            visualizer = v;
            lastSoundMs = SystemClock.uptimeMillis();
            state = "ok";
            message = "";
        } catch (Throwable t) {
            if (v != null) {
                try { v.release(); } catch (Throwable ignored) { }
            }
            state = "error";
            message = "This device does not allow reading media playback. Switch Audio to Microphone.";
        }
    }

    private void readPlayback() {
        Visualizer v = visualizer;
        try {
            if (v.getFft(vFft) != Visualizer.SUCCESS) return;
            if (v.getWaveForm(vWave) != Visualizer.SUCCESS) return;
        } catch (Throwable t) {
            return;
        }
        // A Visualizer can stay silent after the audio output is reconfigured. If music is
        // playing but nothing has come through for 3 s, create it again (at most every 5 s).
        boolean silent = true;
        for (byte b : vWave) {
            if (b != (byte) 128) { silent = false; break; }
        }
        long now = SystemClock.uptimeMillis();
        if (!silent) {
            lastSoundMs = now;
        } else if (now - lastSoundMs > 3000 && now - lastRestartMs > 5000 && audioManager.isMusicActive()) {
            lastRestartMs = now;
            try { v.setEnabled(false); } catch (Throwable ignored) { }
            v.release();
            visualizer = null;
            startPlayback();
            return;
        }

        int size = vFft.length;
        int bins = size / 2;
        for (int i = 0; i < BINS; i++) {
            int k = (int) ((long) i * bins / BINS);
            float mag;
            if (k == 0) {
                mag = Math.abs(vFft[0]);
            } else {
                float r = vFft[2 * k];
                float m = vFft[2 * k + 1];
                mag = (float) Math.sqrt(r * r + m * m);
            }
            out[i] = toByte(db(mag / 128f), -48f, 0f);
        }
        for (int i = 0; i < BINS; i++) {
            out[BINS + i] = vWave[(int) ((long) i * size / BINS)];
        }
    }

    // ---- microphone ----

    private void startMic() {
        source = "mic";
        synchronized (ringLock) {
            java.util.Arrays.fill(ring, 0f);
            ringPos = 0;
        }
        try {
            int min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) throw new IllegalStateException("no buffer size");
            AudioRecord r = new AudioRecord(micSource, RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, N * 4));
            if (r.getState() != AudioRecord.STATE_INITIALIZED) {
                r.release();
                throw new IllegalStateException("not initialized");
            }
            r.startRecording();
            record = r;
            micRunning = true;
            final AudioRecord rec = r;
            micThread = new Thread(() -> micLoop(rec), "afterglow-mic");
            micThread.start();
            state = "ok";
            message = "";
        } catch (Throwable t) {
            state = "error";
            message = "The microphone could not be opened.";
        }
    }

    private void micLoop(AudioRecord r) {
        short[] buf = new short[256];
        while (micRunning) {
            int n;
            try {
                n = r.read(buf, 0, buf.length);
            } catch (Throwable t) {
                break;
            }
            if (n < 0) break;
            double sum = 0;
            synchronized (ringLock) {
                for (int i = 0; i < n; i++) {
                    float v = buf[i] / 32768f;
                    sum += v * v;
                    ring[ringPos] = v;
                    ringPos = (ringPos + 1) & (N - 1);
                }
            }
            micSum += sum;
            micCount += n;
        }
    }

    private void readMic() {
        synchronized (ringLock) {
            for (int i = 0; i < N; i++) snap[i] = ring[(ringPos + i) & (N - 1)];
        }
        for (int i = 0; i < N; i++) {
            re[i] = snap[i] * hann[i];
            im[i] = 0f;
        }
        fft(re, im);
        for (int i = 0; i < BINS; i++) {
            float mag = (float) Math.sqrt(re[i] * re[i] + im[i] * im[i]) * 4f / N;
            // Wide range: a microphone near the glasses' speakers can reach -10 dB, and a
            // clipped band loses its detail. The page applies its own gain.
            out[i] = toByte(db(mag), -105f, -5f);
        }
        // The microphone is often quiet, so the waveform gets its own slow automatic gain.
        float peak = 0f;
        for (int i = N - BINS; i < N; i++) peak = Math.max(peak, Math.abs(snap[i]));
        micPeak = Math.max(peak, micPeak * 0.98f);
        float gain = Math.min(16f, 0.8f / Math.max(micPeak, 1e-4f));
        for (int i = 0; i < BINS; i++) {
            int v = 128 + Math.round(snap[N - BINS + i] * gain * 127f);
            out[BINS + i] = (byte) Math.max(0, Math.min(255, v));
        }
    }

    // ---- helpers ----

    private void clearOut() {
        for (int i = 0; i < BINS; i++) {
            out[i] = 0;
            out[BINS + i] = (byte) 128;
        }
    }

    private static float db(float x) {
        return (float) (20.0 * Math.log10(Math.max(x, 1e-9f)));
    }

    private static byte toByte(float db, float lo, float hi) {
        int v = Math.round((db - lo) / (hi - lo) * 255f);
        return (byte) Math.max(0, Math.min(255, v));
    }

    /** In-place iterative radix-2 FFT; length must be a power of two. */
    private static void fft(float[] re, float[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                float tr = re[i]; re[i] = re[j]; re[j] = tr;
                float ti = im[i]; im[i] = im[j]; im[j] = ti;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2 * Math.PI / len;
            float wr = (float) Math.cos(ang);
            float wi = (float) Math.sin(ang);
            int half = len >> 1;
            for (int i = 0; i < n; i += len) {
                float cr = 1f, ci = 0f;
                for (int k = 0; k < half; k++) {
                    int a = i + k, b = a + half;
                    float xr = re[b] * cr - im[b] * ci;
                    float xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                    float nr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = nr;
                }
            }
        }
    }
}
