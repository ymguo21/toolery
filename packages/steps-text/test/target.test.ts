import { describe, expect, it } from "vitest";
import { canonicalTag, parseTag, pickTargetLanguage, primaryLanguage, sameLanguage } from "../src/index.ts";

const zhUser = { primary: "zh-Hans", secondary: "en" };
const enUser = { primary: "en-US", secondary: "ja" };

describe("tags", () => {
  it.each([
    ["zh_cn", "zh-Hans"],
    ["zh-TW", "zh-Hant"],
    ["zh-HK", "zh-Hant"],
    ["ZH-hant", "zh-Hant"],
    ["zh", "zh-Hans"],
    ["zh-Hant-CN", "zh-Hant"],
    ["en-us", "en-US"],
    ["EN", "en"],
    ["sr-latn-rs", "sr-Latn-RS"],
    ["", ""],
  ])("canonicalTag(%j) = %j", (tag, expected) => {
    expect(canonicalTag(tag)).toBe(expected);
  });

  it("parses scripts and regions", () => {
    expect(parseTag("zh_Hant_TW")).toEqual({ language: "zh", script: "Hant", region: "TW" });
    expect(parseTag("es-419")).toEqual({ language: "es", region: "419" });
  });

  it("maps old and macro codes", () => {
    expect(primaryLanguage("nb-NO")).toBe("no");
    expect(primaryLanguage("iw")).toBe("he");
  });

  it("compares only the primary subtag", () => {
    expect(sameLanguage("zh", "zh-Hans")).toBe(true);
    expect(sameLanguage("zh-Hans", "zh-Hant")).toBe(true);
    expect(sameLanguage("en", "en-US")).toBe(true);
    expect(sameLanguage("en-GB", "en-US")).toBe(true);
    expect(sameLanguage("nb", "nn")).toBe(true);
    expect(sameLanguage("en", "fr")).toBe(false);
    expect(sameLanguage("und", "und")).toBe(false);
    expect(sameLanguage("", "")).toBe(false);
  });
});

describe("pickTargetLanguage", () => {
  it("honours an explicit target, canonicalised", () => {
    expect(pickTargetLanguage("en", "ja", zhUser)).toEqual({ target: "ja", reason: "explicit" });
    expect(pickTargetLanguage("en", "zh_tw", zhUser)).toEqual({ target: "zh-Hant", reason: "explicit" });
  });

  it("keeps an explicit target even when it equals the source", () => {
    expect(pickTargetLanguage("en", "en", zhUser)).toEqual({ target: "en", reason: "explicit" });
  });

  it("translates a foreign source into the primary language", () => {
    expect(pickTargetLanguage("fr", "auto", zhUser)).toEqual({ target: "zh-Hans", reason: "primary" });
  });

  it("translates the primary language into the secondary one", () => {
    expect(pickTargetLanguage("zh-Hans", "auto", zhUser)).toEqual({ target: "en", reason: "secondary" });
    expect(pickTargetLanguage("zh-Hant", "auto", zhUser)).toEqual({ target: "en", reason: "secondary" });
    expect(pickTargetLanguage("en", "AUTO", enUser)).toEqual({ target: "ja", reason: "secondary" });
    expect(pickTargetLanguage("en-GB", "", enUser)).toEqual({ target: "ja", reason: "secondary" });
  });

  it("goes to the primary language when the source is unknown", () => {
    expect(pickTargetLanguage("und", "auto", zhUser)).toEqual({ target: "zh-Hans", reason: "primary" });
    expect(pickTargetLanguage("", "auto", zhUser)).toEqual({ target: "zh-Hans", reason: "primary" });
  });

  it("falls back when the secondary language is missing", () => {
    expect(pickTargetLanguage("zh-Hans", "auto", { primary: "zh-Hans", secondary: "" })).toEqual({ target: "en", reason: "secondary" });
    expect(pickTargetLanguage("en", "auto", { primary: "en", secondary: "" })).toEqual({ target: "zh-Hans", reason: "secondary" });
  });

  it("canonicalises the user's languages", () => {
    expect(pickTargetLanguage("de", "auto", { primary: "zh_CN", secondary: "en" })).toEqual({ target: "zh-Hans", reason: "primary" });
  });
});
