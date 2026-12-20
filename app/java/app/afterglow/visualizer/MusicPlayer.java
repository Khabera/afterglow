package app.afterglow.visualizer;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioTrack;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.ShortBuffer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Plays the audio files packed into the APK under assets/music/ (see build.sh) and keeps
 * the decoded samples, so the visuals can analyze exactly what is being heard.
 *
 * One thread decodes a track with MediaCodec and writes it to an AudioTrack. Each block
 * is also mixed to mono into a history ring indexed by frame number. latest() takes the
 * frames ending at the AudioTrack's playback head, which is what the speakers are
 * playing now.
 */
final class MusicPlayer {
    private static final String DIR = "music";
    private static final String[] EXTS = {".mp3", ".m4a", ".aac", ".ogg", ".oga", ".opus", ".flac", ".wav"};
    private static final int HIST = 1 << 16;

    private final AssetManager assets;
    private final List<String> files = new ArrayList<>();
    private final String[] titles;

    private final float[] hist = new float[HIST];
    private final Object histLock = new Object();
    private long written;          // frames written into hist for the current track
    private long trackBase;        // AudioTrack head position when the current track began

    private int index;
    private long resumeUs;         // where to start the next play() in the current track
    private volatile boolean paused;
    private volatile long positionUs;
    private volatile long durationUs;
    private volatile int sampleRate = 44100;
    private volatile String error = "";

    private Thread thread;
    private volatile boolean running;
    private volatile AudioTrack track;
    private int generation;

    MusicPlayer(Context context) {
        assets = context.getAssets();
        try {
            String[] names = assets.list(DIR);
            if (names != null) {
                Arrays.sort(names);
                for (String n : names) {
                    String lower = n.toLowerCase();
                    for (String e : EXTS) {
                        if (lower.endsWith(e)) { files.add(n); break; }
                    }
                }
            }
        } catch (Exception ignored) { }
        titles = new String[files.size()];
    }

    int count() { return files.size(); }
    int index() { return index; }
    boolean paused() { return paused; }
    int sampleRate() { return sampleRate; }
    String error() { return error; }
    long positionMs() { return positionUs / 1000; }
    long durationMs() { return durationUs / 1000; }

    /** The track's title and performer from its tags, else the file name. */
    synchronized String title(int i) {
        if (i < 0 || i >= files.size()) return "";
        if (titles[i] == null) {
            String name = files.get(i);
            String t = null, a = null;
            MediaMetadataRetriever r = new MediaMetadataRetriever();
            try (AssetFileDescriptor fd = assets.openFd(DIR + "/" + name)) {
                r.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                t = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                a = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
            } catch (Exception ignored) {
            } finally {
                try { r.release(); } catch (Exception ignored) { }
            }
            if (t == null || t.trim().isEmpty()) {
                t = name.replaceFirst("\\.[^.]+$", "").replaceFirst("^\\d+[-_ ]+", "");
                a = null;
            }
            titles[i] = (a != null && !a.trim().isEmpty()) ? t.trim() + " · " + a.trim() : t.trim();
        }
        return titles[i];
    }

    /** Starts (or restarts) playback of the current track from where it was left. */
    synchronized void play() {
        halt();
        if (files.isEmpty()) {
            error = "No music is packed into the app.";
            return;
        }
        startThread();
    }

    private void startThread() {
        final int gen = ++generation;
        final int i = index;
        final long fromUs = resumeUs;
        running = true;
        thread = new Thread(() -> decodeLoop(gen, i, fromUs), "afterglow-music");
        thread.start();
    }

    /** Called by the decoding thread when its track has ended. */
    private synchronized void trackEnded(int gen) {
        if (gen != generation || !running) return;
        index = (index + 1) % files.size();
        resumeUs = 0;
        positionUs = 0;
        startThread();
    }

    /** Stops playback and remembers the position, so play() continues the same track. */
    synchronized void stop() {
        resumeUs = positionUs;
        halt();
    }

    synchronized void skip(int d) {
        if (files.isEmpty()) return;
        index = ((index + d) % files.size() + files.size()) % files.size();
        resumeUs = 0;
        positionUs = 0;
        if (running) play();
    }

    synchronized void togglePause() {
        paused = !paused;
        AudioTrack t = track;
        if (t != null) {
            try {
                if (paused) t.pause(); else t.play();
            } catch (Exception ignored) { }
        }
    }

    /**
     * Copies the n mono samples that end at the current playback position into dst.
     * Returns false when nothing is playing.
     */
    boolean latest(float[] dst) {
        AudioTrack t = track;
        if (t == null) return false;
        long head;
        try {
            head = (t.getPlaybackHeadPosition() & 0xffffffffL) - trackBase;
        } catch (Exception e) {
            return false;
        }
        int n = dst.length;
        synchronized (histLock) {
            head = Math.min(head, written);
            long start = head - n;
            for (int k = 0; k < n; k++) {
                long f = start + k;
                dst[k] = (f < 0 || f < written - HIST) ? 0f : hist[(int) (f & (HIST - 1))];
            }
        }
        return true;
    }

    private void halt() {
        running = false;
        generation++;
        AudioTrack t = track;
        if (t != null) {
            try { t.pause(); t.flush(); } catch (Exception ignored) { }
        }
        if (thread != null) {
            thread.interrupt();
            try { thread.join(1000); } catch (InterruptedException ignored) { }
            thread = null;
        }
    }

    private void decodeLoop(int gen, int i, long fromUs) {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec codec = null;
        AudioTrack out = null;
        boolean finished = false;
        try (AssetFileDescriptor fd = assets.openFd(DIR + "/" + files.get(i))) {
            ex.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
            int ti = -1;
            MediaFormat fmt = null;
            for (int k = 0; k < ex.getTrackCount(); k++) {
                MediaFormat f = ex.getTrackFormat(k);
                String mime = f.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) { ti = k; fmt = f; break; }
            }
            if (ti < 0) throw new IllegalStateException("no audio track");
            ex.selectTrack(ti);
            durationUs = fmt.containsKey(MediaFormat.KEY_DURATION) ? fmt.getLong(MediaFormat.KEY_DURATION) : 0;
            if (fromUs > 0) ex.seekTo(fromUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC);

            codec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
            codec.configure(fmt, null, null, 0);
            codec.start();

            int rate = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE);
            int channels = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean inputDone = false;
            short[] pcm = new short[0];
            error = "";

            while (running && gen == generation) {
                if (!inputDone) {
                    int in = codec.dequeueInputBuffer(10000);
                    if (in >= 0) {
                        ByteBuffer buf = codec.getInputBuffer(in);
                        int size = ex.readSampleData(buf, 0);
                        if (size < 0) {
                            codec.queueInputBuffer(in, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            codec.queueInputBuffer(in, 0, size, ex.getSampleTime(), 0);
                            ex.advance();
                        }
                    }
                }
                int o = codec.dequeueOutputBuffer(info, 10000);
                if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = codec.getOutputFormat();
                    rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    channels = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    if (out != null) { out.release(); out = null; }
                    continue;
                }
                if (o < 0) continue;
                if (info.size > 0) {
                    if (out == null) {
                        out = openTrack(rate, channels);
                        sampleRate = rate;
                        synchronized (histLock) {
                            Arrays.fill(hist, 0f);
                            written = 0;
                            trackBase = 0;
                        }
                        track = out;
                        if (!paused) out.play();
                    }
                    ByteBuffer ob = codec.getOutputBuffer(o);
                    ob.position(info.offset);
                    ob.limit(info.offset + info.size);
                    ShortBuffer sb = ob.order(ByteOrder.nativeOrder()).asShortBuffer();
                    int ns = sb.remaining();
                    if (pcm.length < ns) pcm = new short[ns];
                    sb.get(pcm, 0, ns);
                    remember(pcm, ns, channels);
                    positionUs = info.presentationTimeUs;
                    int off = 0;
                    while (off < ns && running && gen == generation) {
                        // Non-blocking, so stop() never waits on a paused track.
                        int w = out.write(pcm, off, ns - off, AudioTrack.WRITE_NON_BLOCKING);
                        if (w < 0) throw new IllegalStateException("write failed " + w);
                        if (w == 0) Thread.sleep(10);
                        off += w;
                    }
                }
                codec.releaseOutputBuffer(o, false);
                if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    finished = true;
                    break;
                }
            }
            // Let the last buffer play out before moving on.
            if (finished && out != null) {
                long end = written;
                while (running && gen == generation
                        && ((out.getPlaybackHeadPosition() & 0xffffffffL) - trackBase) < end) {
                    Thread.sleep(50);
                }
            }
        } catch (InterruptedException ignored) {
        } catch (Exception e) {
            error = "Could not play " + files.get(i) + ".";
            finished = true;
            try { Thread.sleep(1000); } catch (InterruptedException ignored) { }
        } finally {
            if (track == out) track = null;
            if (out != null) {
                try { out.stop(); } catch (Exception ignored) { }
                out.release();
            }
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) { }
                codec.release();
            }
            ex.release();
        }
        if (finished) trackEnded(gen);
    }

    private AudioTrack openTrack(int rate, int channels) {
        int mask = channels == 1 ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_OUT_STEREO;
        int min = AudioTrack.getMinBufferSize(rate, mask, AudioFormat.ENCODING_PCM_16BIT);
        return new AudioTrack.Builder()
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build())
                .setAudioFormat(new AudioFormat.Builder()
                        .setSampleRate(rate)
                        .setChannelMask(mask)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .build())
                .setBufferSizeInBytes(Math.max(min, rate / 5 * channels * 2))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
    }

    private void remember(short[] pcm, int ns, int channels) {
        int frames = ns / channels;
        float scale = 1f / (32768f * channels);
        synchronized (histLock) {
            for (int f = 0; f < frames; f++) {
                int s = 0;
                for (int c = 0; c < channels; c++) s += pcm[f * channels + c];
                hist[(int) ((written + f) & (HIST - 1))] = s * scale;
            }
            written += frames;
        }
    }
}
