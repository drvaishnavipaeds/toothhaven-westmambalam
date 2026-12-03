/** Escapes text for safe insertion into HTML markup. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] ?? c));

/** Markup produced by the `html` tag; it is trusted when nested in another `html` template. */
export class SafeHtml {
  constructor(private readonly value: string) {}
  toString() { return this.value; }
}

const render = (v: unknown): string => {
  if (v instanceof SafeHtml) return v.toString();
  if (Array.isArray(v)) return v.map(render).join("");
  if (v === null || v === undefined || v === false) return "";
  return escapeHtml(v);
};

/** Tagged template for print documents: every interpolated value is HTML-escaped. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml {
  let out = strings[0];
  values.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new SafeHtml(out);
}
