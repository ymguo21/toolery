import { describe, expect, it } from "vitest";
import { SseParser, type SseEvent } from "../src/index.ts";
import { every, perChar, randomCuts } from "./helpers.ts";

function parseAll(chunks: string[]): SseEvent[] {
  const parser = new SseParser();
  const out: SseEvent[] = [];
  for (const chunk of chunks) out.push(...parser.feed(chunk));
  out.push(...parser.end());
  return out;
}

const SAMPLE = [
  ": keep-alive comment",
  "event: message_start",
  'data: {"a":1}',
  "",
  "data: line one",
  "data: line two",
  "",
  ":another comment",
  "data:no-space",
  "id: 42",
  "",
  "data: [DONE]",
  "",
  "",
].join("\n");

const EXPECTED: SseEvent[] = [
  { event: "message_start", data: '{"a":1}' },
  { event: "message", data: "line one\nline two" },
  { event: "message", data: "no-space", id: "42" },
  { event: "message", data: "[DONE]", id: "42" },
];

describe("SseParser", () => {
  it("parses a complete body", () => {
    expect(parseAll([SAMPLE])).toEqual(EXPECTED);
  });

  it("gives the same events for every way of cutting the body", () => {
    expect(parseAll(perChar(SAMPLE))).toEqual(EXPECTED);
    for (const size of [2, 3, 5, 7, 11]) expect(parseAll(every(SAMPLE, size))).toEqual(EXPECTED);
    for (let seed = 1; seed <= 25; seed++) expect(parseAll(randomCuts(SAMPLE, seed))).toEqual(EXPECTED);
  });

  it("accepts CRLF and lone CR line endings, including a CRLF split across chunks", () => {
    const crlf = SAMPLE.replace(/\n/g, "\r\n");
    const cr = SAMPLE.replace(/\n/g, "\r");
    expect(parseAll([crlf])).toEqual(EXPECTED);
    expect(parseAll(perChar(crlf))).toEqual(EXPECTED);
    expect(parseAll([cr])).toEqual(EXPECTED);
    expect(parseAll(perChar(cr))).toEqual(EXPECTED);
    // "\r" at the end of one chunk, "\n" at the start of the next: one line ending, not two.
    expect(parseAll(["data: a\r", "\ndata: b\r", "\n\r", "\n"])).toEqual([{ event: "message", data: "a\nb" }]);
  });

  it("mixes line endings within one stream", () => {
    expect(parseAll(["data: a\r\n\r\ndata: b\n\ndata: c\r\r"])).toEqual([
      { event: "message", data: "a" },
      { event: "message", data: "b" },
      { event: "message", data: "c" },
    ]);
  });

  it("removes only one space after the colon and keeps the rest", () => {
    expect(parseAll(["data:   spaced\n\n"])).toEqual([{ event: "message", data: "  spaced" }]);
  });

  it("dispatches an empty data line as an empty event, and ignores events without data", () => {
    expect(parseAll(["data:\n\nevent: ping\n\n"])).toEqual([{ event: "message", data: "" }]);
  });

  it("ignores unknown fields and retry", () => {
    expect(parseAll(["retry: 1000\nfoo: bar\ndata: x\n\n"])).toEqual([{ event: "message", data: "x" }]);
  });

  it("drops a leading byte-order mark, even when it arrives alone", () => {
    expect(parseAll(["﻿data: x\n\n"])).toEqual([{ event: "message", data: "x" }]);
    expect(parseAll(["﻿", "data: x\n\n"])).toEqual([{ event: "message", data: "x" }]);
  });

  it("returns an event that ends with a line ending but no blank line when the stream ends", () => {
    expect(parseAll(["data: last\n"])).toEqual([{ event: "message", data: "last" }]);
  });

  it("marks an event cut in the middle of its last line as truncated", () => {
    expect(parseAll(['data: {"choices":[{"del'])).toEqual([{ event: "message", data: '{"choices":[{"del', truncated: true }]);
  });

  it("returns nothing for an empty stream or one with only comments", () => {
    expect(parseAll([])).toEqual([]);
    expect(parseAll([": hi\n\n: there\n"])).toEqual([]);
  });

  it("handles a very long data line delivered in many pieces", () => {
    const long = "x".repeat(100_000);
    const body = `data: ${long}\n\n`;
    expect(parseAll(every(body, 997))).toEqual([{ event: "message", data: long }]);
  });

  it("returns events as soon as they are complete", () => {
    const parser = new SseParser();
    expect(parser.feed("data: a\n")).toEqual([]);
    expect(parser.feed("\n")).toEqual([{ event: "message", data: "a" }]);
    expect(parser.feed("data: b")).toEqual([]);
    expect(parser.feed("\n\ndata: c\n\n")).toEqual([
      { event: "message", data: "b" },
      { event: "message", data: "c" },
    ]);
  });
});
