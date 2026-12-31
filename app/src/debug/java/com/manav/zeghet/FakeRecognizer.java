package com.manav.zeghet;

import android.content.Intent;
import android.os.*;
import android.speech.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.*;

/** "Hears" each line of files/fake.txt; a line "error N" reports that error instead. */
public class FakeRecognizer extends RecognitionService {
    private final Handler main = new Handler(Looper.getMainLooper());

    @Override protected void onStartListening(Intent i, Callback cb) {
        main.postDelayed(() -> {
            try {
                List<String> lines = Files.readAllLines(new java.io.File(getFilesDir(), "fake.txt").toPath(), StandardCharsets.UTF_8);
                if (lines.get(0).startsWith("error ")) { cb.error(Integer.parseInt(lines.get(0).substring(6))); return; }
                cb.beginningOfSpeech();
                Bundle b = new Bundle();
                b.putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, new ArrayList<>(lines));
                main.postDelayed(() -> { try { cb.results(b); } catch (RemoteException ignored) {} }, 1200);
            } catch (Exception e) { try { cb.error(SpeechRecognizer.ERROR_CLIENT); } catch (RemoteException ignored) {} }
        }, 600);
    }
    @Override protected void onCancel(Callback cb) { main.removeCallbacksAndMessages(null); }
    @Override protected void onStopListening(Callback cb) {}
}
