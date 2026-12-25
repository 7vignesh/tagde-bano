# Tagde Bano

An animated, multilingual Indian gym companion that talks to you in your language and gets you to show up. Built for the Sarvam AI Year-End Hackathon 2026, Hit the Gym track.

Status: **Phase 4**. An animated gym bro in a 3D gym. You talk to him by voice, and he gestures and lip-syncs as he replies. Memory and gym check-ins are stored in Supabase.

## Demo

1. Open the app. He waves and greets you based on your streak.
2. Tap the mic (or hold Space) and say something like "Bhai, aaj gym jaane ka mann nahi hai".
3. He answers in your language with a gesture (flex, squat, facepalm and others) and lip-syncs.
4. Tap "Make a promise", pick a focus and time, and tap "Remind me" for a calendar reminder. Come back later: he asks whether you went, and "I went!" logs it with a cheer. Rest days keep your streak.
5. "Bro's notes on you" shows what he remembered from the chat.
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
src/app/                 Next.js App Router (placeholder screen)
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
