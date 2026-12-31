# Zeg het: build plan

1. `content/sentences.txt` -> `tools/build_content.py` -> `assets/data.js` and `assets/audio/{pim,ronnie,en}/ID.ogg`. Check: every clip exists; speech recognition agrees with the text.
2. `assets/logic.js`: days, review schedule, session, audio queue, paste parser. Check: `node --test tests/`.
3. Native: `PlayerService` (locked-screen queue), `Bridge` (storage, clips, recording, voice, translation), `MainActivity`.
4. Screens: `assets/index.html`, `app.js`, `style.css`.
5. Check on an emulator: full session, resume after kill, locked-screen playback, adding own sentences.

Most likely to go wrong, so tested: day rollover mid-session; repeated grading on one day; pasted text with numbering or blank lines; own sentence with no Dutch voice installed; pause and call interruptions while playing.
