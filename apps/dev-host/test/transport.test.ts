import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { HttpResponseHead, ProviderConfig, ProviderHttpRequest, TransportFailure } from "@toolery/protocol";
import { LogBook } from "../src/log.ts";
import { createNodeTransport, credentialHeader, originOf, shortenBody, type HttpRecord } from "../src/transport.ts";

const KEY = "sk-test-0123456789-SECRET";

interface Outcome {
  head?: HttpResponseHead;
  text: string;
  chunks: string[];
  end: boolean;
  failure?: TransportFailure;
}

function collect(send: (handlers: Parameters<ReturnType<typeof createNodeTransport>["send"]>[1]) => () => void): {
  done: Promise<Outcome>;
  cancel: () => void;
  outcome: Outcome;
} {
  const outcome: Outcome = { text: "", chunks: [], end: false };
  let finish!: () => void;
  const done = new Promise<Outcome>((resolve) => (finish = () => resolve(outcome)));
  const cancel = send({
    onHead: (head) => (outcome.head = head),
    onText: (chunk) => {
      outcome.chunks.push(chunk);
      outcome.text += chunk;
    },
    onEnd: () => {
      outcome.end = true;
      finish();
    },
    onFailure: (failure) => {
      outcome.failure = failure;
      finish();
    },
  });
  return { done, cancel, outcome };
}

function streamResponse(chunks: Uint8Array[], init: { status?: number; gapMs?: number; stallAfter?: number } = {}): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (init.stallAfter !== undefined && i >= init.stallAfter) return new Promise(() => {});
      if (i >= chunks.length) return controller.close();
      if (init.gapMs) await new Promise((r) => setTimeout(r, init.gapMs));
      controller.enqueue(chunks[i++]!);
    },
  });
  return new Response(body, { status: init.status ?? 200, headers: { "Content-Type": "text/event-stream", "X-Request-Id": "abc" } });
}

interface FetchCall {
  url: string;
  init: RequestInit;
}

function setup(providers: ProviderConfig[], fetchImpl: (url: string, init: RequestInit) => Promise<Response>, credential: string | null = KEY) {
  const calls: FetchCall[] = [];
  const records: HttpRecord[] = [];
  const logs = new LogBook({ secrets: () => (credential ? [credential] : []) });
  const transport = createNodeTransport({
    providers: () => providers,
    credential: () => credential ?? undefined,
    log: (level, message, data) => logs.add(level, message, data),
    onRequest: (record) => records.push(record),
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return fetchImpl(String(url), init ?? {});
    }) as typeof fetch,
  });
  return { transport, calls, records, logs };
}

const OPENAI: ProviderConfig = { id: "openai", kind: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m" };
const request = (over: Partial<ProviderHttpRequest> = {}): ProviderHttpRequest => ({
  providerId: "openai",
  url: "https://api.example.com/v1/chat/completions",
  method: "POST",
  headers: { "content-type": "application/json" },
  body: '{"model":"m"}',
  ...over,
});

describe("origin check", () => {
  it("compares origins after URL normalisation", () => {
    expect(originOf("https://API.example.com:443/v1")).toBe("https://api.example.com");
    expect(originOf("ftp://example.com")).toBeNull();
    expect(originOf("not a url")).toBeNull();
  });

  for (const [label, url] of [
    ["another host", "https://evil.example.net/v1/chat/completions"],
    ["a subdomain", "https://x.api.example.com/v1/chat/completions"],
    ["another port", "https://api.example.com:8443/v1/chat/completions"],
    ["another scheme", "http://api.example.com/v1/chat/completions"],
    ["userinfo trick", "https://api.example.com@evil.example.net/v1"],
    ["an invalid URL", "::::"],
  ] as const) {
    it(`refuses ${label} without calling fetch`, async () => {
      const { transport, calls } = setup([OPENAI], async () => streamResponse([]));
      const { done } = collect((h) => transport.send(request({ url }), h));
      const outcome = await done;
      expect(outcome.failure?.code).toBe("permission_denied");
      expect(calls).toHaveLength(0);
    });
  }

  it("accepts a base URL typed without a scheme, as the gateway does", async () => {
    const { transport, calls } = setup([{ ...OPENAI, baseUrl: "api.example.com/v1/" }], async () => streamResponse([]));
    const outcome = await collect((h) => transport.send(request(), h)).done;
    expect(outcome.end).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it("fails with not_configured for an unknown provider", async () => {
    const { transport } = setup([OPENAI], async () => streamResponse([]));
    const outcome = await collect((h) => transport.send(request({ providerId: "other" }), h)).done;
    expect(outcome.failure?.code).toBe("not_configured");
  });
});

describe("credentials", () => {
  it("attaches the header that matches the provider kind", () => {
    expect(credentialHeader("openai-compatible", "k")).toEqual(["authorization", "Bearer k"]);
    expect(credentialHeader("anthropic", "k")).toEqual(["x-api-key", "k"]);
    expect(credentialHeader("gemini", "k")).toEqual(["x-goog-api-key", "k"]);
  });

  for (const provider of [
    OPENAI,
    { id: "openai", kind: "anthropic", baseUrl: "https://api.example.com", model: "m" },
    { id: "openai", kind: "gemini", baseUrl: "https://api.example.com/v1beta", model: "m" },
  ] satisfies ProviderConfig[]) {
    it(`sends the key only in the ${provider.kind} header and drops credential headers from the gateway`, async () => {
      const { transport, calls, records } = setup([provider], async () => streamResponse([]));
      await collect((h) => transport.send(request({ headers: { Authorization: "Bearer injected", "x-api-key": "injected", "x-custom": "1" } }), h)).done;
      const headers = calls[0]!.init.headers as { [name: string]: string };
      const [name, value] = credentialHeader(provider.kind, KEY);
      expect(headers[name]).toBe(value);
      expect(JSON.stringify(headers)).not.toContain("injected");
      expect(headers["x-custom"]).toBe("1");
      expect(calls[0]!.init.redirect).toBe("manual");
      // The debug record never contains the key.
      expect(JSON.stringify(records)).not.toContain(KEY);
    });
  }

  it("sends no credential header when there is no key", async () => {
    const { transport, calls } = setup([OPENAI], async () => streamResponse([]), null);
    await collect((h) => transport.send(request(), h)).done;
    expect(Object.keys(calls[0]!.init.headers as object).map((n) => n.toLowerCase())).not.toContain("authorization");
  });

  it("never logs the key, also when the server echoes it back in an error", async () => {
    const { transport, logs } = setup([OPENAI], async () => {
      throw new Error(`connection reset while sending Bearer ${KEY}`);
    });
    const outcome = await collect((h) => transport.send(request(), h)).done;
    expect(outcome.failure?.code).toBe("network");
    const logged = JSON.stringify(logs.entries());
    expect(logged).toContain("connection reset");
    expect(logged).not.toContain(KEY);
  });

  it("shortens image data in the debug record", () => {
    const body = JSON.stringify({ image: "A".repeat(5000), text: "hi" });
    expect(shortenBody(body)).toBe('{"image":"[5000 base64 characters]","text":"hi"}');
  });
});

describe("streaming", () => {
  it("decodes characters split between chunks", async () => {
    const bytes = new TextEncoder().encode("data: 你好，世界🙂\n\n");
    // Cut inside a three-byte and inside the four-byte character, and one byte at a time at the end.
    const cuts = [7, 8, 13, 19, 20, 21];
    const chunks: Uint8Array[] = [];
    let last = 0;
    for (const cut of [...cuts, bytes.length]) {
      chunks.push(bytes.slice(last, cut));
      last = cut;
    }
    const { transport } = setup([OPENAI], async () => streamResponse(chunks));
    const outcome = await collect((h) => transport.send(request(), h)).done;
    expect(outcome.end).toBe(true);
    expect(outcome.text).toBe("data: 你好，世界🙂\n\n");
    expect(outcome.text).not.toContain("�");
    expect(outcome.head).toMatchObject({ status: 200, headers: { "content-type": "text/event-stream", "x-request-id": "abc" } });
  });

  it("passes error statuses and their bodies through", async () => {
    const { transport } = setup([OPENAI], async () => streamResponse([new TextEncoder().encode('{"error":"bad key"}')], { status: 401 }));
    const outcome = await collect((h) => transport.send(request(), h)).done;
    expect(outcome.head!.status).toBe(401);
    expect(outcome.text).toBe('{"error":"bad key"}');
    expect(outcome.end).toBe(true);
  });

  it("times out when the response head does not arrive", async () => {
    const { transport } = setup([OPENAI], (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted")))));
    const outcome = await collect((h) => transport.send(request({ timeoutMs: 30 }), h)).done;
    expect(outcome.failure).toMatchObject({ code: "timeout" });
  });

  it("times out when the body stalls between chunks", async () => {
    const { transport } = setup([OPENAI], async () => streamResponse([new TextEncoder().encode("data: a\n\n")], { stallAfter: 1 }));
    const outcome = await collect((h) => transport.send(request({ idleTimeoutMs: 40 }), h)).done;
    expect(outcome.text).toBe("data: a\n\n");
    expect(outcome.failure).toMatchObject({ code: "timeout" });
  });

  it("stops calling handlers after cancel and aborts the request", async () => {
    let signal: AbortSignal | undefined;
    const encoder = new TextEncoder();
    const { transport } = setup([OPENAI], async (_url, init) => {
      signal = init.signal ?? undefined;
      return streamResponse([encoder.encode("a"), encoder.encode("b"), encoder.encode("c")], { gapMs: 30 });
    });
    const { cancel, outcome } = collect((h) => transport.send(request(), h));
    await new Promise((r) => setTimeout(r, 45));
    cancel();
    const seen = outcome.chunks.length;
    await new Promise((r) => setTimeout(r, 120));
    expect(signal?.aborted).toBe(true);
    expect(outcome.chunks.length).toBe(seen);
    expect(outcome.end).toBe(false);
    expect(outcome.failure).toBeUndefined();
  });
});

describe("over a real loopback connection", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it("streams bytes from a local server and sends the key there only", async () => {
    let received: IncomingHttpHeaders | undefined;
    server = createServer((req, res) => {
      received = req.headers;
      res.writeHead(200, { "content-type": "text/event-stream" });
      const bytes = Buffer.from("data: 数学公式\n\n");
      res.write(bytes.subarray(0, 8));
      setTimeout(() => {
        res.write(bytes.subarray(8));
        res.end();
      }, 20);
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const provider: ProviderConfig = { id: "local", kind: "openai-compatible", baseUrl: `http://127.0.0.1:${port}/v1`, model: "m" };
    const transport = createNodeTransport({ providers: () => [provider], credential: () => KEY, log: () => {} });
    const outcome = await collect((h) => transport.send(request({ providerId: "local", url: `http://127.0.0.1:${port}/v1/chat/completions` }), h)).done;
    expect(outcome.text).toBe("data: 数学公式\n\n");
    expect(received!.authorization).toBe(`Bearer ${KEY}`);
  });
});
