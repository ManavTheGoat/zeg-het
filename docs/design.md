# Zeg het ("Say it"): design

**Why:** learn to speak Dutch with the sentence method from the Natural Language Learning channel. Android, completely free: no account, server, ads or subscription.

**The app**
- **Today:** one session in three stages: new sentences, listen and repeat, recall. Resumes if interrupted.
- **300 starter sentences** in 15 everyday packs, including pattern drills. More can be added in `content/sentences.txt`.
- **My life:** own sentences. English is translated on the phone, or pairs are pasted from any AI chat. The Dutch can be edited.
- **Listen:** hands-free with the screen locked. Modes: understand, repeat, shadow, recall (English, pause, Dutch), review.
- **Speaking check:** record, compare with the Dutch voice, mark yourself.
- **Progress:** "understand" and "can say" counted separately. No streaks, points or mascots.
- **Not included:** AI conversation, pronunciation scoring.

**Rules**
- Always full sentences.
- Recall review gaps: 1, 2, 4, 8, 16, 35 days. A miss returns later in the session and again the next day.
- "Can say" means recalled correctly on two different days in a row.
- The speaking pause scales with the length of the sentence and the playback speed.
- The learning day rolls over at 04:00.

**Approaches considered**
- Web app: rejected, unreliable audio with the screen locked.
- Fully native screens: solid but slower to change.
- **Chosen:** native Android audio, voice, recording and translation, with the screens and learning logic in local HTML/JS that can be tested without a phone.

**Voices:** starter audio is pre-made with Piper (Pim and Ronnie, nl_NL, CC0; English LJ Speech). Own sentences use the phone's built-in Dutch voice.

## Version 1.2
- **Speech check:** the phone's speech service writes down what it heard; the app marks words that differ. The learner always has the last word, because recognition makes mistakes, more so with accents. It is off until the learner agrees, since audio may leave the phone. Spelling variants, digits and split compounds count as the same; an extra word (such as "niet") doesn't.
- **Quick replies:** the question is heard, not shown. The clock stops while the learner is speaking. Any answer is fine, so the learner marks it. Missed questions come first next time.
- **Backup:** a file in a place the learner picks. Restoring shows both sides and asks before replacing. Contents are checked, and audio for own sentences is made again.
