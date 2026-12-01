import { createCancelSource, type OcrResult, type PipelineInput, type StepContext, type UserLanguages } from "@toolery/protocol";

/** A StepContext with no AI, for running the steps directly. */
export function fakeContext(options: { input?: PipelineInput; languages?: UserLanguages } = {}): StepContext {
  return {
    host: {
      ai: {
        complete: () => Promise.reject(new Error("no AI in tests")),
      },
      log: () => {},
      now: () => 0,
    },
    cancel: createCancelSource().token,
    params: {},
    input: options.input ?? { kind: "text", text: "", source: "selection" },
    settings: { languages: options.languages ?? { primary: "zh-Hans", secondary: "en" }, locale: "en" },
    readText: () => Promise.reject(new Error("no files in tests")),
    progress: () => {},
  };
}

/** A line in fixture units: points, top-left origin. */
export interface FixtureLine {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Converts fixture lines (points in an image `imageWidth` wide) to an
 * OcrResult. Both axes are divided by the width: the merge rules compare x
 * with x and y with y only, so any vertical scale gives the same result.
 */
export function ocrFromFixture(json: string): OcrResult {
  const parsed = JSON.parse(json) as { imageWidth: number; lines: FixtureLine[] };
  const scale = parsed.imageWidth;
  const lines = parsed.lines.map((line) => ({
    text: line.t,
    box: { x: line.x / scale, y: line.y / scale, width: line.w / scale, height: line.h / scale },
    confidence: 1,
  }));
  return { text: lines.map((line) => line.text).join("\n"), lines };
}

/** Builds OCR lines quickly: [text, x, y, w, h] in points of a 600-wide image. */
export function ocr(rows: [string, number, number, number, number?][]): OcrResult {
  return ocrFromFixture(
    JSON.stringify({ imageWidth: 600, lines: rows.map(([t, x, y, w, h]) => ({ t, x, y, w, h: h ?? 14 })) }),
  );
}
