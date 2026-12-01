import { pickStrings } from "@toolery/view-kit/page";

/** The strings of this view; the shared ones (Copy, Cancel, errors…) come from view-kit's `t`. */
const en = {
  latexSource: "LaTeX source",
  preview: "Preview",
  previewError: "The formula cannot be rendered:",
  sourceImage: "Screenshot",
  copyPlain: "Copy LaTeX",
  copyInline: "Copy as $…$",
  copyDisplay: "Copy as $$…$$",
  copyInlineShort: "Inline $…$",
  copyDisplayShort: "Display $$…$$",
  copyPlainShort: "Plain LaTeX",
  moreCopyFormats: "More copy formats",
  editableRenderHint: "Editable · ↩ render",
  showSourceImage: "Source image",
  hideSourceImage: "Hide image",
};

const zh: typeof en = {
  latexSource: "LaTeX 源码",
  preview: "预览",
  previewError: "公式无法渲染：",
  sourceImage: "截图",
  copyPlain: "复制 LaTeX",
  copyInline: "复制为 $…$",
  copyDisplay: "复制为 $$…$$",
  copyInlineShort: "行内 $…$",
  copyDisplayShort: "块级 $$…$$",
  copyPlainShort: "纯源码",
  moreCopyFormats: "其他复制格式",
  editableRenderHint: "可编辑 · ↩ 渲染",
  showSourceImage: "原图",
  hideSourceImage: "隐藏原图",
};

/** This view's strings in `locale`: Simplified Chinese for any Chinese tag, else English. */
export function strings(locale: string): typeof en {
  return pickStrings(locale, { en, zh });
}
