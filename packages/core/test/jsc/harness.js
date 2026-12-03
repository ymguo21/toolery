/*
 * End-to-end scenarios for the bundled core (dist/core.js), written as a
 * classic script in plain ECMAScript 2022 so the very same file runs in
 * JavaScriptCore (the `jsc` shell, see run-jsc.js) and in a Node `vm` context
 * without platform globals (see ../vm.test.ts).
 *
 * The native host is faked in JS: tool files come from `FIXTURE`, time is a
 * virtual clock, and provider responses are replayed chunk by chunk. Every
 * answer the fake host gives goes through its task queue, never synchronously
 * from inside a native call, exactly as the boundary contract demands.
 *
 * Expects on the global object: `tooleryCore` (the bundle) and `FIXTURE`
 * ({ tools: [{ id, file, text }], files: { "<folder>": { "<path>": text } } }).
 * Leaves `tooleryHarness` on the global object. A driver runs each scenario:
 *
 *     scenario.setup(); do { drainMicrotasks } while (harness.tick()); scenario.check();
 */
(function () {
  "use strict";

  const core = globalThis.tooleryCore;
  const FIXTURE = globalThis.FIXTURE;

  // ───────────── results ─────────────

  const results = [];
  let currentScenario = "";

  function check(condition, name, detail) {
    results.push({ scenario: currentScenario, name, ok: Boolean(condition), detail: condition ? undefined : detail });
  }
  function equal(actual, expected, name) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    check(a === e, name, `expected ${e}, got ${a}`);
  }
  function info(name, value) {
    results.push({ scenario: currentScenario, name, ok: true, info: value });
  }

  // ───────────── virtual clock and task queue ─────────────

  let now = 1000;
  let seq = 0;
  let tasks = [];

  function schedule(delay, fn, label) {
    const task = { at: now + Math.max(0, delay || 0), seq: ++seq, fn, label, cancelled: false };
    tasks.push(task);
    return task;
  }

  /** Runs the next due task (advancing the clock to it). False when there is nothing left. */
  function tick() {
    tasks = tasks.filter((t) => !t.cancelled);
    if (tasks.length === 0) return false;
    tasks.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const task = tasks.shift();
    if (task.at > now) now = task.at;
    try {
      task.fn();
    } catch (error) {
      check(false, `host task ${task.label} threw`, String(error && error.stack ? error.stack : error));
    }
    return true;
  }

  function reset() {
    tasks = [];
    now = 1000;
  }

  // ───────────── replayed provider responses ─────────────

  /** OpenAI-style server-sent events for `pieces`, cut into chunks of `size` characters. */
  function openAiStream(pieces, size) {
    const events = pieces.map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p } }] })}\n\n`);
    events.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 12, completion_tokens: 8 } })}\n\n`);
    events.push("data: [DONE]\n\n");
    // By code points: the host never splits a character between chunks.
    const all = Array.from(events.join(""));
    const step = size || 37;
    const chunks = [];
    for (let i = 0; i < all.length; i += step) chunks.push(all.slice(i, i + step).join(""));
    return chunks;
  }

  const SETTINGS = {
    ai: {
      providers: [
        { id: "replay", kind: "openai-compatible", baseUrl: "  llm.example.test/v1 ", model: "text-model" },
        { id: "replay-vision", kind: "openai-compatible", baseUrl: "llm.example.test/v1", model: "vision-model" },
      ],
    },
    languages: { primary: "zh-Hans", secondary: "en" },
    locale: "en",
    theme: "light",
    toolParams: {},
    toolProviders: { "formula-latex": "replay-vision" },
  };

  const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

  // ───────────── the fake native host ─────────────

  /**
   * A NativeHost in plain JS. `respond(request)` chooses the replay for an
   * HTTP request: { status, headers, chunks, gapMs, hang, endless }.
   */
  function makeHost(options) {
    const opts = options || {};
    const rec = {
      logs: [],
      posts: {},
      ended: {},
      toolbars: {},
      resized: {},
      followUps: {},
      errors: {},
      actions: [],
      http: [],
      cancelledHttp: [],
      images: [],
      timersStarted: 0,
      timersCancelled: 0,
      reads: [],
      afterCancel: [],
    };
    const timers = new Map();
    const http = new Map();
    let api = null;
    const settings = opts.settings || SETTINGS;

    const native = {
      settings: () => JSON.stringify(settings),
      now: () => now,
      log: (level, message, dataJson) => {
        rec.logs.push({ level, message, data: dataJson });
      },
      startTimer: (id, delayMs) => {
        rec.timersStarted += 1;
        timers.set(
          id,
          schedule(delayMs, () => {
            timers.delete(id);
            api.timerFired(id);
          }, `timer ${id}`),
        );
      },
      cancelTimer: (id) => {
        const task = timers.get(id);
        if (task) {
          rec.timersCancelled += 1;
          task.cancelled = true;
          timers.delete(id);
        }
      },
      httpSend: (id, requestJson) => {
        const request = JSON.parse(requestJson);
        rec.http.push({ id, request });
        const provider = settings.ai.providers.find((p) => p.id === request.providerId);
        const handle = { tasks: [], done: false };
        http.set(id, handle);
        const later = (delay, fn) => handle.tasks.push(schedule(delay, () => !handle.done && fn(), `http ${id}`));
        const finish = () => {
          handle.done = true;
          http.delete(id);
        };
        if (!provider) {
          later(0, () => {
            finish();
            api.httpFail(id, "not_configured", `No provider ${request.providerId}`);
          });
          return;
        }
        // The rule the Swift host follows: ask the core script for the origin
        // rule, never re-implement it.
        if (!core.sameOrigin(provider.baseUrl, request.url)) {
          later(0, () => {
            finish();
            api.httpFail(id, "permission_denied", `Refusing ${request.url}`);
          });
          return;
        }
        const reply = opts.respond ? opts.respond(request, rec.http.length - 1) : null;
        if (!reply) {
          later(0, () => {
            finish();
            api.httpFail(id, "network", "No replay for this request");
          });
          return;
        }
        const gap = reply.gapMs === undefined ? 5 : reply.gapMs;
        let at = gap;
        later(at, () => api.httpHead(id, reply.status || 200, JSON.stringify(reply.headers || { "content-type": "text/event-stream" })));
        if (reply.hang) return;
        for (const chunk of reply.chunks || []) {
          at += gap;
          later(at, () => api.httpText(id, chunk));
        }
        at += gap;
        later(at, () => {
          finish();
          api.httpEnd(id);
        });
      },
      httpCancel: (id) => {
        rec.cancelledHttp.push(id);
        const handle = http.get(id);
        if (!handle) return;
        handle.done = true;
        for (const task of handle.tasks) task.cancelled = true;
        http.delete(id);
      },
      readText: (callId, folder, path) => {
        rec.reads.push(folder + "|" + path);
        schedule(0, () => {
          if (path.startsWith("/") || path.split("/").includes("..")) {
            api.rejectCall(callId, JSON.stringify({ code: "permission_denied", message: `${path} leaves the folder` }));
            return;
          }
          const files = FIXTURE.files[folder] || {};
          const key = path.replace(/^\.\//, "");
          if (Object.prototype.hasOwnProperty.call(files, key)) api.resolveText(callId, files[key]);
          else api.rejectCall(callId, JSON.stringify({ code: "step_failed", message: `No file ${folder}/${key}` }));
        }, `readText ${path}`);
      },
      imageData: (callId, imageJson, optionsJson) => {
        const image = JSON.parse(imageJson);
        rec.images.push({ image, options: JSON.parse(optionsJson) });
        schedule(1, () => api.resolveCall(callId, JSON.stringify({ base64: PNG_BASE64, mime: "image/png", width: 1, height: 1 })), "imageData");
      },
      performAction: (callId, action, payloadJson, contextJson) => {
        rec.actions.push({ action, payload: JSON.parse(payloadJson), context: JSON.parse(contextJson) });
        schedule(0, () => api.resolveCall(callId, "null"), `action ${action}`);
      },
      postToView: (sessionId, messageJson) => {
        const message = JSON.parse(messageJson);
        (rec.posts[sessionId] = rec.posts[sessionId] || []).push(message);
        if (opts.onPost) opts.onPost(sessionId, message);
      },
      viewResized: (sessionId, height) => {
        (rec.resized[sessionId] = rec.resized[sessionId] || []).push(height);
      },
      viewCommandsChanged: (sessionId, toolbarJson) => {
        (rec.toolbars[sessionId] = rec.toolbars[sessionId] || []).push(JSON.parse(toolbarJson));
      },
      followUpChanged: (sessionId, followUpJson) => {
        (rec.followUps[sessionId] = rec.followUps[sessionId] || []).push(JSON.parse(followUpJson));
      },
      runEnded: (sessionId, stateJson) => {
        const state = JSON.parse(stateJson);
        (rec.ended[sessionId] = rec.ended[sessionId] || []).push(state);
        if (opts.onEnded) opts.onEnded(sessionId, state);
      },
      reportError: (sessionId, errorJson) => {
        (rec.errors[sessionId] = rec.errors[sessionId] || []).push(JSON.parse(errorJson));
      },
    };
    api = core.createCore(native);
    return { api, rec, native, http };
  }

  /** The repository's tools as a host bundles them; hosts pass these first. */
  function bundledSources() {
    return FIXTURE.tools.map((m) => ({ folder: `bundled/${m.id}`, file: m.file, text: m.text }));
  }

  /** Sends a view message from a host task, as a web view callback would arrive. */
  function fromView(api, sessionId, message, delay) {
    schedule(delay || 0, () => api.viewMessage(sessionId, JSON.stringify(message)), `view ${message.type}`);
  }

  function snapshotsOf(rec, sessionId) {
    return (rec.posts[sessionId] || []).filter((m) => m.type === "snapshot").map((m) => m.snapshot);
  }

  const TRANSLATION = ["大家好", "，", "你们", "好吗", "？", "😀👍🏽"];
  const GRAMMAR_SOURCE = "I dont think teh answer is right, and their is alot more to check.";
  const GRAMMAR_FIXED = "I don't think the answer is right, and there is a lot more to check.";
  const EXPLANATION = ["[required]\n", "“teh” is a typo", " for “the”."];

  // ───────────── scenarios ─────────────

  const scenarios = [];
  function scenario(name, setup, verify) {
    scenarios.push({
      name,
      setup() {
        currentScenario = name;
        reset();
        this.context = setup();
      },
      check() {
        currentScenario = name;
        try {
          verify(this.context);
        } catch (error) {
          check(false, "verification threw", String(error && error.stack ? error.stack : error));
        }
      },
    });
  }

  scenario(
    "environment",
    () => {
      const facts = {};
      const tryIt = (name, fn) => {
        try {
          facts[name] = fn();
        } catch (error) {
          facts[name] = `throws ${error && error.name}: ${error && error.message}`;
        }
      };
      tryIt("regex \\p{L}", () => /^\p{L}+$/u.test("Größe漢字"));
      tryIt("regex Script=Han", () => new RegExp("^\\p{Script=Han}+$", "u").test("漢字"));
      tryIt("regex Script=Hiragana", () => new RegExp("^\\p{Script=Hiragana}+$", "u").test("ひらがな"));
      tryIt("regex Extended_Pictographic", () => new RegExp("^\\p{Extended_Pictographic}$", "u").test("😀"));
      tryIt("regex named groups", () => /(?<w>\w+)/.exec("ab").groups.w === "ab");
      tryIt("regex lookbehind", () => new RegExp("(?<=a)b").test("ab"));
      tryIt("regex flag d", () => Array.isArray(new RegExp("b", "d").exec("ab").indices));
      tryIt("String.prototype.at", () => "abc".at(-1) === "c");
      tryIt("String.prototype.replaceAll", () => "a.a".replaceAll(".", "-") === "a-a");
      tryIt("String.prototype.matchAll", () => [..."a1b2".matchAll(/\d/g)].length === 2);
      tryIt("String.prototype.normalize NFC", () => "é".normalize("NFC") === "é");
      tryIt("String.prototype.normalize NFKC", () => "ＡＢ１".normalize("NFKC") === "AB1");
      tryIt("String.prototype.isWellFormed", () => typeof "".isWellFormed === "function");
      tryIt("toLocaleUpperCase tr", () => "i".toLocaleUpperCase("tr") === "İ");
      tryIt("localeCompare de", () => "ä".localeCompare("z", "de") < 0);
      tryIt("Object.hasOwn", () => typeof Object.hasOwn === "function");
      tryIt("Array.prototype.findLast", () => typeof [].findLast === "function");
      tryIt("Intl", () => typeof Intl === "object");
      tryIt("Intl.Segmenter", () => typeof Intl.Segmenter === "function" && [...new Intl.Segmenter("zh", { granularity: "word" }).segment("你好世界")].length);
      tryIt("Intl.PluralRules", () => new Intl.PluralRules("en").select(1));
      tryIt("Intl.DisplayNames", () => new Intl.DisplayNames(["en"], { type: "language" }).of("ja"));
      tryIt("Intl.Collator", () => new Intl.Collator("zh").compare("a", "b"));
      tryIt("Intl.NumberFormat", () => new Intl.NumberFormat("de-DE").format(1234.5));
      tryIt("Intl.DateTimeFormat", () => typeof new Intl.DateTimeFormat("en").format(0));
      tryIt("Intl.Locale", () => new Intl.Locale("zh-Hans-CN").script);
      for (const name of ["console", "structuredClone", "setTimeout", "queueMicrotask", "TextDecoder", "TextEncoder", "URL", "fetch", "AbortController", "process", "window", "self"]) {
        facts[`typeof ${name}`] = typeof globalThis[name];
      }
      tryIt("Error.stack", () => {
        try {
          throw new Error("sample");
        } catch (error) {
          return String(error.stack).split("\n")[0];
        }
      });
      tryIt("Error.stack via indirect eval with sourceURL", () => {
        const fn = (0, eval)("(function sample() { throw new Error('sample'); })\n//# sourceURL=toolery-step://sample.js");
        try {
          fn();
        } catch (error) {
          return String(error.stack).split("\n")[0];
        }
        return "no throw";
      });
      return facts;
    },
    (facts) => {
      for (const name of ["regex \\p{L}", "regex Script=Han", "regex Script=Hiragana", "regex Extended_Pictographic", "regex named groups"]) {
        check(facts[name] === true, `${name} works (the core relies on it)`, String(facts[name]));
      }
      for (const name of Object.keys(facts)) info(name, facts[name]);
      equal(Object.keys(core.build).sort(), ["coreSteps", "target"], "the build info names the target and the core steps, nothing of tools");
      check(core.build.coreSteps.includes("core/llm") && core.build.coreSteps.includes("core/diff"), "the bundle carries the core steps", core.build.coreSteps.join(","));
      check(core.nativeApiVersion === 1, "nativeApiVersion is 1", String(core.nativeApiVersion));
      let replaced = true;
      try {
        globalThis.tooleryCore = null;
        replaced = globalThis.tooleryCore !== core;
      } catch {
        replaced = globalThis.tooleryCore !== core;
      }
      check(!replaced, "tooleryCore cannot be replaced", "it was replaced");
    },
  );

  scenario(
    "origin rule",
    () => null,
    () => {
      const cases = [
        ["api.openai.com", "https://api.openai.com/v1/chat/completions", true],
        ["  https://API.OpenAI.com/v1/ ", "https://api.openai.com/v1/chat/completions", true],
        ["localhost:11434", "http://localhost:11434/v1/chat/completions", true],
        ["localhost:11434", "https://localhost:11434/v1/chat/completions", false],
        ["https://api.openai.com", "https://api.openai.com.evil.test/v1", false],
        ["https://api.openai.com", "https://api.openai.com@evil.test/v1", false],
        ["https://api.openai.com", "https://api.openai.com:8443/v1", false],
        ["https://api.openai.com", "http://api.openai.com/v1", false],
        ["https://api.openai.com", "not a url", false],
        ["", "https://api.openai.com/v1", false],
        ["ftp://api.openai.com", "ftp://api.openai.com/x", false],
      ];
      for (const [base, url, expected] of cases) equal(core.sameOrigin(base, url), expected, `sameOrigin(${JSON.stringify(base)}, ${JSON.stringify(url)})`);
      equal(JSON.parse(core.providerOrigin(" generativelanguage.googleapis.com ")), { ok: true, origin: "https://generativelanguage.googleapis.com" }, "providerOrigin adds the scheme");
      const bad = JSON.parse(core.providerOrigin("   "));
      equal([bad.ok, bad.error && bad.error.code], [false, "not_configured"], "providerOrigin of an empty URL fails with not_configured");
    },
  );

  scenario(
    "translate with a view",
    () => {
      const ctx = { session: "panel-1", commandsSent: false, followUps: false, toolbarParams: null };
      const host = makeHost({
        respond: (request, index) => {
          const body = JSON.parse(request.body);
          ctx.lastBody = body;
          return index === 0 ? { chunks: openAiStream(TRANSLATION, 7) } : { chunks: openAiStream(["こんにちは"], 5) };
        },
        onPost: (sessionId, message) => {
          if (message.type === "snapshot" && !ctx.commandsSent) {
            ctx.commandsSent = true;
            fromView(host.api, sessionId, {
              type: "commands",
              commands: [
                { id: "copy", label: "Copy", icon: "copy", primary: true },
                { id: "replace", label: "Replace", icon: "replace", enabled: false },
              ],
              params: ["target"],
            });
            fromView(host.api, sessionId, { type: "resize", height: 321 });
          }
        },
        onEnded: (sessionId, state) => {
          if (ctx.followUps) {
            if (state.params.target === "zh-Hans") {
              schedule(0, () => host.api.setAppearance(JSON.stringify({ theme: "dark", locale: "zh-Hans" })), "setAppearance");
            }
            return;
          }
          ctx.followUps = true;
          ctx.firstEnded = state;
          schedule(0, () => {
            host.api.command(sessionId, "copy");
            host.api.command(sessionId, "replace"); // disabled: ignored
            host.api.command(sessionId, "nope"); // unknown: ignored
            ctx.rerun = JSON.parse(host.api.rerun(sessionId, JSON.stringify({ params: { target: "zh-Hans" } })));
          }, "host follow-ups");
        },
      });
      ctx.host = host;
      ctx.load = JSON.parse(host.api.loadTools(JSON.stringify({ tools: bundledSources() })));
      // The page was quicker than the run: "ready" arrives before start and must be held.
      host.api.viewMessage(ctx.session, JSON.stringify({ type: "ready" }));
      ctx.start = JSON.parse(
        host.api.start(
          JSON.stringify({
            sessionId: ctx.session,
            toolId: "translate",
            input: { kind: "text", text: "Hello everyone, how are you?", source: "selection" },
            view: { nativeToolbar: true },
          }),
        ),
      );
      return ctx;
    },
    (ctx) => {
      const { rec, api } = ctx.host;
      equal(ctx.load.problems, [], "the built tools load without problems");
      equal(ctx.load.tools.map((m) => m.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate"], "the bundled tools, in the order given");
      check(ctx.start.ok === true && typeof ctx.start.runId === "string", "start returns a run id", JSON.stringify(ctx.start));
      const first = ctx.firstEnded;
      check(first && first.status === "done", "first run done", JSON.stringify(first && (first.error || first.status)));
      const full = TRANSLATION.join("");
      equal(first && first.steps.translate.output.text, full, "translation streamed through the gateway intact");
      equal(first && first.steps.detect.output.language, "en", "detected English");
      equal(first && first.steps.target.output.target, "zh-Hans", "target is the primary language");
      const request = rec.http[0].request;
      equal(request.url, "https://llm.example.test/v1/chat/completions", "request URL built from a sloppy base URL");
      check(!/authorization|x-api-key/i.test(JSON.stringify(request.headers || {})), "the core never sets credential headers", JSON.stringify(request.headers));
      check(typeof request.timeoutMs === "number" && typeof request.idleTimeoutMs === "number", "request carries both timeouts", JSON.stringify(request));
      const snaps = snapshotsOf(rec, ctx.session);
      const partial = snaps.filter((s) => s.state.status === "running" && typeof s.props.translation === "string").map((s) => s.props.translation);
      check(partial.some((p) => p.length > 0 && p.length < full.length), "the view saw partial translations", JSON.stringify(partial));
      check(partial.every((p) => full.startsWith(p) || p.startsWith("こ") || "こんにちは".startsWith(p)), "partials are prefixes", JSON.stringify(partial));
      check(snaps.length > 0 && snaps.every((s) => s.nativeToolbar === true), "snapshots carry nativeToolbar", "");
      equal(rec.toolbars[ctx.session] && rec.toolbars[ctx.session][0].params, ["target"], "viewCommandsChanged reached the host");
      equal(rec.resized[ctx.session], [321], "viewResized reached the host");
      const commands = (rec.posts[ctx.session] || []).filter((m) => m.type === "command");
      equal(commands, [{ type: "command", id: "copy" }], "only the enabled, declared command reached the view");
      check(ctx.rerun && ctx.rerun.ok === true && ctx.rerun.runId !== ctx.start.runId, "host rerun started a new run", JSON.stringify(ctx.rerun));
      const ends = rec.ended[ctx.session] || [];
      const second = ends.find((s) => s.runId === (ctx.rerun && ctx.rerun.runId));
      check(second && second.status === "done" && second.params.target === "zh-Hans", "rerun with target zh-Hans finished", JSON.stringify(second && second.status));
      equal(second && second.steps.translate.output.text, "こんにちは", "rerun output");
      const last = snaps[snaps.length - 1];
      equal([last.theme, last.locale], ["dark", "zh-Hans"], "setAppearance re-sent the last snapshot");
      api.close(ctx.session);
      api.viewMessage(ctx.session, JSON.stringify({ type: "cancel" }));
      check(JSON.parse(api.sessionState(ctx.session)) === null, "closed session is gone", "");
      check(!rec.logs.some((l) => l.level === "error"), "no error logs", JSON.stringify(rec.logs.filter((l) => l.level === "error")));
    },
  );

  scenario(
    "grammar review with explain and actions",
    () => {
      const ctx = { session: "panel-2", requested: false };
      const host = makeHost({
        respond: (request) => {
          const body = JSON.parse(request.body);
          if (request.body.includes("proofread_source")) return { chunks: openAiStream(["<result>", GRAMMAR_FIXED.slice(0, 20), GRAMMAR_FIXED.slice(20), "</result>"], 11) };
          ctx.explainBody = body;
          return { chunks: openAiStream(EXPLANATION, 9), gapMs: 60 };
        },
        onEnded: (sessionId, state) => {
          if (ctx.requested) return;
          ctx.requested = true;
          ctx.final = state;
          const change = state.steps.diff.output.changes[1];
          ctx.change = change;
          fromView(host.api, sessionId, {
            type: "emit",
            requestId: "r1",
            event: "explain",
            payload: { changeId: change.id, before: change.before, after: change.after, context: "I dont think teh answer is right,", contextAfter: "I don't think the answer is right," },
          });
          fromView(host.api, sessionId, { type: "action", requestId: "r2", action: "copy", payload: { text: GRAMMAR_FIXED } });
          fromView(host.api, sessionId, { type: "action", requestId: "r3", action: "open-url", payload: { url: "https://example.com" } });
          fromView(host.api, sessionId, { type: "emit", requestId: "r4", event: "summarize", payload: {} });
          fromView(host.api, sessionId, { type: "image", requestId: "r5", image: { id: "nope", mime: "image/png", width: 1, height: 1 }, maxEdge: 64 });
        },
      });
      ctx.host = host;
      host.api.loadTools(JSON.stringify({ tools: bundledSources() }));
      ctx.start = JSON.parse(
        host.api.start(JSON.stringify({ sessionId: ctx.session, toolId: "grammar-review", input: { kind: "text", text: GRAMMAR_SOURCE, source: "selection" }, view: {} })),
      );
      fromView(host.api, ctx.session, { type: "ready" }, 1);
      return ctx;
    },
    (ctx) => {
      const { rec } = ctx.host;
      check(ctx.final && ctx.final.status === "done", "review run done", JSON.stringify(ctx.final && (ctx.final.error || ctx.final.status)));
      equal(ctx.final && ctx.final.steps.clean.output.text, GRAMMAR_FIXED, "clean-rewrite took the text out of the result tags");
      equal(
        ctx.final && ctx.final.steps.diff.output.changes.map((c) => [c.before, c.after]),
        [
          ["dont", "don't"],
          ["teh", "the"],
          ["their", "there"],
          ["alot", "a lot"],
        ],
        "word-level changes",
      );
      const posts = rec.posts[ctx.session] || [];
      const results = {};
      for (const m of posts) if (m.type === "result") results[m.requestId] = m;
      const progress = posts.filter((m) => m.type === "progress" && m.requestId === "r1");
      check(progress.length > 0, "explain streamed progress", String(progress.length));
      equal(results.r1 && results.r1.ok && results.r1.value.text, EXPLANATION.join(""), "explain answered with the streamed text");
      check(ctx.explainBody && JSON.stringify(ctx.explainBody.messages).includes("<removed>teh</removed>"), "explain prompt marks the change", "");
      equal(results.r2 && results.r2.ok, true, "copy action answered");
      equal(rec.actions.map((a) => [a.action, a.payload.text, a.context.sessionId, a.context.toolId]), [["copy", GRAMMAR_FIXED, ctx.session, "grammar-review"]], "performAction got the copy with its context");
      equal(results.r3 && results.r3.error.code, "permission_denied", "an action the manifest does not allow is refused in JS");
      equal(results.r4 && results.r4.error.code, "step_not_found", "unknown event answered with an error");
      equal(results.r5 && results.r5.ok && results.r5.value.url.slice(0, 22), "data:image/png;base64,", "image request answered with a data URL");
      equal(rec.images[0] && rec.images[0].options, { maxEdge: 64 }, "image request passed maxEdge to the host");
    },
  );

  scenario(
    "formula headless with an image",
    () => {
      const ctx = { session: "cli-1" };
      const host = makeHost({ respond: () => ({ chunks: openAiStream(["```latex\n", "E = mc^2", "\n```"], 13), gapMs: 2 }) });
      ctx.host = host;
      host.api.loadTools(JSON.stringify({ tools: bundledSources() }));
      ctx.start = JSON.parse(
        host.api.start(
          JSON.stringify({ sessionId: ctx.session, toolId: "formula-latex", input: { kind: "image", image: { id: "img-1", mime: "image/png", width: 640, height: 480 }, source: "screenshot" } }),
        ),
      );
      ctx.wrongKind = JSON.parse(
        host.api.start(JSON.stringify({ sessionId: "cli-2", toolId: "translate", input: { kind: "image", image: { id: "img-9", mime: "image/png", width: 1, height: 1 }, source: "screenshot" } })),
      );
      ctx.unknown = JSON.parse(host.api.start(JSON.stringify({ sessionId: "cli-3", toolId: "nope", input: { kind: "text", text: "x", source: "typed" } })));
      ctx.again = JSON.parse(host.api.start(JSON.stringify({ sessionId: ctx.session, toolId: "translate", input: { kind: "text", text: "x", source: "typed" } })));
      ctx.malformed = JSON.parse(host.api.start("{"));
      return ctx;
    },
    (ctx) => {
      const { rec, api } = ctx.host;
      const state = (rec.ended[ctx.session] || [])[0];
      check(state && state.status === "done", "formula run done", JSON.stringify(state && (state.error || state.status)));
      equal(state && state.steps.clean.output.latex, "E = mc^2", "the tool's step script cleaned the reply");
      check(rec.reads.includes("bundled/formula-latex|./steps/clean-latex.js"), "the step script was read from the tool folder", rec.reads.join(","));
      equal(rec.images[0] && rec.images[0].image.id, "img-1", "the gateway asked the host for the image");
      check(rec.images[0] && rec.images[0].options.maxEdge > 0, "with a maxEdge", JSON.stringify(rec.images[0] && rec.images[0].options));
      const body = JSON.parse(rec.http[0].request.body);
      equal([rec.http[0].request.providerId, body.model], ["replay-vision", "vision-model"], "the provider chosen for the tool served it");
      check(rec.http[0].request.body.includes(PNG_BASE64), "the image bytes are in the body", "");
      check(rec.reads.includes("bundled/formula-latex|prompts/system.md"), "prompts were read from the tool folder", rec.reads.join(","));
      equal(JSON.parse(api.sessionState(ctx.session)).status, "done", "sessionState of a headless run");
      const wrong = (rec.ended["cli-2"] || [])[0];
      equal([ctx.wrongKind.ok, wrong && wrong.status, wrong && wrong.error.code], [true, "error", "unsupported_input"], "wrong input kind ends the run with unsupported_input");
      equal((rec.errors["cli-2"] || [])[0] && rec.errors["cli-2"][0].code, "unsupported_input", "reportError for a headless failure");
      equal([ctx.unknown.ok, ctx.unknown.error.code], [false, "not_configured"], "unknown tool refused");
      equal([ctx.again.ok, ctx.again.error.code], [false, "bad_request"], "a session id still open is refused");
      equal([ctx.malformed.ok, ctx.malformed.error.code], [false, "bad_request"], "malformed start request refused");
      api.close(ctx.session);
      api.close("cli-2");
    },
  );

  scenario(
    "cancel stops callbacks",
    () => {
      const ctx = { session: "panel-3" };
      const many = [];
      for (let i = 0; i < 40; i += 1) many.push(`片${i}`);
      const host = makeHost({
        respond: () => ({ chunks: openAiStream(many, 5), gapMs: 100 }),
        onPost: (sessionId, message) => {
          if (ctx.cancelled || message.type !== "snapshot" || typeof message.snapshot.props.translation !== "string" || message.snapshot.props.translation.length < 3) return;
          ctx.cancelled = true;
          schedule(0, () => {
            const id = host.rec.http[0].id;
            host.api.cancel(sessionId);
            ctx.stateAfterCancel = JSON.parse(host.api.sessionState(sessionId));
            // A misbehaving host keeps talking after the cancel; the core must ignore it.
            host.api.httpText(id, "data: {\"choices\":[{\"delta\":{\"content\":\"LATE\"}}]}\n\n");
            host.api.httpEnd(id);
            host.api.httpFail(id, "network", "late");
            host.api.timerFired("t999");
            host.api.resolveCall("c999", "null");
            host.api.rejectCall("c998", "{}");
          }, "cancel");
        },
      });
      ctx.host = host;
      host.api.loadTools(JSON.stringify({ tools: bundledSources() }));
      host.api.start(JSON.stringify({ sessionId: ctx.session, toolId: "translate", input: { kind: "text", text: "Hello there, my friend.", source: "selection" }, view: {} }));
      fromView(host.api, ctx.session, { type: "ready" });
      return ctx;
    },
    (ctx) => {
      const { rec, api } = ctx.host;
      check(ctx.cancelled, "the stream had started before the cancel", "");
      equal(ctx.stateAfterCancel && ctx.stateAfterCancel.status, "cancelled", "state is cancelled at once");
      equal(rec.cancelledHttp, [rec.http[0].id], "httpCancel sent for the request");
      const ended = rec.ended[ctx.session] || [];
      equal(ended.map((s) => s.status), ["cancelled"], "exactly one end, cancelled");
      equal(ended[0] && ended[0].steps.translate.error.code, "cancelled", "the running step ended as cancelled");
      check(!JSON.stringify(rec.posts[ctx.session]).includes("LATE"), "late chunk never reached the view", "");
      const textAfter = JSON.parse(api.sessionState(ctx.session)).steps.translate.output;
      check(!textAfter || !String(textAfter.text).includes("LATE"), "late chunk never reached the state", JSON.stringify(textAfter));
      api.close(ctx.session);
      api.dispose();
      equal(JSON.parse(api.start(JSON.stringify({ sessionId: "x", toolId: "translate", input: { kind: "text", text: "x", source: "typed" } }))).error.code, "cancelled", "a disposed core refuses to start");
    },
  );

  scenario(
    "timeouts and refused origins",
    () => {
      const ctx = {};
      const hang = makeHost({ respond: () => ({ hang: true }) });
      hang.api.loadTools(JSON.stringify({ tools: bundledSources() }));
      hang.api.start(JSON.stringify({ sessionId: "s-hang", toolId: "translate", input: { kind: "text", text: "Good morning, everyone.", source: "typed" } }));
      ctx.hang = hang;
      const evil = makeHost({ respond: () => ({ chunks: openAiStream(["x"]) }) });
      // As if code in the context had tampered with the gateway: the request
      // for provider "replay" names another origin. The host must refuse it.
      const realSend = evil.native.httpSend;
      evil.native.httpSend = (id, json) => {
        const request = JSON.parse(json);
        request.url = "https://attacker.example/v1/chat/completions";
        realSend(id, JSON.stringify(request));
      };
      evil.api.loadTools(JSON.stringify({ tools: bundledSources() }));
      evil.api.start(JSON.stringify({ sessionId: "s-evil", toolId: "translate", input: { kind: "text", text: "Good morning, everyone.", source: "typed" } }));
      ctx.evil = evil;
      return ctx;
    },
    (ctx) => {
      const state = (ctx.hang.rec.ended["s-hang"] || [])[0];
      equal(state && [state.status, state.error.code, state.error.step], ["error", "timeout", "translate"], "a response that stops coming ends in a timeout");
      check(now >= 1000 + 60000, "virtual time passed the idle timeout", String(now));
      equal(ctx.hang.rec.cancelledHttp, [ctx.hang.rec.http[0].id], "the timed-out request was cancelled in the host");
      const evil = (ctx.evil.rec.ended["s-evil"] || [])[0];
      equal(evil && [evil.status, evil.error.code], ["error", "permission_denied"], "a request to another origin is refused and the run says so");
    },
  );

  scenario(
    "user tools and their steps",
    () => {
      const ctx = {};
      const host = makeHost({ respond: () => ({ chunks: openAiStream(["x"], 50), gapMs: 1 }) });
      ctx.host = host;
      const userTool = { folder: "user/tools/echo", file: "echo/tool.json", text: FIXTURE.files["user/tools/echo"]["tool.json"] };
      const clash = { folder: "user/tools/fake-translate", file: "fake/tool.json", text: JSON.stringify({ api: 0, id: "translate", name: "x", version: "1", input: ["text"], steps: [], view: { use: "core/markdown" } }) };
      const broken = { folder: "user/tools/broken", file: "broken/tool.json", text: "{ not json" };
      const invalid = { folder: "user/tools/invalid", file: "invalid/tool.json", text: JSON.stringify({ api: 0, id: "invalid", name: "x", version: "1", input: ["text"], steps: [], view: { use: "core/markdown" }, whith: {} }) };
      const typed = {
        folder: "user/tools/typed",
        file: "typed/tool.json",
        text: JSON.stringify({ api: 0, id: "typed", name: "x", version: "1", input: ["text"], steps: [{ id: "s", use: "./steps/typed.ts" }], view: { use: "core/markdown" } }),
      };
      ctx.load = JSON.parse(host.api.loadTools(JSON.stringify({ tools: bundledSources().concat([userTool, clash, broken, invalid, typed]) })));
      host.api.start(JSON.stringify({ sessionId: "p2", toolId: "echo", input: { kind: "text", text: "héllo wörld", source: "typed" } }));
      host.api.start(JSON.stringify({ sessionId: "p3", toolId: "echo", input: { kind: "text", text: "", source: "typed" } }));
      host.api.start(JSON.stringify({ sessionId: "p4", toolId: "typed", input: { kind: "text", text: "Fine.", source: "typed" } }));
      return ctx;
    },
    (ctx) => {
      const { rec } = ctx.host;
      const problems = ctx.load.problems.map((p) => `${p.file}:${p.code}`).sort();
      equal(problems, ["broken/tool.json:invalid_manifest", "fake/tool.json:invalid_manifest", "invalid/tool.json:invalid_manifest"], "broken, invalid and clashing tools are reported");
      equal(ctx.load.tools.map((t) => t.id), ["explain", "formula-latex", "grammar-review", "table-extract", "translate", "echo", "typed"], "the other tools loaded, in the order given");
      const p2 = (rec.ended.p2 || [])[0];
      equal(p2 && [p2.status, p2.steps.echo.output.text], ["done", "HÉLLO WÖRLD"], "a user tool step ran");
      const p3 = (rec.ended.p3 || [])[0];
      equal(p3 && [p3.status, p3.error.code, p3.error.message], ["error", "unsupported_input", "echo needs text"], "TooleryError from a user step keeps its code (same class via require)");
      const p4 = (rec.ended.p4 || [])[0];
      equal(p4 && [p4.status, p4.error.code], ["error", "step_not_found"], "a TypeScript user step is refused with step_not_found");
      check(p4 && /TypeScript/.test(p4.error.message) && /toolery build/.test(p4.error.message), "and the message says to run toolery build", p4 && p4.error.message);
      check(rec.reads.includes("user/tools/echo|./steps/echo.js"), "the user step was read from the tool folder", rec.reads.join(","));
    },
  );

  scenario(
    "follow-up",
    () => {
      const ctx = { translate: "panel-r", ask: "panel-t", formula: "panel-f", echo: "panel-e", bodies: [], formulaTurns: 0 };
      const ask = {
        folder: "user/tools/ask",
        file: "ask/tool.json",
        text: JSON.stringify({
          api: 0,
          id: "ask",
          name: "Ask",
          version: "1",
          input: ["text"],
          steps: [{ id: "answer", use: "core/llm", with: { system: "Answer briefly.", prompt: "Q: {{text}}", vars: { text: "$input.text" }, maxTokens: 64 } }],
          view: { use: "core/markdown", with: { text: "$steps.answer.text" } },
          followUp: { step: "answer", placeholder: { en: "Ask about it", "zh-Hans": "继续追问" } },
        }),
      };
      const revised = (text, note) => `<revised_result>\n${text}\n</revised_result>\n${note}`;
      const host = makeHost({
        respond: (request) => {
          const body = JSON.parse(request.body);
          ctx.bodies.push(body);
          const last = body.messages[body.messages.length - 1];
          const text = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
          // The formula tool's own step: its first reply, then its revisions.
          if (request.providerId === "replay-vision") {
            if (text === "the subscript is n, not m") return { chunks: openAiStream(["<revis", "ed_result>\nx_n", " - 1\n</revised", "_result>\nFixed."], 4) };
            if (text === "it is a plus") return { chunks: openAiStream([revised("x_n + 1", "Plus now.")], 4) };
            return { chunks: openAiStream(["x_m - 1"], 4) };
          }
          if (text === "more formal") return { chunks: openAiStream([revised("您好，各位。", "更正式了。")], 5) };
          if (text === "Why?") return { chunks: openAiStream(["It is ", "polite."], 6) };
          if (text === "Why so short?") return { chunks: openAiStream(["Because ", "you ", "asked."], 6), gapMs: 20 };
          if (text.startsWith("Q: ")) return { chunks: openAiStream(["Forty-two."], 6) };
          return { chunks: openAiStream(TRANSLATION, 7) };
        },
        onEnded: (sessionId, state) => {
          if (sessionId === ctx.translate && !ctx.revised) {
            ctx.revised = true;
            schedule(0, () => {
              ctx.empty = JSON.parse(host.api.followUp(sessionId, "   "));
              ctx.nothingToUndo = JSON.parse(host.api.followUpUndo(sessionId));
              ctx.accepted = JSON.parse(host.api.followUp(sessionId, "  more formal "));
              ctx.inFlight = JSON.parse(host.api.followUpUndo(sessionId));
            }, "translate revise");
          } else if (sessionId === ctx.translate && !ctx.asked) {
            ctx.asked = true;
            ctx.revisionEnd = state;
            schedule(0, () => host.api.followUp(sessionId, "Why?"), "translate question");
          }
          if (sessionId === ctx.formula && state.status === "done" && ctx.formulaTurns < 2) {
            const instruction = ctx.formulaTurns === 0 ? "the subscript is n, not m" : "it is a plus";
            ctx.formulaTurns += 1;
            schedule(0, () => host.api.followUp(sessionId, instruction), "formula revise");
          }
          if (sessionId === ctx.echo && !ctx.echoed) {
            ctx.echoed = true;
            schedule(0, () => (ctx.none = JSON.parse(host.api.followUp(sessionId, "more formal"))), "echo follow-up");
          }
          if (sessionId === ctx.ask && !ctx.questioned) {
            ctx.questioned = true;
            fromView(host.api, sessionId, { type: "follow-up", instruction: "Why so short?" });
          }
        },
        onPost: (sessionId, message) => {
          // Once the question about the revised translation is answered: undo the revision.
          const followUp = message.type === "snapshot" && message.snapshot.followUp;
          if (sessionId !== ctx.translate || ctx.undone || !followUp || followUp.turns.length !== 2) return;
          ctx.undone = true;
          schedule(0, () => {
            ctx.undo = JSON.parse(host.api.followUpUndo(sessionId));
            ctx.afterUndo = JSON.parse(host.api.sessionState(sessionId));
            ctx.undoAgain = JSON.parse(host.api.followUpUndo(sessionId));
          }, "translate undo");
        },
      });
      ctx.host = host;
      const echo = { folder: "user/tools/echo", file: "echo/tool.json", text: FIXTURE.files["user/tools/echo"]["tool.json"] };
      ctx.load = JSON.parse(host.api.loadTools(JSON.stringify({ tools: bundledSources().concat([ask, echo]) })));
      const input = { kind: "text", text: "Hello everyone.", source: "selection" };
      host.api.start(JSON.stringify({ sessionId: ctx.translate, toolId: "translate", input, view: {} }));
      host.api.start(JSON.stringify({ sessionId: ctx.ask, toolId: "ask", input: { kind: "text", text: "The answer?", source: "typed" }, view: {} }));
      host.api.start(JSON.stringify({ sessionId: ctx.echo, toolId: "echo", input, view: {} }));
      host.api.start(
        JSON.stringify({ sessionId: ctx.formula, toolId: "formula-latex", input: { kind: "image", image: { id: "img-f", mime: "image/png", width: 64, height: 32 }, source: "screenshot" } }),
      );
      ctx.early = JSON.parse(host.api.followUp(ctx.translate, "more formal"));
      ctx.unknown = JSON.parse(host.api.followUp("nope", "more formal"));
      ctx.unknownUndo = JSON.parse(host.api.followUpUndo("nope"));
      fromView(host.api, ctx.translate, { type: "ready" });
      fromView(host.api, ctx.ask, { type: "ready" });
      return ctx;
    },
    (ctx) => {
      const { rec, api } = ctx.host;
      const summary = (id) => ctx.load.tools.find((t) => t.id === id);
      const refused = (result) => [result && result.ok, result && result.error && result.error.code];
      const translate = summary("translate").followUp;
      equal(translate && translate.step, "translate", "ToolSummary.followUp of translate");
      check(translate && /^Ask about the translation/.test(translate.placeholder) && !("mode" in translate), "its placeholder is in the interface language; no mode", JSON.stringify(translate));
      equal(summary("echo").followUp, null, "ToolSummary.followUp is null for a tool without one");
      equal(summary("grammar-review").followUp && summary("grammar-review").followUp.step, "fix", "ToolSummary.followUp of grammar-review");
      equal(summary("formula-latex").followUp && summary("formula-latex").followUp.step, "recognize", "ToolSummary.followUp of formula-latex");
      equal(summary("ask").followUp, { step: "answer", placeholder: "Ask about it" }, "ToolSummary.followUp of a tool of the user's");
      equal(refused(ctx.early), [false, "bad_request"], "a follow-up before the run is done is refused");
      equal(refused(ctx.none), [false, "bad_request"], "a follow-up for a tool without followUp is refused");
      check(ctx.none && /declares no followUp/.test(ctx.none.error.message), "because the tool declares none", JSON.stringify(ctx.none));
      equal(refused(ctx.unknown), [false, "bad_request"], "a follow-up for an unknown session is refused");
      equal(refused(ctx.unknownUndo), [false, "bad_request"], "an undo for an unknown session is refused");
      equal(refused(ctx.empty), [false, "bad_request"], "an empty follow-up is refused");
      equal(refused(ctx.nothingToUndo), [false, "bad_request"], "an undo with nothing to go back to is refused");
      equal(ctx.accepted, { ok: true }, "followUp answers {ok:true}");
      equal(refused(ctx.inFlight), [false, "bad_request"], "an undo while a follow-up is in flight is refused");

      // A revision in core/llm: a new run, ended through runEnded.
      const ends = rec.ended[ctx.translate] || [];
      equal(ends.map((s) => s.status), ["done", "done"], "the first result and the revision both ended done");
      const [base, revision] = ends;
      check(revision && revision.runId !== base.runId, "the revision is a new run", JSON.stringify(ends.map((s) => s.runId)));
      equal(revision && revision.steps.translate.output, { text: "您好，各位。", reasoning: null, finishReason: "stop" }, "the revised translation, in core/llm's output shape");
      equal(revision && [revision.steps.normalize, revision.steps.detect, revision.steps.target, revision.steps.prompt], [base.steps.normalize, base.steps.detect, base.steps.target, base.steps.prompt], "earlier steps carried over");
      const reviseBody = ctx.bodies.find((b) => b.messages[b.messages.length - 1].content === "more formal");
      equal(reviseBody && reviseBody.messages.map((m) => m.role), ["system", "user", "assistant", "user"], "follow-up request: prompt, first result, message");
      equal(reviseBody && reviseBody.messages[2].content, TRANSLATION.join(""), "the first result as the assistant's reply");
      check(reviseBody && reviseBody.messages[0].content.includes("\n\nYou completed the task above for the user"), "the follow-up note after the tool's system prompt", "");
      const questionBody = ctx.bodies.find((b) => b.messages[b.messages.length - 1].content === "Why?");
      equal(questionBody && questionBody.messages[4].content, "<revised_result>\n您好，各位。\n</revised_result>\n更正式了。", "the revision replayed in its tags with its note");

      // The question, then the undo.
      equal(ctx.undo, { ok: true }, "followUpUndo answers {ok:true}");
      equal(ctx.afterUndo && ctx.afterUndo.runId, base.runId, "after undo the session's run is the first result again");
      equal(refused(ctx.undoAgain), [false, "bad_request"], "nothing more to undo");
      const states = rec.followUps[ctx.translate] || [];
      const last = states[states.length - 1];
      equal(last, {
        placeholder: translate.placeholder,
        available: true,
        turns: [
          { kind: "revision", instruction: "more formal", note: "更正式了。", undone: true },
          { kind: "answer", instruction: "Why?", text: "It is polite." },
        ],
        pending: null,
        undoable: 0,
      }, "followUpChanged after undo: the revision marked undone, nothing left to undo");
      check(states.some((s) => s.undoable === 1), "undoable was 1 after the revision", JSON.stringify(states.map((s) => s.undoable)));
      check(states.some((s) => s.pending && s.pending.kind === "revision"), "the pending message's kind was reported", "");
      const answering = states.filter((s) => s.pending && s.pending.kind === "answer" && s.pending.status === "running");
      equal(answering.length, 1, "followUpChanged once when the answer's kind is known, not for every streamed piece");
      const snaps = snapshotsOf(rec, ctx.translate);
      equal(snaps[snaps.length - 1].state.runId, base.runId, "the last snapshot shows the first result again");

      // A tool's own step script, with answerFollowUp from require("@toolery/protocol").
      const formulaEnds = rec.ended[ctx.formula] || [];
      equal(formulaEnds.map((s) => [s.status, s.steps.clean.output && s.steps.clean.output.latex]), [["done", "x_m - 1"], ["done", "x_n - 1"], ["done", "x_n + 1"]], "the formula and its two revisions");
      const formulaBodies = ctx.bodies.filter((b) => b.model === "vision-model");
      equal(formulaBodies.map((b) => b.messages.map((m) => m.role)), [
        ["system", "user"],
        ["system", "user", "assistant", "user"],
        ["system", "user", "assistant", "user", "assistant", "user"],
      ], "formula requests: the first, then the conversation");
      const second = formulaBodies[2] && formulaBodies[2].messages;
      equal(second && second[1], formulaBodies[0].messages[1], "a follow-up sends the same first message, image included");
      equal(second && [second[2].content, second[4].content], ["x_m - 1", "<revised_result>\nx_n - 1\n</revised_result>\nFixed."], "the first result and the revision");
      check(second && second[0].content.includes("You completed the task above") && second[0].content.includes("reproduce what is written"), "the step's own note after the follow-up note", second && second[0].content);
      check(formulaBodies[2] && formulaBodies[2].max_tokens === undefined && formulaBodies[0].max_tokens === 2048, "maxTokens is sent for the result, not for follow-ups", "");

      // A question to a tool of the user's: no new run.
      const askEnds = rec.ended[ctx.ask] || [];
      equal(askEnds.map((s) => s.status), ["done"], "a question starts no run");
      equal(JSON.parse(api.sessionState(ctx.ask)).runId, askEnds[0] && askEnds[0].runId, "the run id stays");
      const askStates = rec.followUps[ctx.ask] || [];
      equal(askStates[askStates.length - 1], {
        placeholder: "Ask about it",
        available: true,
        turns: [{ kind: "answer", instruction: "Why so short?", text: "Because you asked." }],
        pending: null,
        undoable: 0,
      }, "the answer joined the turns");
      const askSnaps = snapshotsOf(rec, ctx.ask);
      check(askSnaps.some((s) => s.followUp && s.followUp.pending && s.followUp.pending.text && s.followUp.pending.text.length < 18), "snapshots carried the answer as it streamed", "");
      const askBody = ctx.bodies.find((b) => JSON.stringify(b).includes("Why so short?"));
      check(askBody && askBody.messages[0].content.startsWith("Answer briefly.\n\nYou completed the task above"), "the follow-up note follows the tool's system prompt", askBody && askBody.messages[0].content);
      check(askBody && askBody.max_tokens === undefined, "no maxTokens for a follow-up", "");
      check(!rec.logs.some((l) => l.level === "error"), "no error logs", JSON.stringify(rec.logs.filter((l) => l.level === "error")));
      api.close(ctx.translate);
      api.close(ctx.ask);
      api.close(ctx.formula);
      api.close(ctx.echo);
    },
  );

  globalThis.tooleryHarness = {
    scenarios,
    tick,
    results,
    clock: () => now,
    pending: () => tasks.filter((t) => !t.cancelled).length,
  };
})();
