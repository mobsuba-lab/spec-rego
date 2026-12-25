// L096-metadata: rego.metadata.rule() and rego.metadata.chain(). As OPA v1.23.0's compiler does, each call in a
// rule (its head, its body, its else branches, its comprehensions) is replaced, once the annotations stage has passed, by the
// rule's metadata: `rego.metadata.rule(x)`, with its output argument (or any first argument), becomes `x = <value>`. A call left over, as
// in a query, has no rule to answer for and is undefined.

import { afterStage, onStageError } from '../core/compile.js';
import { defineBuiltin } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { isArray, isObject, isSet } from '../core/value.js';
import { annotationSet, metadataChain, metadataRule } from './metadata/chain.js';

const NAMES = new Set(['rego.metadata.rule', 'rego.metadata.chain']);
const SKIP = new Set(['kind', 'text', 'target', 'module', 'line', 'else']);

const isMetadataCall = (t) => t?.kind === 'Call' && t.fn?.kind === 'Ref' && NAMES.has(t.fn.text);

const eqOf = (call, arg, value) => ({
  kind: 'Call', text: call.text, fn: { kind: 'Ref', text: 'eq', head: { kind: 'Var', name: 'eq', text: 'eq' }, path: [] },
  args: [arg, value], target: { kind: 'builtin', name: 'eq' }, infix: '=',
});

// Replaces, under `t`, every metadata call by its value, given by `valueOf(name)`.
function rewrite(t, valueOf) {
  if (Array.isArray(t)) {
    t.forEach((x, i) => {
      if (isMetadataCall(x)) t[i] = replacement(x, valueOf);
      else rewrite(x, valueOf);
    });
    return;
  }
  if (t === null || typeof t !== 'object') return;
  for (const [k, v] of Object.entries(t)) {
    if (SKIP.has(k)) continue;
    if (isMetadataCall(v)) t[k] = replacement(v, valueOf);
    else rewrite(v, valueOf);
  }
}

// The value as an AST term, as OPA puts it in the rule: an object, array or set term down to its scalars.
function termOf(v) {
  const text = textOf(v);
  if (isObject(v)) return { kind: 'ObjectTerm', text, entries: [...v.entries()].map(([k, x]) => [termOf(k), termOf(x)]) };
  if (isArray(v)) return { kind: 'ArrayTerm', text, items: v.map(termOf) };
  if (isSet(v)) return { kind: 'SetTerm', text, items: [...v.values()].map(termOf) };
  return { kind: 'Scalar', value: v, text };
}

function replacement(call, valueOf) {
  const value = termOf(valueOf(call.fn.text));
  return call.args.length >= 1 ? eqOf(call, call.args[0], value) : value;
}

function rewriteRule(set, mod, rule) {
  let lazy = null;
  const valueOf = (name) => {
    lazy ??= { rule: metadataRule(set, rule), chain: metadataChain(set, mod, rule) };
    return name === 'rego.metadata.rule' ? lazy.rule : lazy.chain;
  };
  rewrite(rule, valueOf);
  if (rule.else !== null && rule.else !== undefined) rewriteRule(set, mod, rule.else);
}

function rewriteProgram(program) {
  const set = annotationSet(program.modules);
  for (const mod of program.modules) for (const rule of mod.rules) rewriteRule(set, mod, rule);
}

// OPA rewrites the calls as soon as the annotation set is built, ahead of every later check.
afterStage('annotations', rewriteProgram);

// So it never checks a call's arity: a call given arguments is `<first argument> = <value>` by then.
const ARITY = /^rego\.metadata\.(rule|chain): arity mismatch$/;
onStageError((stage, error) => stage === 'modules' && (error?.errors ?? []).every((e) => ARITY.test(e.message)));

function* undefinedCall() {
  // A query's call: no rule to answer for.
}

defineBuiltin('rego.metadata.rule', { relation: undefinedCall });
defineBuiltin('rego.metadata.chain', { relation: undefinedCall });
