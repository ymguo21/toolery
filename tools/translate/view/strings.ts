import { pickStrings } from "@toolery/view-kit/page";

/** The strings of this view; the shared ones (Copy, Retry, errors…) come from view-kit's `t`. */
const en = {
  replace: "Replace",
  retranslate: "Translate again",
  swap: "Swap",
  source: "Original",
  translation: "Translation",
  retranslateHint: "Press Enter to translate · ⇧↩ new line",
  enterToRetranslate: "Translate ↩",
  noTextRecognized: "No text was recognized in the screenshot; the image itself was translated.",
};

const zh: typeof en = {
  replace: "替换",
  retranslate: "重新翻译",
  swap: "互换",
  source: "原文",
  translation: "译文",
  retranslateHint: "回车重新翻译 · ⇧↩ 换行",
  enterToRetranslate: "重新翻译 ↩",
  noTextRecognized: "截图里没有识别出文字，已直接把图片交给 AI 翻译。",
};

/** This view's strings in `locale`: Simplified Chinese for any Chinese tag, else English. */
export function strings(locale: string): typeof en {
  return pickStrings(locale, { en, zh });
}
