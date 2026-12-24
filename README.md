# Tagde Bano

An animated, multilingual Indian gym companion that talks to you in your language and gets you to show up. Built for the Sarvam AI Year-End Hackathon 2026, Hit the Gym track.

Status: **Phase 0**. Only the Sarvam integration and tooling exist. The UI is a placeholder.

## Setup

Requires [Bun](https://bun.sh) 1.3+.

```powershell
bun install
copy .env.example .env.local   # then add SARVAM_API_KEY to .env.local
bun run dev
```

The build and unit tests need no API key.

## Commands

| Command                                | Purpose                              |
| -------------------------------------- | ------------------------------------ |
| `bun run dev`                          | Dev server                           |
| `bun run build`                        | Production build                     |
| `bun run lint`                         | ESLint                               |
| `bun run typecheck`                    | `tsc --noEmit`                       |
| `bun run test`                         | Vitest, offline with mocked HTTP     |
| `bun run format` / `format:check`      | Prettier                             |
| `bun run check`                        | lint, typecheck, format check, tests |
| `bun run smoke:chat\|tts\|stt\|sarvam` | **Live** Sarvam calls, spend credits |

Smoke tests are opt-in. `smoke:sarvam` makes 3 requests (chat, TTS, STT) and writes audio to `.smoke/` (git-ignored). `smoke:stt` needs `.smoke/tts.wav` from `smoke:tts`.

## Layout

```
src/app/                 Next.js App Router (placeholder screen)
src/lib/config/env.ts    Server-only env validation (zod)
src/lib/sarvam/          stt.ts, chat.ts, tts.ts, shared http.ts and errors.ts
src/lib/character/       Character system prompt
scripts/smoke.ts         Live smoke tests
tests/                   Offline unit tests
docs/                    product, roadmap, decisions
```

## Sarvam models

Speech-to-text `saaras:v4` (POST `/speech-to-text`, codemix mode), chat `sarvam-105b-conversations` (POST `/v2/chat/completions`), text-to-speech `bulbul:v4-flash` (POST `/text-to-speech`). See [docs/decisions.md](docs/decisions.md).
