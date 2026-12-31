package com.manav.zeghet;

import android.app.*;
import android.content.*;
import android.content.pm.ServiceInfo;
import android.media.*;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.*;
import org.json.*;

/** Plays a list of clips with speaking pauses between them, also with the screen off. */
public class PlayerService extends Service {
    static final String PLAY = "play", TOGGLE = "toggle", NEXT = "next", PREV = "prev", STOP = "stop";

    /** The queue is handed over here, because it can be too large for an Intent. */
    static JSONObject pending;
    private static PlayerService live;

    private final Handler main = new Handler(Looper.getMainLooper());
    private JSONArray steps = new JSONArray(), titles = new JSONArray();
    private int step;
    private final Runnable advance = this::next;
    private float speed = 1f;
    private boolean playing, loop;
    private boolean resumeAfterFocus;
    private MediaPlayer player;
    private MediaSession session;
    private PowerManager.WakeLock wake;
    private AudioManager audio;
    private AudioFocusRequest focus;

    private final BroadcastReceiver unplugged = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { pause(false); }
    };

    static String state() {
        PlayerService s = live;
        try {
            JSONObject o = new JSONObject().put("active", s != null);
            if (s != null) {
                JSONObject cur = s.steps.optJSONObject(s.step);
                o.put("playing", s.playing).put("idx", cur == null ? 0 : cur.optInt("idx"))
                 .put("phase", cur == null ? "" : cur.optString("phase"))
                 .put("speaking", s.player != null).put("count", s.titles.length());
            }
            return o.toString();
        } catch (JSONException e) { return "{\"active\":false}"; }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public void onCreate() {
        live = this;
        audio = getSystemService(AudioManager.class);
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(Sound.SPEECH)
                .setWillPauseWhenDucked(true).setOnAudioFocusChangeListener(this::onFocus, main).build();
        wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zeghet:player");
        wake.setReferenceCounted(false);
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel("player", "Listening", NotificationManager.IMPORTANCE_LOW));
        session = new MediaSession(this, "zeghet");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { resume(); }
            @Override public void onPause() { pause(false); }
            @Override public void onSkipToNext() { skip(1); }
            @Override public void onSkipToPrevious() { skip(-1); }
            @Override public void onStop() { stopSelf(); }
        }, main);
        session.setActive(true);
        registerReceiver(unplugged, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
    }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        String a = i == null || i.getAction() == null ? STOP : i.getAction();
        if (a.equals(PLAY) && pending != null) {
            JSONObject q = pending;
            pending = null;
            silence();
            steps = q.optJSONArray("steps");
            titles = q.optJSONArray("titles");
            speed = (float) q.optDouble("speed", 1);
            loop = q.optBoolean("loop");
            step = 0;
        }
        show(); // must follow every startForegroundService call
        switch (a) {
            case PLAY: resume(); break;
            case TOGGLE: if (playing) pause(false); else resume(); break;
            case NEXT: skip(1); break;
            case PREV: skip(-1); break;
            default: stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void onFocus(int change) {
        if (change == AudioManager.AUDIOFOCUS_GAIN) { if (resumeAfterFocus) resume(); }
        else if (playing) pause(change != AudioManager.AUDIOFOCUS_LOSS);
    }

    private void resume() {
        if (playing || steps.length() == 0) return;
        if (audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { show(); return; }
        playing = true;
        resumeAfterFocus = false;
        playStep(); // restarts the current clip, so no sentence is heard half
    }

    private void pause(boolean temporary) {
        if (!playing) { if (!temporary) resumeAfterFocus = false; return; }
        playing = false;
        resumeAfterFocus = temporary;
        silence();
        if (wake.isHeld()) wake.release();
        show();
    }

    /** Move to the first clip of the next or previous sentence. */
    private void skip(int by) {
        int cur = idxAt(step), n = step;
        if (by > 0) { while (n < steps.length() && idxAt(n) == cur) n++; if (n == steps.length()) n = 0; }
        else {
            while (n > 0 && idxAt(n) == cur) n--;
            int before = idxAt(n);
            while (n > 0 && idxAt(n - 1) == before) n--;
        }
        step = n;
        silence();
        if (playing) playStep(); else show();
    }

    private int idxAt(int n) { JSONObject o = steps.optJSONObject(n); return o == null ? -1 : o.optInt("idx"); }

    private void silence() {
        main.removeCallbacks(advance);
        if (player != null) { player.release(); player = null; }
    }

    private void next() { step++; playStep(); }

    private void playStep() {
        silence();
        if (!playing) return;
        if (step >= steps.length()) {
            if (!loop) { stopSelf(); return; }
            step = 0;
        }
        wake.acquire(120_000); // renewed at every clip; can't be left on by accident
        JSONObject s = steps.optJSONObject(step);
        int gap = s.optInt("gap");
        try {
            player = Sound.open(this, s.optString("src"), speed);
            player.setOnCompletionListener(p -> { p.release(); if (player == p) player = null; main.postDelayed(advance, gap); });
            player.setOnErrorListener((p, w, x) -> { p.release(); if (player == p) player = null; main.postDelayed(advance, 300); return true; });
            player.start();
        } catch (Exception e) { // a missing clip shouldn't end the session
            player = null;
            main.postDelayed(advance, 300);
        }
        show();
    }

    private PendingIntent action(String a) {
        return PendingIntent.getService(this, a.hashCode(), new Intent(this, PlayerService.class).setAction(a), PendingIntent.FLAG_IMMUTABLE);
    }

    private void show() {
        String title = titles.optString(Math.max(0, idxAt(step)), "Zeg het");
        session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, "Zeg het").build());
        session.setPlaybackState(new PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                        | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, 1f).build());
        Notification n = new Notification.Builder(this, "player").setSmallIcon(R.drawable.ic_note)
                .setContentTitle(title).setContentText("Zeg het").setOngoing(playing).setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE))
                .setDeleteIntent(action(STOP))
                .addAction(button(android.R.drawable.ic_media_previous, "Previous", PREV))
                .addAction(button(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Pause" : "Play", TOGGLE))
                .addAction(button(android.R.drawable.ic_media_next, "Next", NEXT))
                .setStyle(new Notification.MediaStyle().setMediaSession(session.getSessionToken()).setShowActionsInCompactView(0, 1, 2))
                .build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        else startForeground(1, n);
    }

    private Notification.Action button(int icon, String label, String a) {
        return new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(this, icon), label, action(a)).build();
    }

    @Override public void onDestroy() {
        live = null;
        playing = false;
        silence();
        unregisterReceiver(unplugged);
        audio.abandonAudioFocusRequest(focus);
        session.release();
        if (wake.isHeld()) wake.release();
    }
}
