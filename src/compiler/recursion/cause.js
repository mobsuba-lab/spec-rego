// L033-recursion: the cause a "may be recursive" error gives (OPA v1.23.0 dynamicCause): the first dynamic edge of
// the cycle, the ref behind it cut to the rule's length, and either the values its terms need to select the rule,
// with where each variable gets its value, or "could refer to" when those can't be stated.

import { catalogueEntry } from '../../core/catalogue.js';
import { textOf } from '../../core/text.js';
import { compare, isNumber, isString } from '../../core/value.js';
import { causeOf, selectsRule } from './graph.js';
import { valueMembers } from './narrow.js';
import { refText, termKey, termText } from './terms.js';

const MAX_CONDITIONS = 2;
const MAX_MEMBERS = 5;

// causeConditions: each position's term and the value the rule's ref has there, once per term.
function conditions(ref, ruleRef, positions) {
  const conds = [];
  for (const pos of positions) {
    const found = conds.find((c) => termKey(c.item) === termKey(ref[pos]));
    if (found === undefined) conds.push({ pos, item: ref[pos], value: ruleRef[pos].value });
    else if (compare(found.value, ruleRef[pos].value) !== 0) return null;
  }
  return conds;
}

function typeOfValue(v) {
  if (v === null) return 'null';
  if (v === true || v === false) return 'boolean';
  if (isNumber(v)) return 'number';
  if (isString(v)) return 'string';
  return null;
}

const contains = (t, kind) => (t.kind === 'any' ? t.of.length === 0 || t.of.some((x) => contains(x, kind)) : t.kind === kind);

// builtinMayReturn: whether the builtin's declared result type admits the scalar value.
function mayReturn(name, value) {
  const entry = catalogueEntry(name);
  const kind = typeOfValue(value);
  if (entry === undefined || entry.decl.result === undefined || entry.decl.result === null || kind === null) return true;
  return contains(entry.decl.result, kind);
}

function unchecked(edge, conds) {
  return conds.some((c) => {
    const o = c.item.term.kind === 'Var' ? edge.origins.get(c.item.term.name) : undefined;
    if (o?.kind === 'collection') return !valueMembers(o.collection).some((m) => compare(m, c.value) === 0);
    if (o?.kind === 'builtin') return !mayReturn(o.builtin, c.value);
    return false;
  });
}

function originNote(edge, ruleText, c) {
  const t = c.item.term;
  if (t.kind === 'Ref') return t.head.kind === 'Var' && t.head.name === 'data' ? "rule values aren't known at compile time" : '';
  const o = t.kind === 'Var' ? edge.origins.get(t.name) : undefined;
  const term = termText(t);
  switch (o?.kind) {
    case 'input': return `${term} comes from ${refText(o.ref)}`;
    case 'rule': return `${term} comes from rule ${refText(o.ref)}, whose value isn't known at compile time`;
    case 'collection': {
      const n = valueMembers(o.collection).length;
      return n > MAX_MEMBERS ? `${term} is one of ${n} values` : `${term} is one of ${textOf(o.collection)}`;
    }
    case 'builtin': return `${term} is computed by ${o.builtin}`;
    case 'key': return `${term} is a key of ${ruleText}`;
    case 'arg': return `${term} is an argument of ${ruleText}`;
    default: return '';
  }
}

function describe(edge, ref, target, from, conds) {
  if (conds === null || conds.length === 0 || conds.length > MAX_CONDITIONS || unchecked(edge, conds)) {
    return ` could refer to ${target.text}`;
  }
  let out = ` refers to ${target.text}`;
  conds.forEach((c, j) => {
    out += `${j === 0 ? ' if ' : ' and '}${termText(c.item.term)} is ${textOf(c.value)}`;
    const note = originNote(edge, from.text, c);
    if (note !== '') out += ` (${note})`;
  });
  return out;
}

/** The cause of a cycle `path` (rule nodes) that passes through a dynamic edge. */
export function dynamicCause(g, infos, path) {
  for (let i = 1; i < path.length; i++) {
    const edge = causeOf(g, path[i - 1], path[i]);
    if (edge === null) continue;
    const target = infos.get(path[i]);
    const ref = edge.ref.slice(0, Math.min(edge.ref.length, target.ref.length));
    let out = ` (${refText(ref)}`;
    if (i > 1) out += ` in ${infos.get(path[i - 1]).text}`;
    const positions = [];
    selectsRule(edge.sel, target, edge.bound ?? new Set(), positions);
    out += describe(edge, ref, target, infos.get(path[i - 1]), conditions(ref, target.ref, positions));
    return `${out})`;
  }
  return '';
}
