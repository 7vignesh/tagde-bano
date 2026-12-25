# Decisions

Verified against https://docs.sarvam.ai on the day Phase 0 was written.

- **Package manager:** Bun only.
- **Auth:** `api-subscription-key` header. A bad key returns 403 on these APIs, 402 means no credits.
- **STT:** `POST /speech-to-text`, multipart, `model=saaras:v4`, `mode=codemix`, `language_code` optional (`unknown` auto-detects). REST limit is 30 seconds of audio.
- **Chat:** `POST /v2/chat/completions` (OpenAI-compatible), `model=sarvam-105b-conversations` (32k context, built for real-time dialogue). Non-streaming for now.
- **TTS:** `POST /text-to-speech`, JSON, `model=bulbul:v4-flash`, `language_code` required, text up to 2,500 chars, base64 WAV in `audios[]`. Speakers for v4-flash are persona IDs such as `shubh_hi_conversational`. Default is `shubh_enhi_ads`. Set `SARVAM_TTS_SPEAKER` to choose one. Speakers are not shared with `bulbul:v3`.
- **Pricing (docs, INR):** 105B chat Rs 10 per 1M input, Rs 25 per 1M output tokens (introductory, through 2026). Bulbul v4 Flash from Rs 1.60 to 2.00 per 10K characters depending on plan. Smoke tests do not print cost estimates.
- **No retries:** a failed call fails. Retrying spends credits, so callers decide.
- **Privacy:** user audio and text are never logged. Errors carry status, kind and request ID only.
- **Model unavailable:** surfaced as `model_unavailable` with the upstream message. No silent fallback to another model or provider.
- **Fetch:** native fetch, no Sarvam SDK.

## Phase 2: memory

- **Storage:** hosted Supabase project `sarvam`, schema in `supabase/migrations`. Only the Next.js server talks to it, via the Data API with the secret key on the `apikey` header (`sb_secret_` keys are not JWTs, so no Bearer header).
- **Isolation:** the secret key bypasses RLS. RLS is on with no policies and `anon`/`authenticated` have no grants, so the public API exposes nothing. In the server, `src/lib/store/supabase.ts` adds the caller's profile filter to every read, update and delete and stamps it on every insert. Ids must be UUIDs, so filters cannot be injected.
- **Identity:** no login. A random UUID in an HttpOnly, SameSite=Lax cookie (Secure in production), signed with HMAC-SHA256 using `SESSION_SECRET`. A forged or tampered cookie is ignored and a fresh profile starts.
- **Limitation:** memory belongs to one browser. Clearing cookies, private windows or another device start fresh, and there is no recovery. Accounts could fix this later.
- **Extraction:** after each reply, Next.js `after()` makes one extra chat call that returns up to 3 facts and whether the user went to the gym today or yesterday. It is best-effort and adds no latency to the reply. It doubles chat calls.
- **Health data:** facts about injuries, illness, medication and similar are stored only if the user ticks the opt-in. The model's label is backed up by a keyword check. Turning consent off deletes stored health facts.
- **Visits:** one row per user per local calendar date (primary key), so duplicates are impossible. The date comes from the browser's IANA timezone, with `Asia/Kolkata` as the fallback.
- **Forget me:** deletes the profile. Memories and visits cascade, then the cookie is cleared.
- **No database, still talks:** without the Supabase env vars, or when the database is down, chat works as in Phase 1 with no memory.

## Phase 3: gym and character

- **Rendering:** plain `three` (no React Three Fiber, no model files). The gym and character are built from primitives in `src/lib/scene/gym-scene.ts`, so there are no assets to download. The module loads with a dynamic import after first paint.
- **Animation:** pose maths is pure and tested (`src/lib/scene/poses.ts`). The character's pose follows the conversation state (idle, listening, thinking, speaking). While speaking it adds a gesture, with frame-rate independent blending between poses.
- **Gestures:** the chat model starts each reply with one tag from a fixed list (`[flex]`, `[squat]`, `[cheer]` and others). The server strips the tag so it is never spoken, shown or passed to memory extraction, and returns it as `gesture`. Unknown or missing tags fall back to `talk`. A reply that is only a tag counts as invalid.
- **Lip-sync:** a Web Audio analyser reads the loudness of the speech audio and drives the mouth. Without Web Audio, playback still works and the mouth stays closed.
- **Fallbacks:** without WebGL the controls still work over a plain background. `prefers-reduced-motion` freezes the looping animation and keeps the poses.

## Phase 4: polish

- **Greeting:** a local opening line picked from the streak (new, streak, comeback, done today), shown with a wave. No API call, and it isn't spoken, because browsers block audio before the first tap.
- **Reply length:** the server keeps at most two sentences and 220 characters, cutting only at sentence ends. Short replies keep the conversation snappy and TTS cheap.
- **Input:** tap the mic, or hold Space to talk on desktop. A second tap while the mic is opening is ignored, so only one recorder ever runs.
- **Browser tests:** `bun run test:e2e` (Playwright, installed Chrome, fake mic). Every `/api` route is mocked and the server starts with empty credentials, so no tests reach Sarvam or Supabase. They run serially because Chrome's fake microphone drops recordings when several browsers share it.
