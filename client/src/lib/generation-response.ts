export interface SSECallbacks {
  onProgress?: (event: { phase: string; message: string; progress: number }) => void;
  onComplete?: (data: any) => void;
  onError?: (error: { message: string; error?: string; statusCode?: number }) => void;
}

export class GenerationFailure extends Error {
  constructor(message: string, readonly code?: string, readonly status?: number) { super(message); }
}

export async function consumeGeneration(response: Response, callbacks: SSECallbacks) {
  const fail = (payload: { message?: string; error?: string; statusCode?: number }) => {
    const message = payload.message || payload.error || "Generation failed";
    callbacks.onError?.({ ...payload, message });
    throw new GenerationFailure(message, payload.error, payload.statusCode ?? response.status);
  };
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const payload = await response.json().catch(() => null);
    if (response.ok && payload?.idempotent && (payload.post || payload.version)) {
      callbacks.onComplete?.({ ...payload, ...payload.version });
      return;
    }
    if (!payload) throw new Error("Generation interrupted");
    return fail(payload);
  }
  if (!response.ok || !response.body) throw new Error("Generation interrupted");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      const messages = buffer.split(/\r?\n\r?\n/);
      buffer = messages.pop()!;
      for (const msg of messages) {
        const type = /^event:\s*(\w+)/m.exec(msg)?.[1];
        if (!type) continue;
        const data = JSON.parse(msg.split(/\r?\n/).filter(s => s.startsWith("data:")).map(s => s.slice(5)).join("\n"));
        if (type === "error") return fail(data);
        if (type === "progress") callbacks.onProgress?.(data);
        if (type === "complete" && data && typeof data === "object" && Object.keys(data).length) {
          callbacks.onComplete?.(data);
          return;
        }
      }
    }
    throw new Error("Generation interrupted");
  } finally {
    await reader.cancel().catch(() => {});
  }
}
