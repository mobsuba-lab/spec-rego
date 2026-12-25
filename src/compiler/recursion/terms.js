// L033-recursion: refs as OPA's dependency graph reads them. A ref is an array of items, one per term (the head
// `data` first): {term, constant, value}, `value` the Rego value of a constant term. A term's text is what OPA's
// ast.Term String() writes, with each local under its source name, as the recursion errors show it.

import { KEYWORDS } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';
import { arrayOf, keyOf, objectOf, setOf } from '../../core/value.js';

const NONE = Symbol('not constant');
const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const KEYWORD_SET = new Set(KEYWORDS);

/** The Rego value of a constant term (a scalar, or a collection of constants), or NONE. */
export function constantOf(term) {
  switch (term.kind) {
    case 'Scalar': return term.value;
    case 'ArrayTerm': return allConstant(term.items, arrayOf);
    case 'SetTerm': return allConstant(term.items, setOf);
    case 'ObjectTerm': {
      const pairs = term.entries.map(([k, v]) => [constantOf(k), constantOf(v)]);
      return pairs.some(([k, v]) => k === NONE || v === NONE) ? NONE : objectOf(pairs);
    }
    default: return NONE;
  }
}

function allConstant(items, make) {
  const values = items.map(constantOf);
  return values.includes(NONE) ? NONE : make(values);
}

export const isConstant = (term) => constantOf(term) !== NONE;

/** The item of `term`: a constant one carries its value. */
export function itemOf(term) {
  const value = constantOf(term);
  return value === NONE ? { term, constant: false } : { term, constant: true, value };
}

/** The items of a Ref node. */
export const refItems = (ref) => [itemOf(ref.head), ...ref.path.map(itemOf)];

/** The item of a constant value standing at a term's place (a narrowed variable). */
export const valueItem = (value) => ({ term: { kind: 'Scalar', value }, constant: true, value });

/** The variable name of an item's term, or null. */
export const varOf = (item) => (item.term.kind === 'Var' ? item.term.name : null);

/** A key equal for equal terms, as OPA's Term.Equal compares them. */
export function termKey(item) {
  if (item.constant) return `c:${keyOf(item.value)}`;
  return `t:${termText(item.term)}`;
}

const varText = (name) => (name.startsWith('_$') ? '_' : name);

/** The text of an AST term, as OPA writes it. */
export function termText(term) {
  const value = constantOf(term);
  if (value !== NONE) return textOf(value);
  switch (term.kind) {
    case 'Var': return varText(term.name);
    case 'Ref': return refText(refItems(term));
    case 'Call': return `${termText(term.fn)}(${term.args.map(termText).join(', ')})`;
    case 'ArrayTerm': return `[${term.items.map(termText).join(', ')}]`;
    case 'SetTerm': return `{${term.items.map(termText).join(', ')}}`;
    case 'ObjectTerm': return `{${term.entries.map(([k, v]) => `${termText(k)}: ${termText(v)}`).join(', ')}}`;
    default: return term.text ?? '';
  }
}

/** The text of a ref given as items, as OPA's Ref String() writes it. */
export function refText(items) {
  let out = termText(items[0].term);
  for (const item of items.slice(1)) {
    const v = item.constant ? item.value : null;
    out += typeof v === 'string' && IDENT.test(v) && !KEYWORD_SET.has(v) ? `.${v}` : `[${termText(item.term)}]`;
  }
  return out;
}

/** Whether a term is a Ref whose head is the variable `name`. */
export const isRefOf = (term, name) => term.kind === 'Ref' && term.head.kind === 'Var' && term.head.name === name;

/** Every variable name in `nodes`, walked by shape. */
export function varsIn(nodes, out = new Set()) {
  for (const node of nodes) collectVars(node, out);
  return out;
}

function collectVars(node, out) {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const x of node) collectVars(x, out);
    return;
  }
  if (node.kind === 'Var') out.add(node.name);
  for (const [field, child] of Object.entries(node)) {
    if (field !== 'target' && field !== 'text' && typeof child === 'object') collectVars(child, out);
  }
}
