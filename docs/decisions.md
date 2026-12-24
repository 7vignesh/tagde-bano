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
