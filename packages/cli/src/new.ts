/**
 * `toolery new`: the smallest useful tool. It sends the text to the AI with
 * two prompt files and shows the answer as Markdown; it needs no build.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ID_PATTERN } from "@toolery/runtime";

function title(id: string): string {
  const words = id.split("-").filter((word) => word !== "");
  const text = words.join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The files of a new tool, keyed by their path in its folder. */
export function scaffold(id: string): { [path: string]: string } {
  const manifest = {
    api: 0,
    id,
    name: title(id),
    version: "0.1.0",
    description: "Answers with the AI, using the prompts in prompts/.",
    icon: { symbol: "text.bubble", color: "teal" },
    input: ["text"],
    steps: [
      {
        id: "answer",
        use: "core/llm",
        with: { systemFile: "prompts/system.md", promptFile: "prompts/user.md", vars: { text: "$input.text" } },
      },
    ],
    view: { use: "core/markdown", with: { text: "$steps.answer.text", reasoning: "$steps.answer.reasoning" } },
    actions: ["copy", "open-url", "close"],
    followUp: { step: "answer" },
  };
  return {
    "tool.json": `${JSON.stringify(manifest, null, 2)}\n`,
    "prompts/system.md": "You are a helpful assistant. Answer in the language of the text, in Markdown.\n",
    "prompts/user.md": "<text>\n{{text}}\n</text>\n",
    "README.md": [
      `# ${title(id)}`,
      "",
      "A Toolery tool. The selected text goes to `core/llm` with `prompts/system.md` and",
      "`prompts/user.md` (`{{text}}` is the text), and `core/markdown` shows the answer.",
      "What the user types below the answer, a question or a change to make, goes to the same step (`followUp` in `tool.json`).",
      "",
      "Edit the prompts and `tool.json`, then check the folder with `toolery check`",
      "(in the Toolery repository: `npm run toolery -- check <this folder>`).",
      "",
    ].join("\n"),
  };
}

/** Writes a new tool to `<parent>/<id>/` and returns that folder. Throws when the id is invalid or the folder exists. */
export function newTool(id: string, parent: string): string {
  if (!ID_PATTERN.test(id)) throw new Error(`"${id}" is not a valid tool id: use lower-case letters, digits and "-", starting with a letter or digit`);
  const dir = resolve(parent, id);
  if (existsSync(dir)) throw new Error(`${dir} already exists`);
  for (const [path, text] of Object.entries(scaffold(id))) {
    const file = join(dir, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
  return dir;
}
