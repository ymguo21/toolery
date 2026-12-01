import { expect } from "vitest";

const FORBIDDEN = new Set(["script", "style", "iframe", "frame", "object", "embed", "form", "input", "button", "textarea", "select", "svg", "link", "meta", "base", "img"]);

/**
 * Parses rendered HTML and fails if it contains anything unsafe: forbidden
 * elements, event handler or style attributes, or links other than
 * http/https/mailto. Inline `data:` images are allowed when `allowDataImages`.
 * KaTeX's MathML is allowed only inside `.tb-math`.
 */
export function assertSafe(html: string, allowDataImages = false): void {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const element of Array.from(template.content.querySelectorAll("*"))) {
    const tag = element.localName.toLowerCase();
    const inMath = Boolean(element.closest(".tb-math"));
    if (tag === "img") {
      expect(allowDataImages && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(element.getAttribute("src") ?? ""), `img ${element.outerHTML}`).toBe(true);
    } else {
      expect(FORBIDDEN.has(tag), `forbidden <${tag}> in ${html.slice(0, 200)}`).toBe(false);
    }
    if (tag === "math" || element.namespaceURI === "http://www.w3.org/1998/Math/MathML") expect(inMath).toBe(true);
    for (const attr of Array.from(element.attributes)) {
      expect(/^on/i.test(attr.name), `event attribute ${attr.name}`).toBe(false);
      expect(attr.name.toLowerCase() === "style", `style attribute on <${tag}>`).toBe(false);
      if (attr.name === "href" || attr.name === "src" || attr.name === "xlink:href") {
        const ok = /^(https?:|mailto:)/i.test(attr.value) || (allowDataImages && attr.name === "src" && /^data:image\//i.test(attr.value));
        expect(ok, `${attr.name}=${attr.value}`).toBe(true);
      }
    }
  }
}

/** Parses HTML into a detached element. */
export function toElement(html: string): HTMLElement {
  const div = document.createElement("div");
  div.innerHTML = html;
  return div;
}
