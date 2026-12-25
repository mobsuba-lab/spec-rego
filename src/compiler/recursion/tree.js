// L033-recursion: the rule tree as OPA's compiler holds it for the graph: each rule at the ground prefix of its ref
// (the package's path, the rule's name and the head's constant segments), modules in file-name order, and
// GetRulesDynamicWithOpts, the rules a ref may read.

import { compare, keyOf } from '../../core/value.js';
import { itemOf, refText, valueItem } from './terms.js';

const DATA = { kind: 'Var', name: 'data' };

/** The modules in OPA's order: by file name module-<i>.rego, so module-10.rego comes before module-2.rego. */
export function modulesInOrder(modules) {
  return modules.map((mod, i) => ({ mod, name: `module-${i}.rego` }))
    .sort((a, b) => (a.name < b.name ? -1 : Number(a.name > b.name)));
}

/** The facts of a rule the graph reads: its full ref as items, its package's length (with `data`), its place. */
function ruleInfo(rule, mod, order, fileOrder) {
  const pkg = [{ term: DATA, constant: false }, ...mod.package.path.map(itemOf)];
  const name = valueItem(rule.ref.head.name);
  const ref = [...pkg, name, ...rule.ref.path.map(itemOf)];
  return { rule, mod, ref, lenPkg: pkg.length, order, fileOrder, text: refText(ref) };
}

const node = (key) => ({ key, children: new Map(), values: [] });

/** The rule tree of `ordered` (modulesInOrder) and the info of every rule, else clauses included. */
export function buildTree(ordered) {
  const root = node(null);
  const infos = new Map();
  let order = 0;
  for (const [fileOrder, { mod }] of ordered.entries()) {
    for (const rule of mod.rules) {
      for (let r = rule; r !== null && r !== undefined; r = r.else) {
        infos.set(r, ruleInfo(r, mod, order++, fileOrder));
        if (r === rule) insert(root, infos.get(r));
      }
    }
  }
  return { root, infos };
}

function insert(root, info) {
  let at = root;
  for (const item of info.ref.slice(1)) {
    if (!item.constant) break;
    const k = keyOf(item.value);
    if (!at.children.has(k)) at.children.set(k, node(item.value));
    at = at.children.get(k);
  }
  at.values.push(info.rule);
}

/** The children of a node in OPA's order (Value.Compare of their keys). */
export const sortedChildren = (n) => [...n.children.values()].sort((a, b) => compare(a.key, b.key));

/** Calls `f` on `n` and every node under it, children in key order. */
export function depthFirst(n, f) {
  f(n);
  for (const child of sortedChildren(n)) depthFirst(child, f);
}

// refsMayIntersect: from position i on, no two constant terms differ.
function mayIntersect(a, b, i) {
  for (let j = i; j < a.length && j < b.length; j++) {
    if (a[j].constant && b[j].constant && compare(a[j].value, b[j].value) !== 0) return false;
  }
  return true;
}

/** The rules the ref (items, head `data`) may read: GetRulesDynamicWithOpts. */
export function rulesOf(tree, ref) {
  const out = new Set();
  const add = (rules, i) => {
    for (const r of rules) if (mayIntersect(tree.infos.get(r).ref, ref, i)) out.add(r);
  };
  const walkFrom = (n, i) => {
    if (i >= ref.length) {
      depthFirst(n, (d) => d.values.forEach((r) => out.add(r)));
      return;
    }
    const next = ref[i].constant ? [n.children.get(keyOf(ref[i].value))].filter(Boolean) : [...n.children.values()];
    for (const child of next) {
      if (child.values.length > 0) add(child.values, i + 1);
      walkFrom(child, i + 1);
    }
  };
  walkFrom(tree.root, 1);
  return [...out];
}
