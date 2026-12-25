// L095-annotations: annotations as OPA v1.23.0 hands them to rules (attachRuleAnnotations) and checks them across
// modules (BuildAnnotationSet): a rule gets, in module order, the document annotations of its path and the rule
// annotations above it of that path that no rule before it has taken; a package or document (or subpackages)
// annotation given twice for one path is `<scope> annotation redeclared: <file>:<row>` of the first one.

import { CODES } from '../../core/errors.js';
import { moduleAnnotationsOf, setRuleAnnotations } from '../../core/annotations.js';

const segOf = (s) => (typeof s.value === 'object' && s.value !== null ? `#${s.value.text}` : s.value);

// The path of a rule as a key: its package's path, its name and the ground segments after it.
function groundKey(pkg, rule) {
  const segs = [...pkg.path.map(segOf), rule.ref.head.name];
  for (const s of rule.ref.path) {
    if (s.kind !== 'Scalar') break;
    segs.push(segOf(s));
  }
  return JSON.stringify(segs);
}

const packageKey = (pkg) => JSON.stringify(pkg.path.map(segOf));

/** The target path of an annotation in a module of package `pkg`, as a key, or null when it has none. */
export function targetKey(pkg, a) {
  if (a.node === null) return null;
  if (a.node.kind === 'package') return packageKey(pkg);
  return a.node.kind === 'rule' ? groundKey(pkg, a.node.node) : null;
}

/** Records the annotations of every rule of `mod` from the module's `annotations`. */
export function attachRuleAnnotations(mod, annotations) {
  for (const rule of mod.rules) setRuleAnnotations(rule, []);
  const groups = new Map();
  annotations.forEach((a, i) => {
    const k = a.scope === 'document' || a.scope === 'rule' ? targetKey(mod.package, a) : null;
    if (k === null) return;
    if (!groups.has(k)) groups.set(k, { doc: [], byRow: [], next: 0, pending: [] });
    const g = groups.get(k);
    if (a.scope === 'document') g.doc.push(i);
    else g.byRow.push({ idx: i, at: 2 * a.row + 1 });
  });
  for (const g of groups.values()) g.byRow.sort((x, y) => x.at - y.at);
  for (const rule of mod.rules) {
    const g = groups.get(groundKey(mod.package, rule));
    if (g === undefined) continue;
    for (; g.next < g.byRow.length && g.byRow[g.next].at <= 2 * rule.line; g.next += 1) {
      g.pending.push(g.byRow[g.next].idx);
      g.pending.sort((x, y) => x - y);
    }
    setRuleAnnotations(rule, [...g.doc, ...g.pending].sort((x, y) => x - y).map((i) => annotations[i]));
    if (g.pending.length > 0) g.pending.pop();
  }
}

const fileName = (a) => `module-${a.module}.rego`;

/** The redeclared-annotation errors of the modules, in OPA's order (modules by file name). */
export function redeclared(modules) {
  const order = modules.map((m, i) => i).sort((a, b) => (`module-${a}.rego` < `module-${b}.rego` ? -1 : 1));
  const byPackage = new Map();
  const byPath = new Map();
  const errors = [];
  for (const i of order) {
    for (const a of moduleAnnotationsOf(modules[i])) {
      const seen = a.scope === 'package' ? byPackage : a.scope === 'document' || a.scope === 'subpackages' ? byPath : null;
      const k = seen === null ? null : targetKey(modules[i].package, a);
      if (k === null) continue;
      const first = seen.get(k);
      if (first !== undefined) errors.push({ code: CODES.type, message: `${a.scope} annotation redeclared: ${fileName(first)}:${first.row}` });
      else seen.set(k, a);
    }
  }
  return errors;
}
