package com.manav.zeghet;

import android.Manifest;
import android.content.*;
import android.content.pm.PackageManager;
import android.media.*;
import android.os.*;
import android.net.Uri;
import android.speech.*;
import android.speech.tts.*;
import android.util.AtomicFile;
import android.webkit.JavascriptInterface;
import com.google.mlkit.nl.translate.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;

/** What the screens can ask the phone to do. Slow jobs answer through window.onNative(id, result). */
public class Bridge {
    private final MainActivity act;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AtomicFile store;
    private MediaPlayer clip;
    private MediaRecorder recorder;
    private TextToSpeech tts;
    private boolean ttsReady;
    private final List<Runnable> ttsWaiting = new ArrayList<>();
    private final Map<String, String> ttsJobs = new HashMap<>(); // utterance -> callback id
    private Translator translator;

    Bridge(MainActivity a) { act = a; store = new AtomicFile(new File(a.getFilesDir(), "state.json")); }

    // ---- saved progress ----
    @JavascriptInterface public synchronized String load() {
        try { return new String(store.readFully(), StandardCharsets.UTF_8); } catch (IOException e) { return ""; }
    }

    @JavascriptInterface public synchronized boolean save(String json) {
        FileOutputStream out = null;
        try {
            out = store.startWrite();
            out.write(json.getBytes(StandardCharsets.UTF_8));
            store.finishWrite(out);
            return true;
        } catch (IOException e) { if (out != null) store.failWrite(out); return false; }
    }

    // ---- hands-free player ----
    @JavascriptInterface public void playQueue(String json) {
        main.post(() -> {
            try { PlayerService.pending = new JSONObject(json); } catch (JSONException e) { return; }
            stopClip();
            act.askNotifications();
            player(PlayerService.PLAY);
        });
    }

    @JavascriptInterface public void player(String action) {
        main.post(() -> {
            boolean active = PlayerService.state().contains("\"active\":true");
            Intent i = new Intent(act, PlayerService.class).setAction(action);
            if (action.equals(PlayerService.STOP)) act.stopService(i);
            else if (active || action.equals(PlayerService.PLAY)) act.startForegroundService(i);
        });
    }

    @JavascriptInterface public String playerState() { return PlayerService.state(); }

    // ---- one clip ----
    @JavascriptInterface public void playClip(String src, float speed) {
        main.post(() -> {
            stopClip();
            act.stopService(new Intent(act, PlayerService.class));
            try {
                clip = Sound.open(act, src, speed);
                clip.setOnCompletionListener(p -> { p.release(); if (clip == p) clip = null; });
                clip.start();
            } catch (Exception e) { clip = null; }
        });
    }

    void stopClip() { if (clip != null) { clip.release(); clip = null; } }

    // ---- recording ----
    @JavascriptInterface public void startRecording(String id) {
        main.post(() -> {
            if (act.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                act.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
                reply(id, "error", "permission");
                return;
            }
            stopClip();
            stopRecorder();
            try {
                recorder = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(act) : new MediaRecorder();
                recorder.setAudioSource(MediaRecorder.AudioSource.MIC);
                recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
                recorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                recorder.setAudioSamplingRate(44100);
                recorder.setAudioEncodingBitRate(96000);
                recorder.setMaxDuration(30_000);
                recorder.setOutputFile(new File(act.getFilesDir(), "me.m4a").getPath());
                recorder.prepare();
                recorder.start();
                reply(id, "ok", true);
            } catch (Exception e) { stopRecorder(); reply(id, "error", "microphone"); }
        });
    }

    @JavascriptInterface public void stopRecording(String id) {
        main.post(() -> { if (stopRecorder()) reply(id, "ok", true); else reply(id, "error", "short"); });
    }

    boolean stopRecorder() {
        if (recorder == null) return false;
        boolean ok = true;
        try { recorder.stop(); } catch (RuntimeException e) { ok = false; } // nothing was captured
        recorder.release();
        recorder = null;
        return ok;
    }

    // ---- speech check: the phone's speech service writes down what it hears ----
    private SpeechRecognizer recognizer;
    private String listenId;

    @JavascriptInterface public boolean canListen() { return SpeechRecognizer.isRecognitionAvailable(act); }

    @JavascriptInterface public void listen(String id) {
        main.post(() -> {
            if (act.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                act.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
                reply(id, "error", "permission");
                return;
            }
            stopClip();
            stopRecorder();
            cancelListening();
            listenId = id;
            try {
                recognizer = SpeechRecognizer.createSpeechRecognizer(act);
                recognizer.setRecognitionListener(new Ear(id));
                recognizer.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "nl-NL")
                        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5));
            } catch (RuntimeException e) { endListening(id, "error", "busy"); }
        });
    }

    private final class Ear implements RecognitionListener {
        private final String id;
        Ear(String id) { this.id = id; }
        @Override public void onBeginningOfSpeech() { if (id.equals(listenId)) act.js("window.onSpeaking && window.onSpeaking()"); }
        @Override public void onResults(Bundle b) {
            ArrayList<String> r = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (r == null || r.isEmpty() || r.get(0).trim().isEmpty()) endListening(id, "error", "silence");
            else endListening(id, "heard", new JSONArray(r));
        }
        @Override public void onError(int e) {
            endListening(id, "error", e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ? "silence"
                    : e == SpeechRecognizer.ERROR_NETWORK || e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT || e == SpeechRecognizer.ERROR_SERVER ? "network"
                    : e == 12 || e == 13 ? "language" // not supported / not downloaded, Android 12 and up
                    : e == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "service-permission" : "busy");
        }
        @Override public void onReadyForSpeech(Bundle b) {}
        @Override public void onRmsChanged(float v) {}
        @Override public void onBufferReceived(byte[] b) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onPartialResults(Bundle b) {}
        @Override public void onEvent(int t, Bundle b) {}
    }

    /** Some speech services report twice, so only the first answer counts. */
    private void endListening(String id, String key, Object value) {
        if (!id.equals(listenId)) return;
        listenId = null;
        if (recognizer != null) { recognizer.destroy(); recognizer = null; }
        reply(id, key, value);
    }

    void cancelListening() { if (listenId != null) endListening(listenId, "error", "cancelled"); }

    /** Silence everything that belongs to the current card. */
    @JavascriptInterface public void hush() { main.post(() -> { stopClip(); cancelListening(); }); }

    // ---- backup file ----
    private static final int SAVE_COPY = 10, OPEN_COPY = 11, MAX_BACKUP = 20_000_000;
    private String fileId = "";

    @JavascriptInterface public void saveCopy(String id, String name) {
        pickFile(id, SAVE_COPY, new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").putExtra(Intent.EXTRA_TITLE, name));
    }

    // Any type: many phones don't label .json files correctly.
    @JavascriptInterface public void openCopy(String id) { pickFile(id, OPEN_COPY, new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")); }

    private void pickFile(String id, int request, Intent i) {
        main.post(() -> {
            fileId = id;
            try { act.startActivityForResult(i.addCategory(Intent.CATEGORY_OPENABLE), request); }
            catch (ActivityNotFoundException e) { reply(id, "error", "no-files-app"); }
        });
    }

    void onFilePicked(int request, Uri uri) {
        String id = fileId;
        if (uri == null) { reply(id, "error", "cancelled"); return; }
        new Thread(() -> { // the file may live in the cloud
            try {
                if (request == SAVE_COPY) {
                    try (OutputStream out = act.getContentResolver().openOutputStream(uri, "wt")) { out.write(load().getBytes(StandardCharsets.UTF_8)); }
                    reply(id, "ok", true);
                } else if (request == OPEN_COPY) {
                    ByteArrayOutputStream all = new ByteArrayOutputStream();
                    try (InputStream in = act.getContentResolver().openInputStream(uri)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) {
                            all.write(buf, 0, n);
                            if (all.size() > MAX_BACKUP) throw new IOException("too large");
                        }
                    }
                    reply(id, "text", new String(all.toByteArray(), StandardCharsets.UTF_8));
                }
            } catch (IOException | RuntimeException e) { reply(id, "error", "file"); }
        }).start();
    }

    // ---- the phone's own voice, for the learner's sentences ----
    @JavascriptInterface public void speakToFile(String id, String text, String lang, String name) {
        main.post(() -> withTts(() -> {
            if (!ttsReady) { reply(id, "error", "no-engine"); return; }
            int has = tts.setLanguage(lang.equals("nl") ? new Locale("nl", "NL") : Locale.US);
            if (has < TextToSpeech.LANG_AVAILABLE) { reply(id, "error", "no-voice"); return; }
            String job = UUID.randomUUID().toString();
            synchronized (ttsJobs) { ttsJobs.put(job, id + "\n" + name); }
            if (tts.synthesizeToFile(text, new Bundle(), Sound.file(act, name), job) != TextToSpeech.SUCCESS) finishTts(job, false);
        }));
    }

    private void withTts(Runnable r) {
        if (tts != null && ttsWaiting.isEmpty() && ttsReady) { r.run(); return; }
        ttsWaiting.add(r);
        if (ttsWaiting.size() > 1) return; // engine is already starting
        if (tts != null) tts.shutdown();
        tts = new TextToSpeech(act, status -> main.post(() -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (ttsReady) tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String u) {}
                @Override public void onDone(String u) { finishTts(u, true); }
                @Override public void onError(String u) { finishTts(u, false); }
            });
            List<Runnable> jobs = new ArrayList<>(ttsWaiting);
            ttsWaiting.clear();
            for (Runnable j : jobs) j.run();
        }));
    }

    private void finishTts(String job, boolean ok) {
        String v;
        synchronized (ttsJobs) { v = ttsJobs.remove(job); }
        if (v == null) return;
        String[] p = v.split("\n", 2);
        long ms = 0;
        if (ok) {
            MediaMetadataRetriever r = new MediaMetadataRetriever();
            try {
                r.setDataSource(Sound.file(act, p[1]).getPath());
                ms = Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            } catch (Exception e) { ok = false; }
            try { r.release(); } catch (Exception ignored) {}
        }
        if (ok && ms > 0) reply(p[0], "ms", ms); else reply(p[0], "error", "voice-failed");
    }

    @JavascriptInterface public boolean hasFile(String name) { return Sound.file(act, name).length() > 0; }

    @JavascriptInterface public void deleteFile(String name) { Sound.file(act, name).delete(); }

    @JavascriptInterface public void installVoice() {
        main.post(() -> {
            try { act.startActivity(new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA)); }
            catch (ActivityNotFoundException e) {
                try { act.startActivity(new Intent("com.android.settings.TTS_SETTINGS")); } catch (ActivityNotFoundException ignored) {}
            }
        });
    }

    // ---- translation on the phone ----
    @JavascriptInterface public void translate(String id, String text) {
        main.post(() -> {
            if (translator == null) translator = Translation.getClient(new TranslatorOptions.Builder()
                    .setSourceLanguage(TranslateLanguage.ENGLISH).setTargetLanguage(TranslateLanguage.DUTCH).build());
            translator.downloadModelIfNeeded().onSuccessTask(v -> translator.translate(text))
                    .addOnSuccessListener(t -> reply(id, "text", t))
                    .addOnFailureListener(e -> reply(id, "error", "translate"));
        });
    }

    // ---- paste from an AI chat ----
    @JavascriptInterface public void copy(String text) {
        main.post(() -> act.getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Zeg het", text)));
    }

    private void reply(String id, String key, Object value) {
        try { act.js("window.onNative(" + JSONObject.quote(id) + "," + new JSONObject().put(key, value) + ")"); }
        catch (JSONException ignored) {}
    }

    void close() {
        stopClip();
        cancelListening();
        stopRecorder();
        if (tts != null) tts.shutdown();
        if (translator != null) translator.close();
    }
}
