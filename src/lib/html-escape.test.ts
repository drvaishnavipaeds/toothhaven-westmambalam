import { describe, expect, it } from "vitest";
import { html } from "./html-escape";

describe("print document escaping", () => {
  it("escapes stored text so it cannot run as script", () => {
    const out = String(html`<p>${'<img src=x onerror="alert(1)">'}</p>`);
    expect(out).toBe("<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>");
  });
  it("keeps nested trusted markup and escapes values inside it", () => {
    const rows = ["<b>", "ok"].map((v) => html`<td>${v}</td>`);
    expect(String(html`<tr>${rows}</tr>`)).toBe("<tr><td>&lt;b&gt;</td><td>ok</td></tr>");
  });
});
