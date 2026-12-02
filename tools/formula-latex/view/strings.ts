import { pickStrings } from "@toolery/view-kit/page";

/** The strings of this view; the shared ones (Copy, Cancel, errors…) come from view-kit's `t`. */
const en = {
  latexSource: "LaTeX",
  preview: "Preview",
  previewError: "The formula cannot be rendered:",
  sourceImage: "Screenshot",
  copyInlineShort: "Inline $…$",
  copyDisplayShort: "Display $$…$$",
  copyPlainShort: "Plain LaTeX",
  moreCopyFormats: "More copy formats",
  showSourceImage: "Source image",
  hideSourceImage: "Hide image",
};

const zh: typeof en = {
  latexSource: "LaTeX",
  preview: "预览",
  previewError: "公式无法渲染：",
  sourceImage: "截图",
  copyInlineShort: "行内 $…$",
  copyDisplayShort: "独立 $$…$$",
  copyPlainShort: "纯源码",
  moreCopyFormats: "其他复制格式",
  showSourceImage: "原图",
  hideSourceImage: "隐藏原图",
};

/** This view's strings in `locale`: Simplified Chinese for any Chinese tag, else English. */
export function strings(locale: string): typeof en {
  return pickStrings(locale, { en, zh });
}
