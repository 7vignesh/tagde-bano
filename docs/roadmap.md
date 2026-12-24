# Roadmap

- **Phase 0 (done):** project setup, tooling, tested Sarvam STT, chat and TTS modules, live smoke tests, placeholder screen.
- **Phase 1 (done):** voice loop in the browser (mic capture, server routes, playback), language selector.
- **Phase 2 (current):** persistent memory and habit accountability (Supabase).
- **Phase 3:** 3D gym and animated character, conversation-driven animation.
- **Phase 4:** polish, accessibility pass, end-to-end tests, demo.

## Performance backlog

- **End-to-end voice latency.** Measured 7.6 s from releasing the mic to speech starting (Phase 1 acceptance, headless Chrome, Hindi). STT, chat and TTS run one after another and TTS waits for the full reply. Candidates: stream chat and TTS, start TTS on the first sentence, overlap work.

Later phases are not started until the previous one is confirmed.
