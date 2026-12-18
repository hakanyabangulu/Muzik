import { NextResponse } from "next/server";
import { analyzeRequestSchema, errorResponseSchema, formatZodError } from "@/lib/schemas";
import { analyzeLyrics, isOllamaReachable, OllamaError } from "@/lib/ollama";

export const runtime = "nodejs";
export const maxDuration = 1800;

function jsonError(message: string, status: number) {
  return NextResponse.json(errorResponseSchema.parse({ error: message }), { status });
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("JSON bozuk. İstek gövdesi geçerli JSON değil.", 400);
  }

  const parsed = analyzeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(`İstek doğrulanamadı: ${formatZodError(parsed.error)}`, 400);
  }

  const reachable = await isOllamaReachable();
  if (!reachable) {
    return jsonError("Ollama çalışıyor mu? `brew services start ollama`", 503);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };
      controller.enqueue(encoder.encode(`:${" ".repeat(2048)}\n\n`));

      try {
        const lesson = await analyzeLyrics({
          ...parsed.data,
          signal: req.signal,
          onProgress: (progress) => {
            send("progress", progress);
          },
        });
        send("done", lesson);
      } catch (err) {
        const message =
          err instanceof OllamaError
            ? err.message
            : "Analiz başarısız oldu. Ollama çalışıyor mu ve model yüklü mü?";
        send("error", { message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
