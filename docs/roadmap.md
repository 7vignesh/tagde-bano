# Roadmap

- **Phase 0 (done):** project setup, tooling, tested Sarvam STT, chat and TTS modules, live smoke tests, placeholder screen.
- **Phase 1 (done):** voice loop in the browser (mic capture, server routes, playback), language selector.
- **Phase 2 (done):** persistent memory and habit accountability (Supabase).
- **Phase 3 (done):** 3D gym and animated character, conversation-driven animation.
- **Phase 4 (current):** polish, accessibility pass, end-to-end tests, demo.

## Performance backlog

- **End-to-end voice latency.** Measured 7.6 s from releasing the mic to speech starting (Phase 1 acceptance, headless Chrome, Hindi). STT, chat and TTS run one after another and TTS waits for the full reply. Candidates: stream chat and TTS, start TTS on the first sentence, overlap work. Phase 3 re-measure (Chrome, GPU): 3.6 s total, of which STT 0.6 s, chat 0.9 s, TTS 1.4 s, decode and start 0.7 s.

## Cost backlog

- **Extra chat call per turn.** Memory extraction (Phase 2) makes a second `sarvam-105b-conversations` call after every reply, so chat usage is doubled. Candidates: skip extraction for short or small-talk turns, batch several turns into one call, or have the main reply return facts in a structured field.

Later phases are not started until the previous one is confirmed.
