import { z } from "zod";
import { errorResponse, invalidRequest, languageSchema } from "@/lib/api/respond";
import { loadSarvamConfig } from "@/lib/config/env";
import { chat } from "@/lib/sarvam/chat";

const bodySchema = z.object({
  language: languageSchema,
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20)
    .refine((m) => m.at(-1)?.role === "user", "Last message must be from the user."),
});

export async function POST(request: Request): Promise<Response> {
  const body = bodySchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return invalidRequest("Invalid chat request.");
  try {
    const r = await chat(loadSarvamConfig(), body.data, { signal: request.signal });
    return Response.json({ reply: r.reply });
  } catch (e) {
    return errorResponse(e);
  }
}
