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
      equal(ctx.load.tools.map((m) => m.id), ["formula-latex", "grammar-review", "translate"], "three tools, in the order given");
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
      equal(ctx.load.tools.map((t) => t.id), ["formula-latex", "grammar-review", "translate", "echo", "typed"], "the other tools loaded, in the order given");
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
      const ctx = { revise: "panel-r", thread: "panel-t", formula: "panel-f", echo: "panel-e", bodies: [], formulaTurns: 0 };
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
          followUp: { step: "answer", mode: "thread", placeholder: { en: "Ask about it", "zh-Hans": "继续追问" } },
        }),
      };
      const host = makeHost({
        respond: (request) => {
          const body = JSON.parse(request.body);
          ctx.bodies.push(body);
          const last = body.messages[body.messages.length - 1];
          const text = typeof last.content === "string" ? last.content : JSON.stringify(last.content);
          // The formula tool's own step: its first reply, then its revisions.
          if (request.providerId === "replay-vision") {
            if (text.endsWith("Request: the subscript is n, not m")) return { chunks: openAiStream(["x_n", " - 1"], 4) };
            if (text.endsWith("Request: it is a plus")) return { chunks: openAiStream(["x_n + 1"], 4) };
            return { chunks: openAiStream(["x_m - 1"], 4) };
          }
          if (text.endsWith("Request: more formal")) return { chunks: openAiStream(["您好", "，", "各位。"], 5) };
          if (text === "Why so short?") return { chunks: openAiStream(["Because ", "you ", "asked."], 6), gapMs: 20 };
          if (text.startsWith("Q: ")) return { chunks: openAiStream(["Forty-two."], 6) };
          return { chunks: openAiStream(TRANSLATION, 7) };
        },
        onEnded: (sessionId, state) => {
          if (sessionId === ctx.revise && !ctx.revised) {
            ctx.revised = true;
            schedule(0, () => {
              ctx.empty = JSON.parse(host.api.followUp(sessionId, "   "));
              ctx.accepted = JSON.parse(host.api.followUp(sessionId, "  more formal "));
            }, "revise");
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
          if (sessionId === ctx.thread && !ctx.asked) {
            ctx.asked = true;
            fromView(host.api, sessionId, { type: "follow-up", instruction: "Why so short?" });
          }
        },
      });
      ctx.host = host;
      const echo = { folder: "user/tools/echo", file: "echo/tool.json", text: FIXTURE.files["user/tools/echo"]["tool.json"] };
      ctx.load = JSON.parse(host.api.loadTools(JSON.stringify({ tools: bundledSources().concat([ask, echo]) })));
      const input = { kind: "text", text: "Hello everyone.", source: "selection" };
      host.api.start(JSON.stringify({ sessionId: ctx.revise, toolId: "translate", input, view: {} }));
      host.api.start(JSON.stringify({ sessionId: ctx.thread, toolId: "ask", input: { kind: "text", text: "The answer?", source: "typed" }, view: {} }));
      host.api.start(JSON.stringify({ sessionId: ctx.echo, toolId: "echo", input, view: {} }));
      host.api.start(
        JSON.stringify({ sessionId: ctx.formula, toolId: "formula-latex", input: { kind: "image", image: { id: "img-f", mime: "image/png", width: 64, height: 32 }, source: "screenshot" } }),
      );
      ctx.early = JSON.parse(host.api.followUp(ctx.revise, "more formal"));
      ctx.unknown = JSON.parse(host.api.followUp("nope", "more formal"));
      fromView(host.api, ctx.revise, { type: "ready" });
      fromView(host.api, ctx.thread, { type: "ready" });
      return ctx;
    },
    (ctx) => {
      const { rec, api } = ctx.host;
      const summary = (id) => ctx.load.tools.find((t) => t.id === id);
      const translate = summary("translate").followUp;
      equal(translate && [translate.step, translate.mode], ["translate", "revise"], "ToolSummary.followUp of translate");
      check(translate && /^Ask for a change/.test(translate.placeholder), "its placeholder is in the interface language", JSON.stringify(translate));
      equal(summary("echo").followUp, null, "ToolSummary.followUp is null for a tool without one");
      const grammar = summary("grammar-review").followUp;
      equal(grammar && [grammar.step, grammar.mode], ["fix", "thread"], "ToolSummary.followUp of grammar-review");
      const formula = summary("formula-latex").followUp;
      equal(formula && [formula.step, formula.mode], ["recognize", "revise"], "ToolSummary.followUp of formula-latex");
      equal(summary("ask").followUp, { step: "answer", mode: "thread", placeholder: "Ask about it" }, "ToolSummary.followUp of a thread tool");
      equal([ctx.early.ok, ctx.early.error && ctx.early.error.code], [false, "bad_request"], "a follow-up before the run is done is refused");
      equal([ctx.none && ctx.none.ok, ctx.none && ctx.none.error && ctx.none.error.code], [false, "bad_request"], "a follow-up for a tool without followUp is refused");
      check(ctx.none && /declares no followUp/.test(ctx.none.error.message), "because the tool declares none", JSON.stringify(ctx.none));
      equal([ctx.unknown.ok, ctx.unknown.error && ctx.unknown.error.code], [false, "bad_request"], "a follow-up for an unknown session is refused");
      equal([ctx.empty.ok, ctx.empty.error && ctx.empty.error.code], [false, "bad_request"], "an empty follow-up is refused");
      equal(ctx.accepted, { ok: true }, "followUp answers {ok:true}");

      // revise
      const ends = rec.ended[ctx.revise] || [];
      equal(ends.map((s) => s.status), ["done", "done"], "the base and the revise turn both ended done");
      const [base, turn] = ends;
      check(turn && turn.runId !== base.runId, "the turn is a new run", JSON.stringify(ends.map((s) => s.runId)));
      equal(turn && turn.steps.translate.output.text, "您好，各位。", "the turn's translation");
      equal(turn && [turn.steps.normalize, turn.steps.detect, turn.steps.target, turn.steps.prompt], [base.steps.normalize, base.steps.detect, base.steps.target, base.steps.prompt], "earlier steps carried over");
      const reviseBody = ctx.bodies.find((b) => JSON.stringify(b).includes("Request: more formal"));
      equal(reviseBody && reviseBody.messages.map((m) => m.role), ["system", "user", "assistant", "user"], "revise request: prompt, previous reply, request");
      equal(reviseBody && reviseBody.messages[2].content, TRANSLATION.join(""), "the previous reply is the current version");
      check(reviseBody && reviseBody.messages[3].content.startsWith("Revise your previous reply as requested below."), "the request opens with the revise frame", reviseBody && reviseBody.messages[3].content);
      const states = rec.followUps[ctx.revise] || [];
      equal(states.map((s) => [s.available, s.turns.length, s.pending && s.pending.status]), [[false, 0, null], [true, 0, null], [true, 0, "running"], [true, 1, null]], "followUpChanged at start, done, turn start and turn end");
      equal(states[states.length - 1].turns, [{ instruction: "more formal", output: turn.steps.translate.output }], "the completed turn");
      const snaps = snapshotsOf(rec, ctx.revise);
      equal(snaps[snaps.length - 1].followUp.turns.length, 1, "the last snapshot carries the turn");
      equal(snaps[snaps.length - 1].state.runId, turn.runId, "and shows the turn's run");

      // revise in a tool's own step script, with reviseRequest from require("@toolery/protocol")
      const formulaEnds = rec.ended[ctx.formula] || [];
      equal(formulaEnds.map((s) => [s.status, s.steps.clean.output && s.steps.clean.output.latex]), [["done", "x_m - 1"], ["done", "x_n - 1"], ["done", "x_n + 1"]], "the formula and its two revisions");
      const formulaBodies = ctx.bodies.filter((b) => b.model === "vision-model");
      equal(formulaBodies.map((b) => b.messages.map((m) => m.role)), [["system", "user"], ["system", "user", "assistant", "user"], ["system", "user", "assistant", "user"]], "formula requests: the first, then prompt, version, request");
      const second = formulaBodies[2] && formulaBodies[2].messages;
      equal(second && second[1], formulaBodies[0].messages[1], "a revision sends the same first message, image included");
      equal(second && second[2].content, "x_n - 1", "the version being revised");
      const lastRequest = second ? second[3].content : "";
      check(lastRequest.startsWith("Revise your previous reply as requested below."), "the step sent the protocol's revise frame", lastRequest);
      check(lastRequest.includes("\n\nThe request may change the formula itself"), "and its own note that the requested change wins", lastRequest);
      check(
        lastRequest.endsWith("Earlier requests, oldest first. They still apply, but where requests conflict the later one wins, and the new request below wins over all of them:\n1. the subscript is n, not m\n\nRequest: it is a plus"),
        "with the earlier request, and which one wins",
        lastRequest,
      );

      // thread
      const threadEnds = rec.ended[ctx.thread] || [];
      equal(threadEnds.map((s) => s.status), ["done"], "a thread question starts no run");
      equal(JSON.parse(api.sessionState(ctx.thread)).runId, threadEnds[0] && threadEnds[0].runId, "the run id stays");
      const threadStates = rec.followUps[ctx.thread] || [];
      equal(threadStates[threadStates.length - 1], {
        mode: "thread",
        placeholder: "Ask about it",
        available: true,
        turns: [{ instruction: "Why so short?", output: { text: "Because you asked.", reasoning: null, finishReason: "stop" } }],
        pending: null,
      }, "the answer joined the turns");
      check(threadStates.every((s) => !s.pending || s.pending.output === undefined || s.pending.status === "error"), "followUpChanged carries no streamed parts", "");
      const threadSnaps = snapshotsOf(rec, ctx.thread);
      check(threadSnaps.some((s) => s.followUp && s.followUp.pending && s.followUp.pending.output && s.followUp.pending.output.text.length > 0 && s.followUp.pending.output.text.length < 18), "snapshots carried the answer as it streamed", JSON.stringify(threadSnaps.map((s) => s.followUp && s.followUp.pending)));
      const threadBody = ctx.bodies.find((b) => JSON.stringify(b).includes("Why so short?"));
      const first = ctx.bodies.find((b) => JSON.stringify(b).includes("Q: The answer?") && !JSON.stringify(b).includes("Why so short?"));
      equal(threadBody && threadBody.messages.map((m) => m.role), ["system", "user", "assistant", "user"], "thread request: prompt, result, question");
      check(threadBody && threadBody.messages[0].content.startsWith("Answer briefly.\n\nYou completed the task above"), "the thread note follows the tool's system prompt", threadBody && threadBody.messages[0].content);
      check(first && first.max_tokens === 64 && threadBody && threadBody.max_tokens === undefined, "maxTokens is sent for the result, not for answers", JSON.stringify([first && first.max_tokens, threadBody && threadBody.max_tokens]));
      check(!rec.logs.some((l) => l.level === "error"), "no error logs", JSON.stringify(rec.logs.filter((l) => l.level === "error")));
      api.close(ctx.revise);
      api.close(ctx.thread);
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
