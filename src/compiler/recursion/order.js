// L033-recursion: a rule's body in its source order. OPA builds the dependency graph before the safety stage
// reorders bodies, so which variables are bound ahead of a ref is read in the order the rule was written: each
// literal is placed by where its text stands in the rule's text, a literal written twice taking its places in turn.

const BEFORE = /[\s{;]/;
const AFTER = /[\s};]/;

function placesOf(text, lit) {
  const out = [];
  if (typeof lit !== 'string' || lit.length === 0) return out;
  for (let at = text.indexOf(lit); at >= 0; at = text.indexOf(lit, at + 1)) {
    const before = at === 0 ? ' ' : text[at - 1];
    const after = at + lit.length >= text.length ? ' ' : text[at + lit.length];
    if (BEFORE.test(before) && AFTER.test(after)) out.push(at);
  }
  return out;
}

/** The literals of `rule`'s body in source order (the body as it stands when a place can't be told). */
export function sourceOrder(rule) {
  const body = rule.body ?? [];
  if (body.length < 2 || typeof rule.text !== 'string') return body;
  const used = new Map();
  const placed = [];
  for (const lit of body) {
    const places = placesOf(rule.text, lit.text);
    const n = used.get(lit.text) ?? 0;
    if (n >= places.length) return body;
    used.set(lit.text, n + 1);
    placed.push({ lit, at: places[n] });
  }
  return placed.sort((a, b) => a.at - b.at).map((p) => p.lit);
}
