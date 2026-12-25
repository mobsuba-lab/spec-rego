// L033-recursion: where a ref's variables get their values (OPA v1.23.0 varOrigins), for the note a recursion error
// adds to a condition: the input, a rule, a constant collection, a builtin's result, the head's key or an argument.
// A builtin call on one side of `=` counts as the builtin's output, as OPA has hoisted it into one by then.

import { catalogueEntry } from '../../core/catalogue.js';
import { equalitySides } from './narrow.js';
import { constantOf, isConstant, isRefOf, itemOf, refItems } from './terms.js';

const builtinOf = (term) => (term.kind === 'Call' && term.target?.kind === 'builtin' ? term.target.name : null);

function collect(body, index) {
  const bindings = new Map();
  const outputs = new Map();
  for (const lit of body.slice(0, index)) {
    const sides = equalitySides(lit);
    if (sides !== null) {
      const [lhs, rhs] = sides;
      if (lhs.kind === 'Var' && !bindings.has(lhs.name)) bindings.set(lhs.name, rhs);
      if (rhs.kind === 'Var' && !bindings.has(rhs.name)) bindings.set(rhs.name, lhs);
      continue;
    }
    if (lit.kind !== 'Expr' || lit.negated || (lit.with ?? []).length > 0) continue;
    const name = builtinOf(lit.term);
    const entry = name === null ? undefined : catalogueEntry(name);
    const args = lit.term.args ?? [];
    if (entry !== undefined && args.length === entry.arity + 1 && args[args.length - 1].kind === 'Var') {
      outputs.set(args[args.length - 1].name, name);
    }
  }
  return { bindings, outputs };
}

function headVars(rule) {
  const head = new Map();
  for (const t of rule.ref.path) if (t.kind === 'Var') head.set(t.name, 'key');
  if (rule.key?.kind === 'Var') head.set(rule.key.name, 'key');
  for (const t of rule.args ?? []) if (t.kind === 'Var') head.set(t.name, 'arg');
  return head;
}

/** The constant prefix of a Ref node, as items: its head and the constant segments up to the first other one. */
function constantPrefix(ref) {
  const items = refItems(ref);
  const end = items.findIndex((x, i) => i > 0 && !x.constant);
  return end < 0 ? items : items.slice(0, end);
}

function collectionValue(term, bindings, depth) {
  let t = term;
  for (let d = depth; d <= bindings.size; d++) {
    if (t.kind !== 'Var') break;
    if (!bindings.has(t.name)) return null;
    t = bindings.get(t.name);
  }
  const isCollection = t.kind === 'ArrayTerm' || t.kind === 'SetTerm' || t.kind === 'ObjectTerm';
  return isCollection && isConstant(t) ? constantOf(t) : null;
}

function refOrigin(x, bindings, depth) {
  if (isRefOf(x, 'input')) return { kind: 'input', ref: constantPrefix(x) };
  if (isRefOf(x, 'data')) return { kind: 'rule', ref: constantPrefix(x) };
  if (x.path.length === 1 && !itemOf(x.path[0]).constant) {
    const c = collectionValue(x.head, bindings, depth);
    if (c !== null) return { kind: 'collection', collection: c };
  }
  return null;
}

/** The origin of each variable term of `sel` in `rule`, for the literal at `index` of `body`. */
export function varOrigins(rule, body, index, sel) {
  const { bindings, outputs } = collect(body, index);
  const head = headVars(rule);
  const resolve = (v, depth) => {
    if (depth > body.length) return null;
    if (outputs.has(v)) return { kind: 'builtin', builtin: outputs.get(v) };
    const t = bindings.get(v);
    if (t !== undefined) {
      if (t.kind === 'Var') return resolve(t.name, depth + 1);
      if (builtinOf(t) !== null) return { kind: 'builtin', builtin: builtinOf(t) };
      const o = t.kind === 'Ref' ? refOrigin(t, bindings, depth) : null;
      if (o !== null) return o;
    }
    return head.has(v) ? { kind: head.get(v) } : null;
  };
  const origins = new Map();
  for (const item of sel.slice(1)) {
    if (item.term.kind !== 'Var') continue;
    const o = resolve(item.term.name, 0);
    if (o !== null) origins.set(item.term.name, o);
  }
  return origins;
}
