# Tagde Bano — project handoff

Updated 2026-12-26. Read AGENTS.md and docs/roadmap.md first. This file records product decisions and reported development status; verify against the current checkout before editing.

## Objective

Sarvam Year-End Hackathon, Hit the Gym track. Official event: https://www.sarvam.ai/year-end-hackathon. Target submission deadline discussed: December 30; verify official deadline before submission.
Repository: https://github.com/7vignesh/tagde-bano. Build a memorable, simple, voice-first Indian gym companion, inspired by the interaction style of Talking Tom, not a clone of its character. Original fictional gym bro, no celebrity likeness or voice.

## Product direction (latest decision)

A gym buddy you can actually talk to, before, during or after a workout or at home. Casual desi humor, natural regional-language conversations, helpful fitness advice when asked (exercise form, training, rough nutrition estimates), and personalized memory. Keep conversations gym-related; gently redirect unrelated requests. Do not turn this into a calorie tracker, workout generator dashboard or compulsory attendance system. Accountability, promises, rest days, streaks and reminders are optional secondary features. Check-ins are self-reported, not verified attendance. Avoid shaming, unsafe exercise advice and false nutrition precision.

The user tested a conversation about chest day, then asked about back exercises; the bro remembered chest day and questioned the change. This natural callback is the key demo moment. Respect legitimate changes of plan. Distinguish in-session history from persistent memory; demonstrate the latter across reloads only when verified.

## Stack and constraints

Next.js App Router, React 19, TypeScript, Tailwind 4, Bun only, Three.js procedural character and gym. Sarvam server-side STT (saaras:v4), chat (sarvam-105b-conversations), TTS (bulbul:v4-flash). Supabase hosted Postgres for profiles, memories, gym_visits and daily_plans. Signed anonymous HTTP-only cookie; same-browser persistence, no cross-device identity or login. Secret key bypasses RLS: every query must be scoped to the authenticated session profile. RLS enabled, public roles denied. Explicit opt-in for health memory; revocation deletes health facts; Forget me cascades deletion. Never expose keys, raw credentials or personal data. Follow AGENTS.md for migration and live-call approval.

## Completed work (reported by local agent)

- Phase 0: bootstrap, validated Sarvam wrappers, offline tests and successful live smoke (08671f5).
- Phase 1: browser mic, STT/chat/TTS, playback, interruption, language selector; WebM MIME fix; public repo (c89cc68).
- Phase 2: persistent memory, consent, signed session, check-ins and deletion (daad7eb).
- Phase 3: procedural 3D gym bro, gestures, loudness-driven mouth, reduced-motion/WebGL fallback (b7d7597).
- Phase 4: greetings, humor, two-sentence replies, keyboard mic, mobile fixes (501a27b).
- Phase 5: /api/reply streams sentence-level speech, fallback /api/chat + /api/speak, parallel DB reads (d2ebd96). Reported speech-start latency improved from 7.6 s initially to about 1.5–1.8 s median in limited runs; occasional slower turns.
- Phase 6: daily plans, rescheduling/rest days, check-in/undo, seven-day progress, optional ICS reminder, facial expressions and framing (bfa225b). Reported 281 unit and 62 browser tests passed; migration applied. Roadmap still labels this phase current; reconcile with actual state. Three unidentified hosted profiles must remain untouched.
- Cost backlog: second chat call per turn for memory extraction; defer unless necessary.

## Current UX issue and next work

User personally tested the app: functionality works, but UI looks unpolished, procedural character looks like a prototype, environment is flat and dark, white caption clashes, tracker competes with conversation, and first-time users lack guidance. Judges may spend only a minute or two.

Direction: premium character-first experience, larger expressive original mascot, cohesive gym lighting and framing, clean typography, charcoal/warm orange as a proposed palette, integrated captions, prominent mic with clear states, three contextual tappable conversation starters, secondary plan/check-in and memory controls. Avoid clutter and unnecessary onboarding. Make desktop and mobile equally usable. Character art direction remains pending; do not mistake CSS changes for a finished redesign.

First-minute flow: greet, offer chest day/form tips/gym banter, allow tap or speech, generate real Sarvam replies, then offer a contextual follow-up such as asking about back instead. No fake scripted AI results. Make memory discoverable without a dashboard. Localize prompts for supported languages and keep accessible keyboard controls.

## Pending GitHub PR

https://github.com/7vignesh/tagde-bano/pull/1 — draft branch ux/voice-first, edits VoiceChat.tsx: tappable starters through existing streaming/fallback path, darker captions, collapsible plan, companion tagline. Five isolated prompt checks were reported; full Bun checks, browser and visual review were NOT performed in cloud. No 3D changes. Inspect current PR status and diff before integrating. Review concurrency, audio interruption, localization, disclosure accessibility, and update affected tests. Do not blindly merge or overwrite local work.

## Next session

1. Inspect git status, branch, latest commits, AGENTS.md and roadmap. Fetch PR branch; review before integrating.
2. Run Bun checks/build and browser tests locally. Review desktop/mobile screenshots and real interactions (live API calls only with approval).
3. Refine UX and character art direction, preserve working voice/memory/plan flows. Get user feedback before further redesign.
4. Production readiness: API abuse/rate limits, secrets, HTTPS mic, mobile compatibility (Safari MP4 not previously verified), error handling and privacy.
5. Deploy only with approval; prepare short demo and hackathon submission. No confirmed public deployment yet.

## Working preferences

Keep the product simple, technically reliable, useful and funny. Avoid feature bloat. User wants concise agent reports (under 150 words normally), including changes, tests, blockers and commit hash. Use Bun, verify before commit/push, and ask before hosted migrations, live calls or deployment. Update this handoff when major decisions change.
