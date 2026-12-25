// L096-metadata: the annotation set of a compiled program, as OPA v1.23.0's AnnotationSet holds it, and the two
// answers of a rule: its metadata rule (the first rule-scoped annotation attached to it, or {}) and its chain (its
// rule-scoped annotations, nearest first, or its path alone; then its document's, its package's and its ancestors'
// subpackages annotations, nearest first), each link {path, annotations} with `data` left out of the path.

import { moduleAnnotationsOf } from '../../core/annotations.js';
import { arrayOf, EMPTY_OBJECT, objectOf } from '../../core/value.js';
import { annotationValue } from './values.js';

const segValue = (s) => (typeof s.value === 'object' && s.value !== null ? s.value : s.value);

const packagePath = (mod) => ['data', ...mod.package.path.map(segValue)];

// The path of a rule: its package's path and the ground prefix of its ref.
function rulePath(mod, rule) {
  const out = [...packagePath(mod), rule.ref.head.name];
  for (const s of rule.ref.path) {
    if (s.kind !== 'Scalar') break;
    out.push(segValue(s));
  }
  return out;
}

const keyOfPath = (p) => JSON.stringify(p.map((x) => (typeof x === 'object' && x !== null ? `#${x.text}` : x)));

/** The annotation set of the program's modules. */
export function annotationSet(modules) {
  const set = { byRule: new Map(), byPackage: new Map(), byPath: new Map(), modules };
  modules.forEach((mod) => {
    for (const a of moduleAnnotationsOf(mod)) add(set, mod, a);
  });
  return set;
}

function add(set, mod, a) {
  const node = a.node?.node;
  if (a.scope === 'rule' && a.node?.kind === 'rule') {
    if (!set.byRule.has(node)) set.byRule.set(node, []);
    set.byRule.get(node).push(a);
  } else if (a.scope === 'package' && a.node?.kind === 'package') {
    const k = keyOfPath(packagePath(mod));
    if (!set.byPackage.has(k)) set.byPackage.set(k, a);
  } else if (a.scope === 'document' && a.node?.kind === 'rule') {
    const k = keyOfPath(rulePath(mod, node));
    if (!set.byPath.has(k)) set.byPath.set(k, a);
  } else if (a.scope === 'subpackages' && a.node?.kind === 'package') {
    const k = keyOfPath(packagePath(mod));
    if (!set.byPath.has(k)) set.byPath.set(k, a);
  }
}

const link = (path, a) => objectOf(a === null ? [['path', arrayOf(path.slice(1))]] : [['path', arrayOf(path.slice(1))], ['annotations', annotationValue(a)]]);

const byRow = (a, b) => a.module - b.module || a.row - b.row;

/** The value of rego.metadata.rule() in `rule` (of module `mod`). */
export function metadataRule(set, rule) {
  const own = set.byRule.get(rule) ?? [];
  return own.length === 0 ? EMPTY_OBJECT : annotationValue([...own].sort(byRow)[0]);
}

/** The value of rego.metadata.chain() in `rule` (of module `mod`). */
export function metadataChain(set, mod, rule) {
  const links = [];
  const own = [...(set.byRule.get(rule) ?? [])].sort((a, b) => -byRow(a, b));
  if (own.length > 0) for (const a of own) links.push(link(rulePath(mod, a.node.node), a));
  else links.push(link(rulePath(mod, rule), null));
  const path = rulePath(mod, rule);
  const doc = set.byPath.get(keyOfPath(path));
  if (doc !== undefined) links.push(link(path, doc));
  const pkg = packagePath(mod);
  const pa = set.byPackage.get(keyOfPath(pkg));
  if (pa !== undefined) links.push(link(pkg, pa));
  for (let n = pkg.length; n >= 1; n -= 1) {
    const sub = set.byPath.get(keyOfPath(pkg.slice(0, n)));
    if (sub !== undefined) links.push(link(targetPath(set, sub), sub));
  }
  return arrayOf(links);
}

// The path an annotation targets: its package's, or its rule's.
function targetPath(set, a) {
  const mod = set.modules[a.module];
  return a.node.kind === 'package' ? packagePath(mod) : rulePath(mod, a.node.node);
}
