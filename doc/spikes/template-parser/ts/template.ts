// TypeScript port of ../go/template.go, replayed against ../testdata/cases.json.
import { readFileSync } from "node:fs";
import { deepStrictEqual } from "node:assert";

type Ref = { node: string; path: string };
type Part = { text?: string; ref?: Ref };
export class TemplateError extends Error {
  code: string;
  constructor(code: string, detail: string) { super(`${code}: ${detail}`); this.code = code; }
}

const refRe = /^\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*$/;

export function parse(s: string): Part[] {
  const parts: Part[] = [];
  for (;;) {
    const i = s.indexOf("{{");
    if (i < 0) { if (s) parts.push({ text: s }); return parts; }
    if (i > 0) parts.push({ text: s.slice(0, i) });
    const j = s.indexOf("}}", i + 2);
    if (j < 0) throw new TemplateError("SYNTAX", "unclosed {{");
    const m = refRe.exec(s.slice(i + 2, j));
    if (!m) throw new TemplateError("SYNTAX", "invalid reference");
    parts.push({ ref: { node: m[1], path: m[2] } });
    s = s.slice(j + 2);
  }
}

export function validate(s: string, ancestors: string[], declared: Record<string, string[]>) {
  for (const p of parse(s)) {
    if (!p.ref) continue;
    if (!ancestors.includes(p.ref.node)) throw new TemplateError("NOT_AN_ANCESTOR", p.ref.node);
    if (!(declared[p.ref.node] ?? []).includes(p.ref.path)) throw new TemplateError("UNDECLARED_KEY", p.ref.path);
  }
}

function lookup(scope: Record<string, unknown>, r: Ref): [unknown, boolean] {
  let cur: unknown = scope[r.node];
  for (const k of r.path.split(".")) {
    if (cur === null || typeof cur !== "object" || Array.isArray(cur) || !Object.hasOwn(cur, k)) return [undefined, false];
    cur = (cur as Record<string, unknown>)[k];
  }
  return [cur, true];
}

const toText = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : JSON.stringify(v));

export function resolve(s: string, scope: Record<string, unknown>, required: boolean): unknown {
  const parts = parse(s);
  const miss = (r: Ref) => { if (required) throw new TemplateError("MISSING_VALUE", `${r.node}.${r.path}`); return ""; };
  if (parts.length === 1 && parts[0].ref) {
    const [v, ok] = lookup(scope, parts[0].ref);
    return ok ? v : miss(parts[0].ref);
  }
  return parts.map((p) => {
    if (!p.ref) return p.text;
    const [v, ok] = lookup(scope, p.ref);
    return ok ? toText(v) : miss(p.ref);
  }).join("");
}

const suite = JSON.parse(readFileSync(new URL("../testdata/cases.json", import.meta.url), "utf8"));
let failed = 0;
for (const c of suite.cases) {
  try {
    validate(c.template, suite.ancestors, suite.declared);
    const got = resolve(c.template, suite.scope, c.required);
    if (c.error) throw new Error(`want ${c.error}, got ${JSON.stringify(got)}`);
    deepStrictEqual(got, c.expect);
    console.log(`ok   ${c.name}`);
  } catch (e) {
    if (c.error && e instanceof TemplateError && e.code === c.error) { console.log(`ok   ${c.name}`); continue; }
    failed++; console.log(`FAIL ${c.name}: ${(e as Error).message}`);
  }
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
