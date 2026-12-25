// L033-recursion: OPA v1.23.0's rule dependency graph (NewGraph): an edge from each rule to every rule a ref in it
// may read, and its else clauses; an edge is dynamic when only a variable term of the ref selects the rule, and
// the refs behind such edges are kept for the error's cause. The bodies are read in their source order, as OPA
// builds the graph before the safety stage reorders them.

import { knownBefore, expandRefVars, orderedVarBindings } from './narrow.js';
import { sourceOrder } from './order.js';
import { isRefOf, refItems, varOf, varsIn } from './terms.js';
import { rulesOf } from './tree.js';
import { varOrigins } from './origins.js';
import { compare } from '../../core/value.js';

const hasVarTerm = (items) => items.slice(1).some((x) => !x.constant);

/** The refs of `nodes` in OPA's walk order, a call of a function as the ref of its name. */
function refsIn(nodes, out = []) {
  for (const n of nodes) visitRefs(n, out);
  return out;
}

function visitRefs(n, out) {
  if (n === null || typeof n !== 'object') return;
  if (Array.isArray(n)) {
    for (const x of n) visitRefs(x, out);
    return;
  }
  if (typeof n.kind !== 'string') return;
  if (n.kind === 'Ref') out.push(n);
  for (const [field, child] of Object.entries(n)) {
    if (field !== 'target' && field !== 'text' && typeof child === 'object') visitRefs(child, out);
  }
}

/** Calls f(src, sel, hasVar, at, rule) for each ref of `rule` and each rule it may select (walkRuleDependencies). */
function walkDependencies(tree, rule, body, f) {
  let bindings = null;
  const visit = (refNode, at, hoisted = false) => {
    if (!isRefOf(refNode, 'data')) return;
    const src = refItems(refNode);
    src.node = refNode;
    const deps = (sel, ref, hasVar) => rulesOf(tree, ref).forEach((b) => f(src, sel, hasVar, at, b, hoisted));
    if (!hasVarTerm(src)) return deps(src, src, false);
    bindings ??= orderedVarBindings(body);
    const known = knownBefore(bindings, at);
    if (known.size === 0) return deps(src, src, true);
    const expanded = expandRefVars(src, known);
    const sel = expanded.length === 1 ? expanded[0] : src;
    for (const e of expanded) deps(sel, e, true);
    return undefined;
  };
  body.forEach((lit, at) => refsIn([lit]).forEach((r) => visit(r, at)));
  // OPA has moved a call in the head into the body's end by then: its refs come after the body, as the head's do,
  // but the call's own variables are no longer the head's.
  const { inCalls } = headParts(rule);
  refsIn([rule.ref, rule.args, rule.key, rule.value]).forEach((r) => visit(r, body.length, inCalls.has(r)));
}

const COMPREHENSIONS = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr']);

// The head's nodes outside its calls (comprehensions count whole), and the refs inside those calls.
function headParts(rule) {
  const outside = [];
  const inCalls = new Set();
  const visit = (n, inCall) => {
    if (n === null || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((x) => visit(x, inCall));
    if (typeof n.kind !== 'string') return;
    if (inCall && n.kind === 'Ref') inCalls.add(n);
    const call = inCall || (n.kind === 'Call' && !COMPREHENSIONS.has(n.kind));
    if (!call && n.kind === 'Var') outside.push(n);
    if (COMPREHENSIONS.has(n.kind) && !inCall) return outside.push(n);
    for (const [field, child] of Object.entries(n)) if (field !== 'target' && field !== 'text') visit(child, call);
    return undefined;
  };
  visit([rule.ref, rule.args, rule.key, rule.value], false);
  return { outside, inCalls };
}

/** The variables that may have a value at the literal `at`: the head's and those of the literals ahead of it. */
function varsBefore(rule, body, at, hoisted) {
  if (hoisted) return varsIn([...headParts(rule).outside, ...body]);
  return varsIn([rule.ref, rule.args, rule.key, rule.value, ...body.slice(0, at)]);
}

/**
 * refSelectsRule: whether `sel` selects `rule` whatever its variable terms hold. With `positions`, collects the
 * places where a term of `sel` must equal the rule's ref for it to select the rule.
 */
export function selectsRule(sel, info, bound, positions = null) {
  let selects = true;
  const end = Math.min(sel.length, info.ref.length);
  for (let i = 1; i < end; i++) {
    const rt = info.ref[i];
    if (!rt.constant) continue;
    const v = varOf(sel[i]);
    if (v !== null && !bound.has(v) && sel.filter((x) => varOf(x) === v).length === 1) continue;
    if (sel[i].constant) {
      if (!sameValue(sel[i], rt)) return false;
      continue;
    }
    if (positions === null) return false;
    selects = false;
    positions.push(i);
  }
  return selects;
}

const sameValue = (a, b) => compare(a.value, b.value) === 0;

function addEdge(g, u, v) {
  if (!g.adj.has(u)) g.adj.set(u, new Set());
  g.adj.get(u).add(v);
}

const chain = (rule) => {
  const out = [];
  for (let r = rule; r !== null && r !== undefined; r = r.else) out.push(r);
  return out;
};

/** The dependency graph of every rule of `tree`. */
export function buildGraph(tree) {
  const g = { adj: new Map(), dynamic: new Map(), nodes: [...tree.infos.keys()], causes: new Map() };
  for (const a of g.nodes) {
    const body = sourceOrder(a);
    const deps = [];
    const bounds = new Map();
    walkDependencies(tree, a, body, (src, sel, hasVar, at, b, hoisted) => {
      for (const n of chain(b)) addEdge(g, a, n);
      let bound = null;
      let isStatic = true;
      if (hasVar) {
        const key = hoisted ? 'hoisted' : at;
        if (!bounds.has(key)) bounds.set(key, varsBefore(a, body, at, hoisted));
        bound = bounds.get(key);
        isStatic = selectsRule(sel, tree.infos.get(b), bound);
      }
      deps.push({ src, sel, at, bound, rule: b, isStatic });
    });
    if (deps.some((d) => !d.isStatic)) g.dynamic.set(a, dynamicRefs(a, body, deps));
  }
  return g;
}

// addDynamic: the refs of `u` that select rules only through a variable term, grouped by ref.
function dynamicRefs(u, body, deps) {
  const fixed = new Set(deps.filter((d) => d.isStatic).map((d) => d.rule));
  const refs = [];
  for (const d of deps) {
    if (fixed.has(d.rule)) continue;
    const last = refs[refs.length - 1];
    if (last === undefined || last.ref !== d.src) refs.push({ ref: d.src, sel: d.sel, at: d.at, bound: d.bound, rules: [] });
    refs[refs.length - 1].rules.push(d.rule);
  }
  for (const r of refs) r.origins = varOrigins(u, body, r.at, r.sel);
  return refs;
}

/** dynamicCauseOf: the ref that may make `u` depend on `v`, or null when the edge is static. */
export function causeOf(g, u, v) {
  const refs = g.dynamic.get(u);
  if (refs === undefined) return null;
  if (!g.causes.has(u)) {
    const causes = new Map();
    for (let i = refs.length - 1; i >= 0; i--) for (const b of refs[i].rules) for (const n of chain(b)) causes.set(n, refs[i]);
    g.causes.set(u, causes);
  }
  return g.causes.get(u).get(v) ?? null;
}

export const edgesOf = (g, u) => [...(g.adj.get(u) ?? [])];
