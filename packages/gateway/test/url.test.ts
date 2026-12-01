import { describe, expect, it } from "vitest";
import { TooleryError } from "@toolery/protocol";
import { providerOrigin, resolveEndpoint, urlForDisplay } from "../src/index.ts";

describe("resolveEndpoint: openai-compatible", () => {
  const cases: [string, string][] = [
    ["https://api.openai.com", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1//", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/chat/completions", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/chat/completions/", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/responses", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/models", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com/v1/completions", "https://api.openai.com/v1/chat/completions"],
    ["  https://api.openai.com/v1  ", "https://api.openai.com/v1/chat/completions"],
    ["https://api.openai.com /v1\n", "https://api.openai.com/v1/chat/completions"],
    ["api.deepseek.com", "https://api.deepseek.com/v1/chat/completions"],
    ["localhost:11434", "http://localhost:11434/v1/chat/completions"],
    ["127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1/chat/completions"],
    ["http://localhost:11434/v1/", "http://localhost:11434/v1/chat/completions"],
    // A version segment anywhere in the path counts.
    ["https://open.bigmodel.cn/api/paas/v4", "https://open.bigmodel.cn/api/paas/v4/chat/completions"],
    ["https://dashscope.aliyuncs.com/compatible-mode/v1", "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"],
    ["https://generativelanguage.googleapis.com/v1beta/openai", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"],
    ["https://gateway.ai.cloudflare.com/v1/acct/gw/openai", "https://gateway.ai.cloudflare.com/v1/acct/gw/openai/chat/completions"],
    // A path without a version gets /v1.
    ["https://openrouter.ai/api", "https://openrouter.ai/api/v1/chat/completions"],
    ["https://api.groq.com/openai/", "https://api.groq.com/openai/v1/chat/completions"],
    // Query strings survive.
    ["https://proxy.example/v1?api-version=2024-10-21", "https://proxy.example/v1/chat/completions?api-version=2024-10-21"],
    // A trailing "#" means "use as typed".
    ["https://proxy.example/custom/path#", "https://proxy.example/custom/path"],
    ["HTTPS://API.EXAMPLE.COM/V1", "https://API.EXAMPLE.COM/V1/chat/completions"],
  ];
  it.each(cases)("%j → %s", (input, expected) => {
    expect(resolveEndpoint("openai-compatible", input, "gpt-x")).toBe(expected);
  });
});

describe("resolveEndpoint: anthropic", () => {
  const cases: [string, string][] = [
    ["https://api.anthropic.com", "https://api.anthropic.com/v1/messages"],
    ["https://api.anthropic.com/", "https://api.anthropic.com/v1/messages"],
    ["https://api.anthropic.com/v1", "https://api.anthropic.com/v1/messages"],
    ["https://api.anthropic.com/v1/", "https://api.anthropic.com/v1/messages"],
    ["https://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/messages"],
    ["https://api.anthropic.com/v1/models", "https://api.anthropic.com/v1/messages"],
    ["api.anthropic.com", "https://api.anthropic.com/v1/messages"],
    ["https://proxy.example/anthropic", "https://proxy.example/anthropic/v1/messages"],
    ["https://proxy.example/anthropic/v1", "https://proxy.example/anthropic/v1/messages"],
    [" https://api.anthropic.com/v1/messages/ ", "https://api.anthropic.com/v1/messages"],
    ["https://proxy.example/exact#", "https://proxy.example/exact"],
  ];
  it.each(cases)("%j → %s", (input, expected) => {
    expect(resolveEndpoint("anthropic", input, "claude-x")).toBe(expected);
  });
});

describe("resolveEndpoint: gemini", () => {
  const stream = "models/gemini-x:streamGenerateContent?alt=sse";
  const cases: [string, string][] = [
    ["https://generativelanguage.googleapis.com", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://generativelanguage.googleapis.com/", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://generativelanguage.googleapis.com/v1beta", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://generativelanguage.googleapis.com/v1", `https://generativelanguage.googleapis.com/v1/${stream}`],
    ["https://generativelanguage.googleapis.com/v1beta/models", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://generativelanguage.googleapis.com/v1beta/models/", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://generativelanguage.googleapis.com/v1beta/models/other", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    [
      "https://generativelanguage.googleapis.com/v1beta/models/pinned:generateContent",
      "https://generativelanguage.googleapis.com/v1beta/models/pinned:streamGenerateContent?alt=sse",
    ],
    [
      "https://generativelanguage.googleapis.com/v1beta/models/pinned:streamGenerateContent?alt=json",
      "https://generativelanguage.googleapis.com/v1beta/models/pinned:streamGenerateContent?alt=sse",
    ],
    ["https://proxy.example/google?x=1", `https://proxy.example/google/v1beta/models/gemini-x:streamGenerateContent?x=1&alt=sse`],
    ["generativelanguage.googleapis.com/v1beta/", `https://generativelanguage.googleapis.com/v1beta/${stream}`],
    ["https://proxy.example/exact#", "https://proxy.example/exact?alt=sse"],
  ];
  it.each(cases)("%j → %s", (input, expected) => {
    expect(resolveEndpoint("gemini", input, "gemini-x")).toBe(expected);
  });

  it("strips a models/ prefix from the model id and escapes the name", () => {
    expect(resolveEndpoint("gemini", "https://g.example", "models/gemini-x")).toBe(`https://g.example/v1beta/${stream}`);
    expect(resolveEndpoint("gemini", "https://g.example", "a b")).toBe(
      "https://g.example/v1beta/models/a%20b:streamGenerateContent?alt=sse",
    );
  });
});

describe("resolveEndpoint: unusable input", () => {
  it.each(["", "   ", "ftp://example.com", "https://", "://nohost"])("%j fails with not_configured", (input) => {
    let error: unknown;
    try {
      resolveEndpoint("openai-compatible", input, "m", "myprov");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TooleryError);
    expect((error as TooleryError).info.code).toBe("not_configured");
    expect((error as TooleryError).info.provider).toBe("myprov");
  });
});

describe("providerOrigin and urlForDisplay", () => {
  it("normalises the origin the same way as the endpoint", () => {
    expect(providerOrigin(" API.Example.com/v1/ ")).toBe("https://api.example.com");
    expect(providerOrigin("localhost:8080")).toBe("http://localhost:8080");
    expect(providerOrigin("https://a.example:8443/x")).toBe("https://a.example:8443");
  });
  it("drops the query string", () => {
    expect(urlForDisplay("https://a.example/v1/x?key=secret")).toBe("https://a.example/v1/x");
    expect(urlForDisplay("https://a.example/v1/x")).toBe("https://a.example/v1/x");
  });
});
