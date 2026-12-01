/**
 * The translate and formula tools through the real gateway. The AI is not
 * faked; only the network is: a transport that replays a provider's
 * streaming response chunk by chunk.
 */

import { afterEach, describe, expect, it } from "vitest";
import type { HttpStreamHandlers, ProviderHttpRequest, ProviderTransport } from "@toolery/protocol";
import { makeHost, PNG_BYTES, runTool, textInput, type TestHost } from "./helpers.ts";

const PIECES = ["Bonjour", " tout", " le", " monde", " — ", "ça", " va", " ?"];

/** OpenAI-style server-sent events for `pieces`, cut into network chunks at awkward places. */
function openAiStream(pieces: string[]): string[] {
  const events = pieces.map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`);
  events.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 8 } })}\n\n`);
  events.push("data: [DONE]\n\n");
  const all = events.join("");
  const chunks: string[] = [];
  for (let i = 0; i < all.length; i += 37) chunks.push(all.slice(i, i + 37));
  return chunks;
}

class ReplayTransport implements ProviderTransport {
  readonly requests: ProviderHttpRequest[] = [];
  constructor(private readonly chunks: string[], private readonly gapMs = 5) {}

  send(request: ProviderHttpRequest, handlers: HttpStreamHandlers): () => void {
    this.requests.push(request);
    let stopped = false;
    void (async () => {
      const wait = () => new Promise((r) => setTimeout(r, this.gapMs));
      await wait();
      if (stopped) return;
      handlers.onHead({ status: 200, headers: { "content-type": "text/event-stream" } });
      for (const chunk of this.chunks) {
        await wait();
        if (stopped) return;
        handlers.onText(chunk);
      }
      if (!stopped) handlers.onEnd();
    })();
    return () => {
      stopped = true;
    };
  }
}

const AI_SETTINGS = {
  ai: {
    providers: [
      { id: "replay", kind: "openai-compatible", baseUrl: "https://llm.example.test/v1", model: "text-model" },
      { id: "replay-vision", kind: "openai-compatible", baseUrl: "https://llm.example.test/v1", model: "vision-model" },
    ],
  },
  toolProviders: { "formula-latex": "replay-vision" },
};

describe("tools through the real gateway", () => {
  let t: TestHost;
  afterEach(() => t.cleanup());

  it("streams a translation from the provider into the view", async () => {
    const transport = new ReplayTransport(openAiStream(PIECES));
    t = makeHost({ transport, forceGateway: true }, AI_SETTINGS);
    const { final, view } = await runTool(t.host, "translate", textInput("Hello everyone, how are you?"));
    expect(final.status).toBe("done");

    const full = PIECES.join("");
    expect(final.steps.translate!.output).toEqual({ text: full, reasoning: null, finishReason: "stop" });

    // Partial output reached the view while the run was going.
    const partial = view
      .snapshots()
      .filter((s) => s.state.status === "running" && typeof s.props.translation === "string")
      .map((s) => s.props.translation as string);
    expect(partial.length).toBeGreaterThan(2);
    expect(partial.some((p) => p.length > 0 && p.length < full.length)).toBe(true);
    for (const p of partial) expect(full.startsWith(p)).toBe(true);
    expect(view.lastSnapshot()!.props.translation).toBe(full);

    // The gateway built a real request for the first provider's model.
    expect(transport.requests).toHaveLength(1);
    const sent = transport.requests[0]!;
    expect(sent.providerId).toBe("replay");
    expect(sent.url).toBe("https://llm.example.test/v1/chat/completions");
    const body = JSON.parse(sent.body!) as { model: string; stream: boolean; messages: { role: string; content: unknown }[] };
    expect(body.model).toBe("text-model");
    expect(body.stream).toBe(true);
    expect(JSON.stringify(body.messages)).toContain("Hello everyone, how are you?");

    const record = t.host.aiRecords()[0]!;
    expect(record).toMatchObject({ fake: false, status: "done", provider: "replay", model: "text-model", text: full });
  });

  it("sends the screenshot bytes to the provider chosen for the tool", async () => {
    const reply = ["```latex\n", "E = mc^2", "\n```"];
    const transport = new ReplayTransport(openAiStream(reply), 1);
    t = makeHost({ transport, forceGateway: true }, AI_SETTINGS);
    const image = t.host.images.put(PNG_BYTES, "image/png");
    const { final } = await runTool(t.host, "formula-latex", { kind: "image", image, source: "screenshot" });
    expect(final.status).toBe("done");
    expect(final.steps.clean!.output!.latex).toBe("E = mc^2");
    expect(transport.requests[0]!.providerId).toBe("replay-vision");
    const body = transport.requests[0]!.body!;
    expect(JSON.parse(body).model).toBe("vision-model");
    expect(body).toContain(Buffer.from(PNG_BYTES).toString("base64"));
  });

  it("reports a provider error as the run's error", async () => {
    const transport: ProviderTransport = {
      send(_request, handlers) {
        setTimeout(() => {
          handlers.onHead({ status: 401, headers: { "content-type": "application/json" } });
          handlers.onText('{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}');
          handlers.onEnd();
        }, 1);
        return () => {};
      },
    };
    t = makeHost({ transport, forceGateway: true }, AI_SETTINGS);
    const { final } = await runTool(t.host, "translate", textInput("Hello there, friend."));
    expect(final.status).toBe("error");
    expect(final.error).toMatchObject({ code: "auth", step: "translate", status: 401 });
  });

  it("goes through the Node transport with the stored key, which never reaches records or logs", async () => {
    const KEY = "sk-live-abcdefghijklmnop";
    const seen: { url: string; headers: { [name: string]: string } }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), headers: init!.headers as { [name: string]: string } });
      const bytes = new TextEncoder().encode(openAiStream(["你好", "，世界"]).join(""));
      // Split inside a multi-byte character.
      const cut = bytes.indexOf(0xe5) + 1;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0, cut));
          controller.enqueue(bytes.slice(cut));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as typeof fetch;
    t = makeHost({ fetch: fetchImpl }, AI_SETTINGS);
    expect(t.host.fakeReason()).toBe("no-credentials");
    t.host.credentials.set("replay", KEY);
    expect(t.host.fakeReason()).toBeNull();

    const { final } = await runTool(t.host, "translate", textInput("Hello, world. This is a test."));
    expect(final.status).toBe("done");
    expect(final.steps.translate!.output!.text).toBe("你好，世界");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(seen[0]!.url).toBe("https://llm.example.test/v1/chat/completions");

    const record = t.host.aiRecords()[0]!;
    expect(record.http).toMatchObject({ providerId: "replay", url: "https://llm.example.test/v1/chat/completions" });
    t.host.log("info", `a step that logs the key by mistake: ${KEY}`);
    const everything = JSON.stringify([t.host.aiRecords(), t.host.logs.entries(), t.host.settings.get()]);
    expect(everything).not.toContain(KEY);
    expect(everything).toContain("[redacted]");
  });
});
