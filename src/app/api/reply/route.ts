import { chatBodySchema, prepareChatTurn } from "@/lib/api/chat-turn";
import { errorResponse, invalidRequest, publicError } from "@/lib/api/respond";
import { admitVoice, voiceBudgetResponse, voiceCost } from "@/lib/api/voice-budget";
import { fitGesture } from "@/lib/character/gestures";
import { ReplyStream } from "@/lib/character/reply-stream";
import { chatStream } from "@/lib/sarvam/chat-stream";
import { SarvamError } from "@/lib/sarvam/errors";
import { synthesizeStream } from "@/lib/sarvam/tts-stream";

/**
 * Streamed reply: chat tokens are split into sentences as they arrive, and
 * each sentence is sent to streaming TTS straight away, so speech can start
 * after the first sentence instead of after the whole reply.
 *
 * Response: NDJSON, one event per line, in this order:
 *   {"type":"gesture","gesture":"flex"}
 *   {"type":"sentence","index":0,"text":"...","audio":"<base64 mp3>"}   (1 or 2)
 *   {"type":"done","reply":"<full spoken text>"}
 * or, on failure at any point, {"type":"error","kind":"...","message":"..."}.
 */

type Event =
  | { type: "gesture"; gesture: string }
  | { type: "sentence"; index: number; text: string; audio: string }
  | { type: "done"; reply: string }
  | { type: "error"; kind: string; message: string; spoken: boolean };

async function readAll(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export async function POST(request: Request): Promise<Response> {
  const body = chatBodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid chat request.");
  const admission = await admitVoice(request, "reply", voiceCost.streamed);
  if (!admission.allowed) return voiceBudgetResponse(admission);

  let turn;
  try {
    turn = await prepareChatTurn(request, body.data, admission.session);
  } catch (e) {
    return admission.withSession(errorResponse(e));
  }
  const { sarvam, language } = turn;
  const disconnect = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnect.signal]);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      disconnect.abort();
    },
    async start(controller) {
      const send = (e: Event) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
      };
      const reply = new ReplyStream();
      const userText = turn.messages[turn.messages.length - 1].content;
      const spoken: string[] = [];
      let sentGesture = false;
      let sentCount = 0;
      // Speech is requested as soon as each sentence completes. The chain sends
      // results in order, each as soon as it and everything before it is ready,
      // while the chat stream keeps running.
      let chain: Promise<void> = Promise.resolve();
      let failed: unknown;

      const synth = async (text: string) => {
        const r = await synthesizeStream(sarvam, { text, language }, { signal });
        const bytes = await readAll(r.body);
        if (bytes.length === 0) {
          throw new SarvamError({
            service: "tts",
            kind: "invalid_response",
            message: "Empty audio.",
          });
        }
        return Buffer.from(bytes).toString("base64");
      };

      const queue = (sentences: string[]) => {
        if (sentences.length && !sentGesture) {
          sentGesture = true;
          send({ type: "gesture", gesture: fitGesture(reply.gesture, userText) });
        }
        for (const text of sentences) {
          const index = spoken.length;
          spoken.push(text);
          const audio = synth(text);
          audio.catch(() => {}); // Handled through the chain below.
          chain = chain.then(async () => {
            const b64 = await audio;
            send({ type: "sentence", index, text, audio: b64 });
            sentCount++;
          });
          chain.catch((e) => {
            failed ??= e;
          });
        }
      };

      try {
        for await (const delta of chatStream(
          sarvam,
          { language, messages: turn.messages, system: turn.system },
          { signal },
        )) {
          // Stop reading once speech failed or the reply hit its limit.
          if (signal.aborted || failed) break;
          queue(reply.push(delta));
          if (reply.full) break;
        }
        if (signal.aborted) return;
        if (!failed) queue(reply.flush());
        if (spoken.length === 0) {
          throw new SarvamError({
            service: "chat",
            kind: "invalid_response",
            message: "Empty reply.",
          });
        }
        await chain;
        if (signal.aborted) return;
        const full = spoken.join(" ");
        turn.remember(full);
        send({ type: "done", reply: full });
      } catch (e) {
        // Aborted by the client (interruption): nobody is listening.
        if (!signal.aborted) {
          const err = publicError(e);
          send({ type: "error", kind: err.kind, message: err.message, spoken: sentCount > 0 });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by a client disconnect.
        }
      }
    },
  });

  return turn.withSession(
    new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    }),
  );
}
