// Eager arguments (OPA's RewriteExprTerms and RewriteDynamicTerms stages). OPA binds a call's nested calls, then its
// refs and comprehensions, each to a variable of its own in front of the call, so `foo == input.foos[foo]` first
// runs through input.foos, binding foo, and only then compares. Arrays, sets and objects among the arguments are
// looked through, their elements lifted the same way. `x := …` and `x = …` are not calls in this sense and stay as
// they are. The rewritten call is worked out once per call node; its variables are bound with env.bind, whatever
// they held, and are no query variables, so they never show in a result's bindings.

import { ASSIGN, UNIFY } from './syntax.js';
import { evaluate, interceptFirst } from './eval.js';

const CALLS = new Set(['Call', 'Template']);
const DYNAMICS = new Set(['Ref', 'ArrayCompr', 'SetCompr', 'ObjectCompr']);
const NOT_CALLS = new Set([ASSIGN, UNIFY]);
const rewritten = new WeakMap();
let fresh = 0;

// `term` with every part of a kind in `kinds` replaced by a fresh variable, the pair pushed onto `lifted`.
function lift(term, kinds, lifted) {
  if (kinds.has(term.kind)) {
    const name = `__eager${(fresh += 1)}__`;
    lifted.push([name, term]);
    return { kind: 'Var', name, text: term.text };
  }
  if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    return { ...term, items: term.items.map((t) => lift(t, kinds, lifted)) };
  }
  if (term.kind === 'ObjectTerm') {
    return { ...term, entries: term.entries.map(([k, v]) => [lift(k, kinds, lifted), lift(v, kinds, lifted)]) };
  }
  return term;
}

function rewrite(call) {
  const lifted = [];
  const calls = call.args.map((t) => lift(t, CALLS, lifted));
  const args = calls.map((t) => lift(t, DYNAMICS, lifted));
  return lifted.length === 0 ? null : { call: { ...call, args }, lifted };
}

function rewriteOf(call) {
  if (call.target?.kind === 'builtin' && NOT_CALLS.has(call.target.name)) return null;
  if (call.target === null || call.target === undefined) return null;
  if (!rewritten.has(call)) rewritten.set(call, rewrite(call));
  return rewritten.get(call);
}

function* bound(lifted, index, env) {
  if (index === lifted.length) {
    yield env;
    return;
  }
  const [name, term] = lifted[index];
  for (const [value, e] of evaluate(term, env)) yield* bound(lifted, index + 1, e.bind(name, value));
}

function* eager(plan, env) {
  for (const e of bound(plan.lifted, 0, env)) yield* evaluate(plan.call, e);
}

/** From now on every call's arguments are evaluated eagerly, as OPA's compiler arranges them. */
export function evaluateArgumentsEagerly() {
  interceptFirst('node', 'Call', (call, env, next) => {
    const plan = rewriteOf(call);
    return plan === null ? next() : eager(plan, env);
  });
}
