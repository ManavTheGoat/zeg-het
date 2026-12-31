package com.manav.zeghet;

import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import java.io.File;
import java.io.IOException;

/** Opens "asset:audio/pim/x.ogg" or "file:name.wav" (inside the app's own folder). */
final class Sound {
    static final AudioAttributes SPEECH = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();

    static MediaPlayer open(Context c, String src, float speed) throws IOException {
        MediaPlayer p = new MediaPlayer();
        try {
            p.setAudioAttributes(SPEECH);
            if (src.startsWith("asset:")) {
                try (AssetFileDescriptor fd = c.getAssets().openFd(src.substring(6))) {
                    p.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                }
            } else {
                p.setDataSource(file(c, src).getPath());
            }
            p.prepare();
            if (speed != 1f) p.setPlaybackParams(p.getPlaybackParams().setSpeed(speed));
            return p;
        } catch (IOException | RuntimeException e) {
            p.release();
            throw e;
        }
    }

    static File file(Context c, String src) {
        return new File(c.getFilesDir(), new File(src.substring(src.indexOf(':') + 1)).getName());
    }
}
