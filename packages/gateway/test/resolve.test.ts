import { describe, expect, it } from "vitest";
import { ask, expectTooleryError, flush, harness, IMAGE, testProvider } from "./helpers.ts";

describe("the provider a client is bound to", () => {
  it("fails with not_configured when there is no provider, before sending anything", async () => {
    const h = harness(null);
    const error = await expectTooleryError(h.gateway.complete(ask("q")));
    expect(error.info).toMatchObject({ code: "not_configured", retryable: false });
    expect(h.transport.calls).toHaveLength(0);
  });

  it.each(["", "   "])("fails with not_configured for the model %j and names the provider", async (model) => {
    const h = harness(testProvider("openai-compatible", model));
    const error = await expectTooleryError(h.gateway.complete(ask("q")));
    expect(error.info).toMatchObject({ code: "not_configured", provider: "p" });
    expect(error.message).toContain("no model");
    expect(h.transport.calls).toHaveLength(0);
  });

  it("fails with not_configured for an unusable base URL", async () => {
    const h = harness(testProvider("openai-compatible", "m", { baseUrl: "  " }));
    await expect(h.gateway.complete(ask("q"))).rejects.toMatchObject({ info: { code: "not_configured", provider: "p" } });
    expect(h.transport.calls).toHaveLength(0);
  });

  it("sends the provider's model as it is; the model may contain slashes", async () => {
    const h = harness(testProvider("openai-compatible", "vendor/model-x"));
    const promise = h.gateway.complete(ask("q"));
    promise.catch(() => {});
    await flush();
    expect(h.transport.last().request.providerId).toBe("p");
    expect(h.transport.last().body.model).toBe("vendor/model-x");
  });

  it("sends images to any provider; the provider decides whether it accepts them", async () => {
    const h = harness(testProvider("openai-compatible", "m"));
    const promise = h.gateway.complete({ messages: [{ role: "user", content: [{ type: "image", image: IMAGE }] }] });
    promise.catch(() => {});
    await flush();
    expect(h.transport.calls).toHaveLength(1);
    expect(h.images.requests).toHaveLength(1);
  });
});
