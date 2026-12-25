<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Tagde Bano conventions

- Bun only. Never run npm, pnpm or yarn, and never create their lockfiles.
- Sarvam calls are server-side only (`src/lib/sarvam`). Never import `src/lib/config/env.ts` from a client component.
- The API key never goes in a NEXT_PUBLIC variable, a log, an error message or a test fixture. Errors are `SarvamError` with sanitized messages.
- Unit tests mock HTTP and must never call Sarvam. Live calls exist only in `scripts/smoke.ts` (`bun run smoke:*`) and need explicit user approval.
- Database access goes through `src/lib/store/supabase.ts` only. The secret key bypasses RLS, so every query must be scoped to the session's profile id. Schema changes are new files in `supabase/migrations` and need user approval before `db push`.
- Health details are stored only with the user's opt-in.
- The voice flow has two paths: streamed (`/api/reply`) and the fallback (`/api/chat` + `/api/speak`). Change both together and keep `tests/reply-stream.test.ts` passing (stream output must equal the non-streamed output).
- Keep animation logic in `src/lib/scene/poses.ts` (pure, unit tested). `gym-scene.ts` only builds meshes and applies poses.
- No unrequested retries. No new dependencies without a reason.
- Verify before finishing: `bun run check` and `bun run build`.
- Scope: see docs/roadmap.md. Do not build later phases early. Not a fitness tracker, calorie counter or dashboard.
