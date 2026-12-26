# Tagde Bano

An animated, multilingual Indian gym companion for conversation, training advice and gym banter. Built for the Sarvam AI Year-End Hackathon 2026, Hit the Gym track.

The 3D gym bro responds with streamed speech, gestures and lip-sync. He can remember preferences, acknowledge a changed workout and follow up on self-reported plans. Final voice and physical-phone testing is in progress.

## Demo

1. Open the app. He waves and greets you based on your streak.
2. Tap the mic, hold Space, or select a conversation starter. Try "आज chest मारेंगे", then switch to back.
3. He answers in your language with a gesture (flex, squat, facepalm and others) and lip-syncs.
4. Open "Plan & progress" to optionally plan, check in or set a calendar reminder.
5. "Bro's notes on you" shows saved notes and lets you correct a preference.
6. "Forget me" clears everything.

## Setup

Requires [Bun](https://bun.sh) 1.3+.

```powershell
bun install
copy .env.example .env.local   # then add SARVAM_API_KEY to .env.local
bun run dev
```

The build and unit tests need no API key. Without the Supabase variables the app still talks, without memory.

### Memory (Supabase)

Set `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `SESSION_SECRET` in `.env.local` (see `.env.example`). The schema is in `supabase/migrations`. Apply it with `bunx supabase db push --remote` after `bunx supabase login` and `bunx supabase link`.

Memory is tied to one browser through a signed cookie. Clearing cookies or switching devices starts fresh. Users can view what is remembered, opt in to health details, and delete everything with "Forget me".

### Public demo and judge access

Production reserves budget in hosted Postgres before calling Sarvam. Apply the budget migration before enabling voice. Public sessions get six reply attempts and share a cumulative 200-credit reservation ceiling.

Set the server-only `JUDGE_ACCESS_CODE` to a randomly generated code with at least 32 characters. Share the code privately and direct judges to `/judge`. Successful entry grants one hour of access bound to the current browser session, with 30 reply attempts. Judges can use the shared counter up to 250 credits, preserving 50 credits above the public ceiling. `VOICE_BUDGET_MILLI_CREDITS` and `JUDGE_BUDGET_MILLI_CREDITS` configure those ceilings in thousandths of a credit.

Reservations include conservative allowances for speech and memory extraction and remain counted after failures. They track admitted usage rather than the exact provider bill. Clearing cookies resets a browser's session allowance. The shared budget persists.

## Commands

| Command                                | Purpose                                            |
| -------------------------------------- | -------------------------------------------------- |
| `bun run dev`                          | Dev server                                         |
| `bun run build`                        | Production build                                   |
| `bun run lint`                         | ESLint                                             |
| `bun run typecheck`                    | `tsc --noEmit`                                     |
| `bun run test`                         | Vitest, offline with mocked HTTP                   |
| `bun run format` / `format:check`      | Prettier                                           |
| `bun run check`                        | lint, typecheck, format check, tests               |
| `bun run test:e2e`                     | Browser tests with mocked APIs (run `build` first) |
| `bun run smoke:chat\|tts\|stt\|sarvam` | **Live** Sarvam calls, spend credits               |

Smoke tests are opt-in. `smoke:sarvam` makes 3 requests (chat, TTS, STT) and writes audio to `.smoke/` (git-ignored). `smoke:stt` needs `.smoke/tts.wav` from `smoke:tts`.

## Layout

```
src/app/                 Voice UI, private judge access and API routes
src/lib/config/env.ts    Server-only env validation (zod)
src/lib/sarvam/          stt.ts, chat.ts, tts.ts, shared http.ts and errors.ts
src/lib/character/       Character system prompt
src/lib/store/           Supabase access, scoped per profile
src/lib/memory/          Fact extraction and prompt context
src/lib/habit/           Timezone-aware dates and streaks
src/lib/scene/           Three.js gym, character and pose maths
src/lib/session.ts       Signed anonymous session cookie
supabase/                CLI config and migrations
scripts/smoke.ts         Live smoke tests
tests/                   Offline unit tests
docs/                    product, roadmap, decisions
```

## Sarvam models

Speech-to-text `saaras:v4` (POST `/speech-to-text`, codemix mode), chat `sarvam-105b-conversations` (POST `/v2/chat/completions`), text-to-speech `bulbul:v4-flash` (POST `/text-to-speech`). See [docs/decisions.md](docs/decisions.md).
