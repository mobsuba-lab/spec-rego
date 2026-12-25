// L022-some: `some x, y`: declared locals and their scope (DESIGN.md "Leaves"). OPA's parseSome first reads one
// infix term: `x in xs` or `k, v in xs` is the membership leaf's `some … in` (handed over with the terms read so
// far), and any other call there (`some f(x)`, `some x == 1`) is a parse error. Otherwise it reads the variables
// themselves, comma by comma, and stops at the first token after one that is no comma, which starts the next
// literal (a declaration takes no `with`). The declaration holds in any env; its scope and its errors (declared above, unused) are the locals
// stage's, and a query's declarations show in no result. A declared variable is bound only by later literals, so this leaf also turns on OPA's eager arguments
// (core/eager-args.js): `foo == input.foos[foo]` binds foo through the ref before it compares.

import { afterStages } from '../core/compile.js';
import { CODES } from '../core/errors.js';
import { evaluateArgumentsEagerly } from '../core/eager-args.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';

// Tighter than `in`, as the membership leaf reads a key and a value.
const PATTERN_POWER = 11;

// The one or two terms in front of an `in`, or null when what follows `some` reads as no such term.
function patternTerms(p) {
  try {
    const terms = [p.parseTerm(PATTERN_POWER)];
    if (p.accept(',')) terms.push(p.parseTerm(PATTERN_POWER));
    return terms;
  } catch (err) {
    if (err?.code === CODES.parse) return null;
    throw err;
  }
}

function parseVar(p) {
  const tok = p.peek();
  if (tok.type !== 'ident') p.fail('expected var');
  p.next();
  return { kind: 'Var', name: tok.value, text: tok.text };
}

function parseSome(p, token) {
  const mark = p.mark();
  const terms = patternTerms(p);
  if (terms !== null && p.at('in')) return syntaxOf('literal', 'some in')(p, token, ...terms);
  if (terms?.length === 1 && terms[0].kind === 'Call') p.fail('expected `x in xs` or `x, y in xs` expression');
  p.reset(mark);
  const vars = [parseVar(p)];
  while (p.accept(',')) vars.push(parseVar(p));
  if (p.at('with')) p.fail('unexpected with keyword');
  return { kind: 'Some', text: p.text(token), vars, negated: false, with: [] };
}

defineSyntax('literal', 'some', parseSome);
defineNode('Some', (literal, env) => [env]);
evaluateArgumentsEagerly();

// OPA's rewriteLocalVars drops a query's declarations once checked, so a result lists no expression for them.
afterStages((program) => {
  const kept = program.query.filter((literal) => literal.kind !== 'Some');
  program.query.splice(0, program.query.length, ...kept);
});
