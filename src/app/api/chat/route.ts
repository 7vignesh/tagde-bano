import { chatBodySchema, prepareChatTurn } from "@/lib/api/chat-turn";
import { errorResponse, invalidRequest } from "@/lib/api/respond";
import { admitVoice, voiceBudgetResponse, voiceCost } from "@/lib/api/voice-budget";
import { fitGesture, parseReplyGesture } from "@/lib/character/gestures";
import { trimForSpeech } from "@/lib/character/reply";
import { chat } from "@/lib/sarvam/chat";
import { SarvamError } from "@/lib/sarvam/errors";

/** One JSON reply. Used as the fallback when /api/reply streaming fails. */
export async function POST(request: Request): Promise<Response> {
  const body = chatBodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid chat request.");
  const admission = await admitVoice(request, "reply", voiceCost.chat);
  if (!admission.allowed) return voiceBudgetResponse(admission);

  let turn;
  try {
    turn = await prepareChatTurn(request, body.data, admission.session);
  } catch (e) {
    return admission.withSession(errorResponse(e));
  }

  let reply: string;
  let gesture;
  try {
    const raw = (
      await chat(
        turn.sarvam,
        { language: turn.language, messages: turn.messages, system: turn.system },
        { signal: request.signal },
      )
    ).reply;
    ({ gesture, text: reply } = parseReplyGesture(raw));
    reply = trimForSpeech(reply);
    gesture = fitGesture(gesture, turn.messages[turn.messages.length - 1].content);
  } catch (e) {
    return admission.withSession(errorResponse(e));
  }
  // A tag-only reply has nothing to say, which the client cannot speak.
  if (!reply)
    return admission.withSession(
      errorResponse(
        new SarvamError({ service: "chat", kind: "invalid_response", message: "Empty reply." }),
      ),
    );

  turn.remember(reply);
  return turn.withSession(Response.json({ reply, gesture }));
}
