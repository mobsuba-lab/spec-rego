// L021-not: Negation: `not expr`, undefined as true. Its row is in DESIGN.md "Leaves".
//
// The literal: `not` and then one expression literal, a term and optionally `=` or `:=` and a second term; the
// parser core reads any `with` modifiers after it onto the negated literal. In a module that enables them (`import
// rego.v2`, `import future.keywords.not`, `import future.keywords`), `not { … }` and `not (…)` negate a body or a
// group: the logic-ops leaf owns those forms and registers their reading under the `logic` table's `not` key, so a
// `not` followed by `{` or `(` is handed to it, which reads the plain term itself where the module enables neither.
//
// The evaluation: a negated literal holds once, with the bindings around it, exactly when the literal has no
// solution. How OPA evaluates the parts of a negated expression outside it first (binding the variables of its refs
// there), and evaluates all of it inside under the keyword imports, is the core's (core/negation.js), which stands in
// front of every negated literal; the leaves of `in`, `and`/`or` and `with` stand in front of theirs. This leaf's
// evaluator is that same evaluation, reached through evalLiteral.

import { ASSIGN, UNIFY } from '../core/syntax.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';
import { evalLiteral } from '../core/eval.js';
import { makeBuiltinRef, tryCommaIn } from '../parser/expr.js';

function parseNot(p, token) {
  const handOver = syntaxOf('logic', 'not');
  if ((p.at('(') || p.at('{')) && handOver !== undefined) return handOver(p, null, token);
  const left = tryCommaIn(p, p.parseTerm(0));
  let term = left;
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const fn = makeBuiltinRef(op.value === ':=' ? ASSIGN : UNIFY);
    term = { kind: 'Call', text: p.text(token), fn, args: [left, p.parseTerm(0)], target: null, infix: op.value };
  }
  return { kind: 'Expr', text: p.text(token), term, negated: true, with: [] };
}

defineSyntax('literal', 'not', parseNot);
defineNode('Not', (literal, env) => evalLiteral({ ...literal, negated: true }, env));
