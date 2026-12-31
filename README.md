# Zeg het

*"Say it."* A free Android app for learning to **speak** Dutch, using full everyday sentences instead of word lists and grammar tables. No account, ads, subscription or tracking by this app.

![Today, a new sentence, and the Listen screen](docs/screenshots.png)

## Install

Download the APK from the [latest release](../../releases/latest), open it on your phone and allow the install. Needs Android 8 or newer.

## What it does

- **Today:** a daily session. Meet new sentences, listen and repeat, then say them from memory. Missed ones come back; known ones return after 1, 2, 4, 8, 16 and 35 days.
- **Listen:** hands-free practice with the screen off. English, a pause for you to speak, then the Dutch.
- **Sentences:** 300 everyday sentences in 15 packs, with two Dutch voices.
- **My life:** add the things you really say. They are translated on your phone, or you can paste pairs from any AI chat.
- **Speech check:** say a sentence and see which words your phone heard differently. Or record yourself and compare with the Dutch voice.
- **Quick replies:** hear one of 40 everyday questions and answer out loud before the time runs out.
- **Backup:** save your progress and own sentences to a file, and restore them on another phone.

Your progress and recordings are stored on your phone. If Android backup is on, your progress (not recordings) is included in it. The speech check is optional and asks first: it uses your phone's own speech service, which may send your voice to its maker (usually Google). Translation uses Google ML Kit: it downloads its Dutch model once, translates on the phone, and may send Google usage diagnostics.

## Help wanted: native Dutch speakers

The sentences were written with AI and **have not been checked by a native speaker**. If something sounds odd, open an issue or correct [`content/sentences.txt`](content/sentences.txt) or [`content/replies.txt`](content/replies.txt). That's the most useful contribution you can make, and you don't need to code. More packs are welcome too.

## Build

You need JDK 17 or newer and the Android SDK (platform 35). Set `ANDROID_HOME`, then:

    ./gradlew assembleDebug                 # for an x86_64 emulator
    ./gradlew assembleRelease               # for phones
    node --test tests/*.test.js             # learning rules and content

Both builds are signed with your own `~/.android/debug.keystore`, so a build of yours can't be installed over the released app without uninstalling it first (which deletes progress).

| Where | What |
|---|---|
| `content/sentences.txt` | All sentences: `English \| Dutch` |
| `content/replies.txt` | Quick-reply questions and example answers: `Dutch \| English` |
| `app/src/main/assets/logic.js` | Learning rules, no phone code |
| `app/src/main/assets/app.js` | Screens |
| `app/src/main/java/` | Audio player, recording, voice, translation |
| `app/src/debug/` | A stand-in speech service for emulators, not in the released app |
| `tools/` | Makes and checks the audio |

### Changing sentences

Add new ones at the **end** of a pack, since progress is stored by position. Then make the audio with [Piper voices](https://huggingface.co/rhasspy/piper-voices) (needs `ffmpeg`):

    pip install "piper-tts>=1.5"
    python tools/build_content.py voice pim nl_NL-pim-medium.onnx
    python tools/build_content.py voice ronnie nl_NL-ronnie-medium.onnx
    python tools/build_content.py voice en en_US-ljspeech-medium.onnx
    python tools/build_content.py data

Update the sentence count in `tests/logic.test.js`. `tools/check_audio.py pim` (needs `faster-whisper`) finds unclear clips. If you can't make the audio, send the text change anyway.

## Credits

- Method inspired by the [Natural Language Learning](https://www.youtube.com/@NaturalLanguageLearning) channel. This project is independent and not affiliated with or endorsed by it.
- Audio made with [Piper](https://huggingface.co/rhasspy/piper-voices): Pim and Ronnie (CC0), and an English voice trained on LJ Speech (public domain).
- [Overpass](https://github.com/RedHatOfficial/Overpass) font, [SIL Open Font License](licenses/Overpass-OFL.txt).
- Translation by Google ML Kit, which is free to use but not open source.
- Built with [Claude Code](https://claude.com/claude-code).

Code and sentences: [MIT](LICENSE).
