# Roadmap

- **Phase 0 (done):** project setup, tooling, tested Sarvam STT, chat and TTS modules, live smoke tests, placeholder screen.
- **Phase 1 (done):** voice loop in the browser (mic capture, server routes, playback), language selector.
- **Phase 2 (done):** persistent memory and habit accountability (Supabase).
- **Phase 3 (done):** 3D gym and animated character, conversation-driven animation.
- **Phase 4 (done):** polish, accessibility pass, end-to-end tests, demo.
- **Phase 5 (done):** voice performance. Stream chat replies and synthesize speech per sentence, so speech starts within 2 s of releasing the mic. Keep gestures, interruption, accuracy and memory. Benchmark before and after with limited live calls, and keep the current path if streaming is less reliable.
- **Phase 6 (current):** product refinement. Daily promises with button check-ins, rest days and rescheduling, a 7-day strip, follow-ups on missed plans, optional calendar reminder, expressive face, and framing that keeps him clear of the controls on every screen.

## Final P0 and P1 acceptance

- Implemented P0 work includes conversational personality, workout-switch callbacks, streamed speech, interruption, cancellation, conservative silence detection, public credit limits and private judge access.
- Implemented P1 work includes corrected saved preferences, consent controls, language persistence, localized starters, responsive scene framing and accessible secondary panels.
- Offline and hosted verification covers the voice paths, session isolation, saved preference correction, health-memory revocation, and credit admission.
- Live acceptance still requires approval for Sarvam calls to evaluate pronunciation, conversational behavior and microphone-to-playback latency. Physical-phone recording and final user visual approval are pending.
- Deployment is on hold. Commit changes directly to main.

## Performance backlog

- **End-to-end voice latency.** Measured 7.6 s from releasing the mic to speech starting (Phase 1 acceptance, headless Chrome, Hindi). STT, chat and TTS run one after another and TTS waits for the full reply. Candidates: stream chat and TTS, start TTS on the first sentence, overlap work. Phase 3 re-measure (Chrome, GPU): 3.6 s total, of which STT 0.6 s, chat 0.9 s, TTS 1.4 s, decode and start 0.7 s. **Phase 5 (done):** streamed reply. Release-to-speech median went from 3.0 s (2.6 to 3.9 s, 3 live runs) to 1.5 to 1.8 s (1.35 to 2.25 s, 6 live runs).

## Cost backlog

- **Extra chat call per turn.** Memory extraction (Phase 2) makes a second `sarvam-105b-conversations` call after every reply, so chat usage is doubled. Candidates: skip extraction for short or small-talk turns, batch several turns into one call, or have the main reply return facts in a structured field.

Later phases are not started until the previous one is confirmed.
