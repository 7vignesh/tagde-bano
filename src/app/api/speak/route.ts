import { z } from "zod";
import { errorResponse, invalidRequest, languageSchema } from "@/lib/api/respond";
import { loadSarvamConfig } from "@/lib/config/env";
import { synthesize, TTS_MAX_CHARS } from "@/lib/sarvam/tts";

const bodySchema = z.object({
  text: z.string().trim().min(1).max(TTS_MAX_CHARS),
  language: languageSchema,
});

export async function POST(request: Request): Promise<Response> {
  const body = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid speech request.");
  try {
    const r = await synthesize(loadSarvamConfig(), body.data, { signal: request.signal });
    return new Response(r.audio as BodyInit, {
      headers: { "content-type": r.mimeType, "cache-control": "no-store" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
