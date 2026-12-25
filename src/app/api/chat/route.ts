import { chatBodySchema, prepareChatTurn } from "@/lib/api/chat-turn";
import { errorResponse, invalidRequest } from "@/lib/api/respond";
import { parseReplyGesture } from "@/lib/character/gestures";
import { trimForSpeech } from "@/lib/character/reply";
import { chat } from "@/lib/sarvam/chat";
import { SarvamError } from "@/lib/sarvam/errors";

/** One JSON reply. Used as the fallback when /api/reply streaming fails. */
export async function POST(request: Request): Promise<Response> {
  const body = chatBodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid chat request.");

  let turn;
  try {
    turn = await prepareChatTurn(request, body.data);
  } catch (e) {
    return errorResponse(e);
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
  } catch (e) {
    return errorResponse(e);
  }
  // A tag-only reply has nothing to say, which the client cannot speak.
  if (!reply)
    return errorResponse(
      new SarvamError({ service: "chat", kind: "invalid_response", message: "Empty reply." }),
    );

  turn.remember(reply);
  return turn.withSession(Response.json({ reply, gesture }));
}
