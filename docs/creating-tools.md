# Creating tools

This guide takes you from nothing to a tool you can install in Toolery and share. Each part adds one thing to the same tool, a summarizer; stop at the part that gives you what you need. Parts 1 to 3 need no programming: a tool there is a `tool.json` file and a few prompt files.

1. [A tool made of a prompt](#1-a-tool-made-of-a-prompt)
2. [Parameters](#2-parameters)
3. [Screenshots and images](#3-screenshots-and-images)
4. [A step of your own](#4-a-step-of-your-own)
5. [Events](#5-events)
6. [Rewrite tools with `core/diff-review`](#6-rewrite-tools-with-corediff-review)
7. [Building and sharing](#7-building-and-sharing)

Every field and core building block is listed in the [tool reference](tool-reference.md).

## Before you start

You need a checkout of this repository and Node.js 22.18 or later. In the repository folder, once:

```sh
npm install
npm run build:views
```

`build:views` builds the two core views; the development host needs them. To install your tool in the app you also need Toolery itself, built from source as described in the [README](../README.md#build-from-source). Working with a coding agent? Give it [the guide for coding agents](AGENTS.md) first.

Run every command in this guide from the repository folder. `npm run toolery -- <command>` runs the `toolery` command line tool, and paths you give it are relative to the repository folder. The guide keeps the tool in `my-tools/`, the folder where the development host looks for your tools. Git ignores `my-tools/`, so the tool folder can become a repository of its own when you share it.

## 1. A tool made of a prompt

Create a tool:

```sh
npm run toolery -- new summarize --dir my-tools
```

This makes the folder `my-tools/summarize/` and prints the next two steps:

```
tool.json            the manifest: what the tool is and how it runs
prompts/system.md    instructions for the AI
prompts/user.md      the message with the user's text
README.md
```

`tool.json` looks like this:

```json
{
  "api": 0,
  "id": "summarize",
  "name": "Summarize",
  "version": "0.1.0",
  "description": "Answers with the AI, using the prompts in prompts/.",
  "icon": {
    "symbol": "text.bubble",
    "color": "teal"
  },
  "input": [
    "text"
  ],
  "steps": [
    {
      "id": "answer",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/system.md",
        "promptFile": "prompts/user.md",
        "vars": {
          "text": "$input.text"
        }
      }
    }
  ],
  "view": {
    "use": "core/markdown",
    "with": {
      "text": "$steps.answer.text",
      "reasoning": "$steps.answer.reasoning"
    }
  },
  "actions": [
    "copy",
    "open-url",
    "close"
  ],
  "followUp": {
    "step": "answer"
  }
}
```

What each part means:

- `"api": 0` is the version of the tool format. It is 0 until the format is declared stable.
- `"id"` names the tool for the app: lower-case letters, digits and `-`. It must not be the id of another tool you have installed or of a bundled tool.
- `"name"` and `"description"` are what people see. Either can be one string or one string per language: `{ "en": "Summarize", "zh-Hans": "摘要" }`.
- `"version"` is yours to choose; raise it when you share a new version.
- `"icon"` is the tool's symbol in the app: the name of an [SF Symbol](https://developer.apple.com/sf-symbols/) and, for hosts that tint it, one of nine colors (`blue`, `green`, `purple`, `orange`, `red`, `pink`, `teal`, `yellow`, `gray`). Without it the tool gets a wrench and screwdriver.
- `"input": ["text"]` says the tool works on text: selected text, text typed into the panel, or text recognised in a screenshot.
- `"steps"` is the pipeline, run from top to bottom. This one has one step, `answer`, which `use`s the core step `core/llm`: it reads the two prompt files, puts the values from `vars` into the `{{…}}` placeholders, sends the result to the AI and streams the answer back. `"$input.text"` is a reference: it stands for the text the tool was given. You never name a model; the user chooses which AI provider each tool uses.
- `"view"` shows the result. `core/markdown` renders Markdown (with math and code) while it streams. Its `with` passes it the answer, `$steps.answer.text`, and the model's reasoning if it exposes any.
- `"actions"` lists what the view may ask the app to do; anything else is refused. `core/markdown` needs these three: `copy` (its Copy button), `open-url` (links in the answer, opened after the user agrees) and `close` (Esc). It never replaces the selection, so `replace-selection` would only be an unused permission. Add `speak` to let the user hear the result ([reference](tool-reference.md#actions)).
- `"followUp"` lets the user keep working on the answer by typing below it: ask about it, or ask for a change; see [Follow-up questions and changes](#follow-up-questions-and-changes). Remove it if the tool should not offer that.

The prompts are plain text. `prompts/user.md` holds the user's text between markers:

```
<text>
{{text}}
</text>
```

Write what the tool should do in `prompts/system.md`:

```
Summarize the text you are given in a few sentences.
Write in the language of the text. Keep names, numbers and technical terms as they are.
Reply with the summary only, in Markdown.
```

Keep the user's text in `vars`, as the template does, and never paste it into a prompt template: `core/llm` fills placeholders in one pass, so text that happens to contain `{{…}}` is left alone.

Check the folder:

```sh
npm run toolery -- check my-tools/summarize
```

It prints `my-tools/summarize: no problems`, or one line per problem, such as `tool.json: steps[0].whith: unknown key (allowed: id, use, with)` for a misspelt key.

### Try it in the development host

The development host runs tools in your browser, without the app:

```sh
npm run dev
```

Open <http://127.0.0.1:5317/>. The left column plays the app you work in: select some text in the text box, then press **Summarize** among the tool buttons below it. The middle column is the panel and shows the tool's view. The right column shows the pipeline state of each step, every AI request, and the log. The **Language** menu in the header switches the page and the views between Simplified Chinese and English.

Until an AI provider with a key is set up, a **fake AI** answers every request with the same sentence ("This is a fixed answer from the development host's fake AI."), streamed in small pieces. In a follow-up it takes a message that ends with a question mark or starts with a question word for a question and gives a fixed answer that repeats it; anything else for a change, and gives back the current result with the request noted. That is enough to see that the pipeline runs, that the prompts are filled in as you expect (look at **AI requests**), and how the view behaves. The host rebuilds a tool when its files change, before the next run; **Reload tools** refreshes the list after you add or remove a tool.

### Follow-up questions and changes

When the answer is complete, the panel shows an input field below it (in the development host, under the panel's frame). Whatever the user types there goes back to the step named in `followUp`, here `answer`, and `core/llm` sends it together with the original prompt, the answer and the conversation so far. The model decides per message:

- a question ("why?", "give an example") gets an answer; the result stays as it is, and `core/markdown` shows the conversation below it;
- a request for a change ("shorter", "more formal") gets a new version of the result: the step's new output replaces the old one and every later step runs again, so the view shows it as it showed the first. An **Undo** control next to the input field goes back, up to 5 versions.

Every bundled tool works this way; Formula to LaTeX does it in a step of its own ([A step that takes follow-ups](#a-step-that-takes-follow-ups)).

`"placeholder"` sets the hint in the input field, for example `"placeholder": { "en": "Ask about the summary, or ask for a change", "zh-Hans": "就摘要提问，或提出修改" }`. The conversation is kept while the panel is open; changing the text or a parameter starts over. The [tool reference](tool-reference.md#follow-up) describes it in full, including what a step of your own sees as `context.followUp`.

### Try it with a real AI provider

Open **Settings**. Under AI providers, enter a JSON list, for example:

```json
[
  { "id": "openai", "name": "OpenAI", "kind": "openai-compatible", "baseUrl": "https://api.openai.com/v1", "model": "<model name>" }
]
```

`kind` is `openai-compatible` (OpenAI and the many servers that speak its chat completions API, including local ones), `anthropic` or `gemini`. Save, then type the API key next to the provider's id under **Credentials** and press **Save key**. Alternatively start the host with the key in an environment variable named after the provider id: `TOOLERY_KEY_OPENAI=… npm run dev`. Keys go to the Node process only, are stored in `.local/credentials.json` and are never sent back to the page. With a key present the host uses the real provider; the **Fake AI** switch in the header turns the fake one back on.

### Install it in the app

In Toolery, open the main window (**Settings…** in the menu bar item's menu) and go to the Tools page. Click **+** in the window's toolbar (**Install Tool…**) and choose the folder `my-tools/summarize`. The app checks the folder and asks **Install “Summarize”?**, listing the version, the description, what the tool works on and what it may do (its actions); click **Install**, and it copies the folder into `~/Library/Application Support/Toolery/Tools/summarize/`. The tool appears in the list, in the panel and among the hotkeys at once. On the same page you can check that it is enabled, give it a hotkey, and choose which AI provider it uses (without a choice it uses the first one).

Installing copies the folder. After you change the tool, select it on the Tools page, click **Remove** next to **Show in Finder** (this deletes the installed copy, not your folder) and install it again. **Show in Finder** on the tool's page opens the installed copy.

## 2. Parameters

A parameter is a setting the user can change: a language, a style, a length. Declare it under `params` and use it with `$params.<name>`. Here the summary can be prose or bullet points:

```json
{
  "api": 0,
  "id": "summarize",
  "name": { "en": "Summarize", "zh-Hans": "摘要" },
  "version": "0.1.0",
  "description": "Summarizes the selected text.",
  "icon": { "symbol": "text.bubble", "color": "teal" },
  "input": ["text"],
  "params": {
    "form": {
      "type": "enum",
      "label": { "en": "Form", "zh-Hans": "形式" },
      "default": "sentences",
      "options": [
        { "value": "sentences", "label": { "en": "A few sentences", "zh-Hans": "几句话" } },
        { "value": "bullets", "label": { "en": "Bullet points", "zh-Hans": "要点列表" } }
      ]
    }
  },
  "steps": [
    {
      "id": "answer",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/system.md",
        "promptFile": "prompts/user.md",
        "vars": { "text": "$input.text", "form": "$params.form" }
      }
    }
  ],
  "view": {
    "use": "core/markdown",
    "with": { "text": "$steps.answer.text", "reasoning": "$steps.answer.reasoning", "params": ["form"] }
  },
  "actions": ["copy", "open-url", "close"]
}
```

and `prompts/system.md`:

```
Summarize the text you are given.

Form: {{form}}
- sentences: a few sentences of plain prose.
- bullets: at most five bullet points.

Write in the language of the text. Keep names, numbers and technical terms as they are.
Reply with the summary only, in Markdown.
```

Writing every choice into the prompt and passing the value, instead of choosing between prompts, keeps the tool free of code.

There are four types of parameter: `string` (optionally `multiline`), `boolean`, `number` (optionally with `min` and `max`) and `enum` (a fixed list of options). Every parameter needs a `default` of its type. The [reference](tool-reference.md#parameters) has the details.

Where the user sees parameters:

- On the app's Tools page, each parameter of the tool appears as a control that fits its type, with its `label`.
- In the panel's toolbar, a parameter appears only when the view offers it. The core views offer the parameters their `params` prop names, here `["form"]`, and none without it; your own view can offer any (see [Views](views.md#commands-and-the-toolbar)). Changing it there runs the tool again with the new value.
- In the development host, set values under **Settings** → Tool parameters, as JSON: `{ "summarize": { "form": "bullets" } }`.

## 3. Screenshots and images

A tool with `"input": ["text"]` already works on screenshots: the app recognises the text in the screenshot (OCR) and passes it as `$input.text`. The screenshot itself comes along as `$input.image`, so a text tool can also show it to the AI. Use the optional form `$input.image?`, which is `null` when the text was selected rather than recognised:

```json
"with": { "systemFile": "prompts/system.md", "promptFile": "prompts/user.md", "vars": { "text": "$input.text" }, "image": "$input.image?" }
```

A tool that needs the picture itself, not its text, accepts `"image"`:

```json
{
  "api": 0,
  "id": "describe-image",
  "name": "Describe image",
  "version": "0.1.0",
  "description": "Describes a screenshot in a few sentences.",
  "input": ["image"],
  "panel": "screenshot",
  "steps": [
    {
      "id": "answer",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/system.md",
        "prompt": "Describe this image.",
        "image": "$input.image",
        "vars": { "language": "$settings.languages.primary" }
      }
    }
  ],
  "view": {
    "use": "core/markdown",
    "with": { "text": "$steps.answer.text", "reasoning": "$steps.answer.reasoning" }
  },
  "actions": ["copy", "close"]
}
```

with `prompts/system.md`:

```
Describe the image you are given in a few sentences: what it shows and any text in it.
Write in the language with the tag "{{language}}". Reply in Markdown.
```

New here:

- `"image": "$input.image"` sends the screenshot with the message. The model of the chosen provider must accept images; if it does not, the provider's error is shown.
- `"prompt"` gives the user message inline instead of in a file.
- `$settings.languages.primary` is the user's first language, as a BCP 47 tag such as `en` or `zh-Hans`. `$settings` also has `languages.secondary`, `locale` (the interface language) and `theme`.
- `"panel": "screenshot"` decides what picking the tool in the panel does: it starts a region screenshot instead of using the selected text. Without it (`"hotkey"`, the default) the tool works on the selected or typed text.

A tool can accept both kinds, `"input": ["image", "text"]`, and then gets whichever the user gives it: the screenshot as an image, or text as text. `tools/formula-latex` is built that way: it turns a screenshot of a formula into LaTeX and renders LaTeX that is selected or typed.

In the development host, drop or paste an image into the **Screenshot** box, then press the tool's button. The host has no OCR: to try a text tool on a screenshot, paste an OCR result as JSON under **Simulated OCR** (**Insert an example** shows the shape).

## 4. A step of your own

When the pipeline needs logic that a manifest cannot express (a decision, a calculation, a clean-up of the answer), write a step. A step is a function that takes the values its `with` passes and returns a JSON object, which later steps and the view reference as `$steps.<id>.<field>`.

This step lets the summary grow with the text: one sentence or bullet point per 500 characters, from 1 to 5. `my-tools/summarize/steps/measure.ts`:

```ts
import { defineStep, TooleryError } from "@toolery/protocol";

/** How many sentences or bullet points the summary may have: one per 500 characters, 1 to 5. */
export function summaryLength(text: string): number {
  return Math.min(5, Math.max(1, Math.ceil(text.length / 500)));
}

export default defineStep({
  name: "summarize/measure",
  run(input) {
    if (typeof input.text !== "string") {
      throw new TooleryError({ code: "step_failed", message: "measure: text must be a string" });
    }
    return { count: summaryLength(input.text) };
  },
});
```

In `tool.json`, run it before the AI step and pass its output on:

```json
"steps": [
  {
    "id": "measure",
    "use": "./steps/measure.js",
    "with": { "text": "$input.text" }
  },
  {
    "id": "answer",
    "use": "core/llm",
    "with": {
      "systemFile": "prompts/system.md",
      "promptFile": "prompts/user.md",
      "vars": { "text": "$input.text", "form": "$params.form", "count": "$steps.measure.count" }
    }
  }
]
```

and use `{{count}}` in `prompts/system.md`:

```
- sentences: at most {{count}} sentences of plain prose.
- bullets: at most {{count}} bullet points.
```

The manifest names `./steps/measure.js`, the file the app loads, although you wrote `measure.ts`: `toolery build` compiles the one into the other, and `toolery check` accepts the `.ts` source in the meantime. The development host builds tools itself, so the step runs there as soon as you save. For the app, build the tool and install the built folder:

```sh
npm run toolery -- build my-tools/summarize
```

This writes `my-tools/summarize/dist/summarize/`; install that folder with **Install Tool…**. The source folder itself cannot be installed while its step is TypeScript: the app refuses it, naming `steps/measure.js` as missing.

### The same step in JavaScript

A step written as a JavaScript step script needs no build, so the tool folder stays installable as it is. Save this as `steps/measure.js` (and leave out `measure.ts`):

```js
const { defineStep, TooleryError } = require("@toolery/protocol");

module.exports = defineStep({
  name: "summarize/measure",
  run(input) {
    if (typeof input.text !== "string") {
      throw new TooleryError({ code: "step_failed", message: "measure: text must be a string" });
    }
    return { count: Math.min(5, Math.max(1, Math.ceil(input.text.length / 500))) };
  },
});
```

A step script is the body of a CommonJS module; `require("@toolery/protocol")` is the only `require` it may use.

### What a step can reach

A step gets its input (the resolved `with`) and a `context`:

- `context.host.ai.complete(request)`: an AI request to the provider the user chose for the tool, with streaming and cancellation;
- `context.readText(path)`: a text file from the tool's own folder;
- `context.input`, `context.params`, `context.settings`: the pipeline input, the parameter values, the user's languages and interface language;
- `context.progress(partial)`: show a partial result while the step runs;
- `context.cancel`, `context.host.log`, `context.host.now`;
- `context.followUp`, only when the step is the tool's `followUp.step` and runs for a follow-up: the user's message, the step's current and first output, and the conversation so far.

That is all. Steps have no network, no file access outside the tool folder, no timers and no API keys; they run in JavaScriptCore with the ECMAScript 2022 standard library. The [step API](tool-reference.md#the-step-api) describes each member. To fail with a particular error, throw `TooleryError` with one of the [error codes](tool-reference.md#errors); the view shows a localized message for the code.

### A step that takes follow-ups

A step of your own named in `followUp` handles each message itself and returns `{ kind: "answer", text }` or `{ kind: "revision", output, note? }`, where `output` has the shape of its ordinary output. An AI step does not have to build that: `answerFollowUp(context, request)` from `@toolery/protocol` takes the request of an ordinary run and does what `core/llm` does, the request, the model's choice between answer and revision, and the streaming.

```ts
import { answerFollowUp, defineStep } from "@toolery/protocol";

// in run(input, context), with `request` built as for the first run:
if (context.followUp) return { ...(await answerFollowUp(context, request)) };
```

`tools/formula-latex/steps/recognize.ts` does this, so the user can ask about the recognised formula or change it: "the subscript is n, not m", but also "align at the equals signs" or "use \frac". It passes a note of its own (`answerFollowUp(context, request, { note })`), because its system prompt says to reproduce what is written and change nothing.

### Testing a step

A step is a function, so test it directly. `my-tools/summarize/test/measure.test.ts`:

```ts
import { expect, it } from "vitest";
import type { StepContext } from "@toolery/protocol";
import measure, { summaryLength } from "../steps/measure.ts";

it("asks for one item per 500 characters, from 1 to 5", () => {
  expect(summaryLength("Short.")).toBe(1);
  expect(summaryLength("x".repeat(1200))).toBe(3);
  expect(summaryLength("x".repeat(9000))).toBe(5);
});

it("runs as a step", async () => {
  const context = {} as StepContext;
  expect(await measure.run({ text: "Short." }, context)).toEqual({ count: 1 });
  await expect(async () => measure.run({ text: 42 }, context)).rejects.toThrow("text must be a string");
});
```

Run it with the repository's test runner:

```sh
npx vitest run --root my-tools/summarize
```

The `test/` folder is never copied into the built tool. A step that uses `context` needs a fake one with the members it calls; `tools/translate/test/build-prompt.test.ts` builds one that reads the real prompt files.

Larger examples: `tools/translate/steps/build-prompt.ts` chooses one of four prompt pairs and the image to send, and `tools/formula-latex/steps/` has a step that calls the AI itself and one that cleans up its answer.

## 5. Events

The main pipeline runs once per invocation. Events let the view run more steps afterwards, for example to explain one change or to answer a follow-up question. The view emits a named event with a payload; the steps listed under `on.<event>` run with `$event.<field>` available and with access to the outputs of the main steps; the last step's output goes back to the view, and its partial output streams there while it runs.

Here the summarizer gets a question field. In `tool.json`:

```json
"view": {
  "use": "./view/index.html",
  "with": { "summary": "$steps.answer.text" }
},
"on": {
  "ask": [
    {
      "id": "reply",
      "use": "core/llm",
      "with": {
        "system": "Answer the question about the text briefly, in the language of the question.",
        "promptFile": "prompts/ask.md",
        "vars": { "text": "$input.text", "question": "$event.question" }
      }
    }
  ]
},
"actions": ["copy", "open-url", "close"]
```

with `prompts/ask.md`:

```
<text>
{{text}}
</text>

Question: {{question}}
```

The core views emit only the events they are made for (`core/diff-review` emits `explain`), so a new event needs a view of the tool's own. `view/index.html` is the page; copy it from `tools/translate/view/index.html` and change the title. `view/style.css`:

```css
@import "@toolery/view-kit/styles/base.css";

.question {
  width: 100%;
}
```

`view/main.ts`:

```ts
import { connect } from "@toolery/view-bridge";
import { applyTheme, el, hostMarkdown, stringProp } from "@toolery/view-kit";

const view = connect();
const root = document.getElementById("app")!;

const summary = el("div");
const question = el("input", { class: "question", attrs: { type: "text", placeholder: "Ask about the text, then press Enter" } });
const reply = el("div");
root.append(
  el("div", { class: "tb-view" }, [
    el("section", { class: "tb-card-open" }, [summary]),
    el("section", { class: "tb-card" }, [question, reply]),
  ]),
);
const summaryText = hostMarkdown(summary, view);
const replyText = hostMarkdown(reply, view);

view.subscribe((snapshot) => {
  applyTheme(snapshot);
  summaryText.update(stringProp(snapshot, "summary") ?? "", { streaming: snapshot.state.status === "running" });
});

question.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || event.isComposing || question.value.trim() === "") return;
  view
    .emit("ask", { question: question.value }, {
      onProgress: (partial) => replyText.update(String(partial.text ?? ""), { streaming: true }),
    })
    .then((result) => replyText.update(String((result as { text?: unknown }).text ?? ""), { streaming: false }))
    .catch((error: Error) => replyText.update(error.message, { streaming: false }));
});

view.autoResize(root);
```

`view.emit` sends the event and resolves with the handler's result, here the output of `core/llm` (`{ text, reasoning, finishReason }`). The view is TypeScript and imports two libraries, so the tool now needs a build; the development host does it for you, and `npm run toolery -- build my-tools/summarize` makes the folder to install. This view is deliberately minimal: it has no copy command, no error panel and no toolbar. [Views](views.md) explains views in full, and `tools/translate/view/` is a complete one.

## 6. Rewrite tools with `core/diff-review`

For a tool that rewrites the user's text (correcting, simplifying, changing the tone), `core/diff-review` shows the rewrite as inline changes. The user accepts or rejects each one, asks why a change was made, and writes the result back over the selection. Three core steps feed it:

```json
{
  "api": 0,
  "id": "plain-words",
  "name": "Plain words",
  "version": "0.1.0",
  "description": "Rewrites the selected text in plain words; you review each change.",
  "input": ["text"],
  "steps": [
    {
      "id": "rewrite",
      "use": "core/llm",
      "with": {
        "systemFile": "prompts/rewrite.system.md",
        "promptFile": "prompts/rewrite.user.md",
        "vars": { "text": "$input.text" }
      }
    },
    {
      "id": "clean",
      "use": "core/clean-rewrite",
      "with": {
        "original": "$input.text",
        "text": "$steps.rewrite.text",
        "finishReason": "$steps.rewrite.finishReason"
      }
    },
    {
      "id": "diff",
      "use": "core/diff",
      "with": { "before": "$input.text", "after": "$steps.clean.text" }
    }
  ],
  "view": {
    "use": "core/diff-review",
    "with": { "original": "$input.text", "revised": "$steps.rewrite.text", "diff": "$steps.diff" }
  },
  "on": {
    "explain": [
      {
        "id": "explain",
        "use": "core/llm",
        "with": {
          "system": "In one or two sentences, say why the edit makes the text plainer. Write in the language with the tag \"{{locale}}\".",
          "prompt": "Before: {{before}}\nAfter: {{after}}\nSentence: {{context}}",
          "vars": {
            "before": "$event.before",
            "after": "$event.after",
            "context": "$event.context",
            "locale": "$event.locale"
          },
          "maxTokens": 300
        }
      }
    ]
  },
  "actions": ["copy", "replace-selection", "close"]
}
```

`prompts/rewrite.system.md`:

```
Rewrite the text inside <source> in plain words: short sentences, common words, active voice.
Keep the meaning, the language, names, numbers, line breaks and Markdown.
If the text is already plain, return it unchanged.
Reply with only the rewritten text, between <result> and </result>.
```

`prompts/rewrite.user.md`:

```
<source>{{text}}</source>
```

How the pieces fit:

1. `rewrite` asks for the text between `<result>` tags. The tags give the model a clear place for the answer and absorb any preamble it adds.
2. `clean` (`core/clean-rewrite`) takes what is between the tags and removes preambles, notes, code fences and quotes the original did not have. It fails when the answer was cut off by the token limit (`finishReason: "length"`), because a truncated rewrite would show up as deleted text.
3. `diff` (`core/diff`) compares the original with the cleaned rewrite, word by word (character by character in Chinese and Japanese).
4. The view shows `revised` while the answer streams and the changes once `diff` is there. Its Replace command writes the result back with `replace-selection`, offered only when the input was selected text.
5. When the user asks for an explanation, the view emits `explain` with `before`, `after`, `context` (the sentence the change is in), `contextAfter` (the next sentence), `changeId` and `locale` (the interface language). The handler's answer streams into the row of the change; a first line `[required]`, `[recommended]` or `[optional]` becomes a word at its start.

To let the user choose how much to change from the toolbar, declare a parameter, pass it to the prompt, and name it in the view's `params` prop: `"params": ["strength"]` makes `core/diff-review` offer it as a control. The fake AI of the development host answers every request with the same sentence, so there the whole text shows as one change.

`tools/grammar-review` is the full version of this pattern, with prompts tuned against over-editing.

## 7. Building and sharing

The **installable folder** is what the app loads: `tool.json`, the prompt and data files, every step as a `.js` step script, and the view as a bundled page.

- A tool that uses only core steps and core views, or `.js` step scripts and a hand-written view page, needs no build: its source folder is installable.
- A tool with TypeScript steps or a view built from `view/main.ts` needs `npm run toolery -- build <tool-folder>`. The result is in `<tool-folder>/dist/<id>/`, or in `<dir>/<id>/` with `--out <dir>`. The build leaves out sources, tests, `package.json` and configuration files, and fails if the view refers to any network address. Install the built folder: the app refuses a folder that lacks a file the manifest names, such as a source folder whose `steps/*.js` do not exist yet.

To share a tool:

1. Put its source folder in a repository of its own, with a README that says what the tool does, what input it takes, which actions it asks for and why. `tools/*/README.md` are examples.
2. If it needs a build, also publish the built folder, for example as a zip attached to a release, so people can install it without Node.
3. Before each release: `npm run toolery -- check` and `npm run toolery -- build` without problems, try it in the development host and in the app, list only the actions the view uses, and raise `version`.

To install a shared tool, a user downloads the installable folder (unzipping it if needed) and chooses it with **Install Tool…** (the **+** in the toolbar) on the Tools page. Installing a tool means trusting its author; [SECURITY.md](../SECURITY.md) says what a tool can and cannot do.

Two tools cannot share an id. A tool with the id of a bundled tool, or of a tool already installed, is not loaded. To change a bundled tool, copy its folder from `tools/`, give it a new `id`, and install the copy.

When your tool is ready, add it to the [community tools list](community-tools.md) with a pull request.
