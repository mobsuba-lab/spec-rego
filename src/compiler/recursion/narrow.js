// L033-recursion: narrowing a ref's variable terms to the constant values they can hold, as OPA v1.23.0's NewGraph
// does: orderedVarBindings, knownBefore, termValues, refValues, valueMembers and expandRefVars, over a body in its
// source order.

import { isInteger, toBigInt } from '../../core/number.js';
import { isArray, isNumber, isObject, isSet } from '../../core/value.js';
import { constantOf, isConstant, refItems, valueItem } from './terms.js';

const MAX_EXPANSION = 64;

/**
 * The two sides of a literal that OPA has made an `=` by the time it builds the graph, or null: an `=` or `:=` with
 * no `not` and no `with`, and `some v in xs` (or `some k, v in xs`), which OPA rewrites into `v = xs[k]`.
 */
export function equalitySides(lit) {
  if (lit.negated || (lit.with ?? []).length > 0) return null;
  if (lit.kind === 'SomeIn') return [lit.value, memberRef(lit)];
  if (lit.kind !== 'Expr') return null;
  const t = lit.term;
  const eq = t.kind === 'Call' && t.args.length === 2 && t.target?.kind === 'builtin'
    && (t.target.name === 'eq' || t.target.name === 'assign');
  return eq ? t.args : null;
}

const memberRefs = new WeakMap();
let fresh = 0;

// The ref `xs[k]` of `some k, v in xs` (a fresh variable for k when there is none), the same one each time.
function memberRef(lit) {
  if (!memberRefs.has(lit)) {
    const key = lit.key ?? { kind: 'Var', name: `_$in${fresh++}` };
    const d = lit.domain;
    memberRefs.set(lit, d.kind === 'Ref' ? { ...d, path: [...d.path, key] } : { kind: 'Ref', head: d, path: [key] });
  }
  return memberRefs.get(lit);
}

export const isEquality = (lit) => equalitySides(lit) !== null;

/** Every member of a constant collection (array or set elements, object values), or null. */
export function valueMembers(v) {
  if (isArray(v)) return [...v];
  if (isSet(v)) return [...v.values()];
  if (isObject(v)) return [...v.entries()].map(([, x]) => x);
  return null;
}

function memberAt(v, key) {
  if (isArray(v)) {
    if (!isNumber(key) || !isInteger(key)) return undefined;
    const i = Number(toBigInt(key));
    return i >= 0 && i < v.length ? v[i] : undefined;
  }
  if (isObject(v)) return v.has(key) ? v.get(key) : undefined;
  if (isSet(v)) return v.has(key) ? key : undefined;
  return undefined;
}

/** The constant values a term can take, or null when they can't be told. */
export function termValues(term, known) {
  if (term.kind === 'Var') return known.has(term.name) ? known.get(term.name) : null;
  if (term.kind === 'Ref') return refValues(term, known);
  return isConstant(term) ? [constantOf(term)] : null;
}

function refValues(ref, known) {
  let values = termValues(ref.head, known);
  if (values === null) return null;
  for (const seg of ref.path) {
    let next = [];
    if (isConstant(seg)) {
      const key = constantOf(seg);
      for (const v of values) {
        const m = memberAt(v, key);
        if (m !== undefined) next.push(m);
      }
    } else {
      for (const v of values) {
        const members = valueMembers(v);
        if (members === null) return null;
        next = next.concat(members);
      }
    }
    if (next.length > MAX_EXPANSION) return null;
    values = next;
  }
  return values;
}

function varBinding(lit, known) {
  const [lhs, rhs] = equalitySides(lit);
  if (lhs.kind === 'Var') {
    const values = termValues(rhs, known);
    if (values !== null) return [lhs.name, values];
  }
  if (rhs.kind === 'Var') {
    const values = termValues(lhs, known);
    if (values !== null) return [rhs.name, values];
  }
  return null;
}

/** The variables of `body` bound to a finite set of constants, first binding of each, in body order. */
export function orderedVarBindings(body) {
  const known = new Map();
  const out = [];
  body.forEach((lit, index) => {
    if (!isEquality(lit)) return;
    const b = varBinding(lit, known);
    if (b === null || known.has(b[0])) return;
    known.set(b[0], b[1]);
    out.push({ index, name: b[0], values: b[1] });
  });
  return out;
}

/** The values of the variables bound ahead of the literal at `index`. */
export function knownBefore(bindings, index) {
  const known = new Map();
  for (const b of bindings) {
    if (b.index >= index) break;
    known.set(b.name, b.values);
  }
  return known;
}

/** The concrete refs (item arrays) `items` can resolve to, each known variable term replaced by its values. */
export function expandRefVars(items, known) {
  let expanded = [items];
  for (let i = 1; i < items.length; i++) {
    if (items[i].constant) continue;
    const values = termValues(items[i].term, known);
    if (values === null || values.length === 0) continue;
    if (expanded.length * values.length > MAX_EXPANSION) continue;
    const next = [];
    for (const prefix of expanded) {
      for (const v of values) {
        const cp = prefix.slice();
        cp[i] = valueItem(v);
        next.push(cp);
      }
    }
    expanded = next;
  }
  return expanded;
}

export { refItems };
