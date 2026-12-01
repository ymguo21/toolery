import { pickStrings } from "@toolery/view-kit/page";

/** The strings of this view; the shared ones (Copy, Retry, errors…) come from view-kit's `t`. */
const en = {
  replace: "Replace original",
  retranslate: "Translate again",
  swap: "Swap",
  source: "Original",
  translation: "Translation",
  retranslateHint: "Press Enter to translate · ⇧↩ new line",
  enterToRetranslate: "Translate ↩",
};

const zh: typeof en = {
  replace: "替换原文",
  retranslate: "重新翻译",
  swap: "互换",
  source: "原文",
  translation: "译文",
  retranslateHint: "回车重新翻译 · ⇧↩ 换行",
  enterToRetranslate: "重新翻译 ↩",
};

/** This view's strings in `locale`: Simplified Chinese for any Chinese tag, else English. */
export function strings(locale: string): typeof en {
  return pickStrings(locale, { en, zh });
}
