import { errorResponse, invalidRequest, languageSchema } from "@/lib/api/respond";
import { admitVoice, voiceBudgetResponse, voiceCost } from "@/lib/api/voice-budget";
import { loadSarvamConfig } from "@/lib/config/env";
import { transcribe } from "@/lib/sarvam/stt";

/** Sarvam REST STT accepts up to 30 s. 5 MB covers that for any browser codec. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return invalidRequest("Expected multipart form data.");
  }
  const audio = form.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) return invalidRequest("Missing audio.");
  if (audio.size > MAX_AUDIO_BYTES) return invalidRequest("Audio is too large.");
  const language = languageSchema.safeParse(form.get("language"));
  if (!language.success) return invalidRequest("Unsupported language.");
  const admission = await admitVoice(request, "recording", voiceCost.recording);
  if (!admission.allowed) return voiceBudgetResponse(admission);
  const name = audio instanceof File && audio.name ? audio.name : "audio.webm";

  try {
    const r = await transcribe(
      loadSarvamConfig(),
      { audio, filename: name, language: language.data },
      { signal: request.signal },
    );
    return admission.withSession(
      Response.json({ transcript: r.transcript, languageCode: r.languageCode }),
    );
  } catch (e) {
    return admission.withSession(errorResponse(e));
  }
}
