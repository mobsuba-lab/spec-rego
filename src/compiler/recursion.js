// L033-recursion: Recursion: rules and functions that depend on themselves, rego_recursion_error (DESIGN.md
// "Leaves"). The `recursion` stage ports OPA v1.23.0's checkRecursion over its rule dependency graph: each rule of
// the rule tree, depth first and its else clauses with it, that a path of the graph leads back to is reported,
// "is recursive" when a path of static edges does, "may be recursive" with the cause when only a path through a
// ref's variable term does. The `modules` stage's own reduced recursion check gives way to this stage.

import { onStageError } from '../core/compile.js';
import { CODES, RegoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { dynamicCause } from './recursion/cause.js';
import { buildGraph, causeOf, edgesOf } from './recursion/graph.js';
import { buildTree, depthFirst, modulesInOrder } from './recursion/tree.js';

// util.DFSPath: a path from `a` back to `a`, following `edges`; empty when there is none.
function cyclePath(a, edges) {
  const visited = new Set();
  const dfs = (u) => {
    if (visited.has(u)) return null;
    visited.add(u);
    for (const v of edges(u)) {
      if (v === a) return [a, u];
      const p = dfs(v);
      if (p !== null) return [...p, u];
    }
    return null;
  };
  const p = dfs(a);
  return p === null ? [] : p.reverse();
}

function hasCycle(g) {
  const state = new Map();
  const visit = (u) => {
    if (state.get(u) === 1) return true;
    if (state.get(u) === 2) return false;
    state.set(u, 1);
    if (edgesOf(g, u).some(visit)) return true;
    state.set(u, 2);
    return false;
  };
  return g.nodes.some(visit);
}

function selfPathError(g, infos, rule) {
  let path = cyclePath(rule, (u) => edgesOf(g, u));
  if (path.length === 0) return null;
  const isStatic = (p) => p.every((x, i) => i === 0 || causeOf(g, p[i - 1], x) === null);
  let kind = 'is recursive';
  let cause = '';
  if (!isStatic(path)) {
    const sp = cyclePath(rule, (u) => edgesOf(g, u).filter((v) => causeOf(g, u, v) === null));
    if (sp.length > 0) path = sp;
    else {
      kind = 'may be recursive';
      cause = dynamicCause(g, infos, path);
    }
  }
  const text = path.map((x) => infos.get(x).text).join(' -> ');
  return { code: CODES.recursion, message: `rule ${infos.get(rule).text} ${kind}: ${text}${cause}` };
}

// A rule's place for sorting: its module's place in file-name order, then its line.
const placeOf = (info) => info.fileOrder * 1e9 + (info.rule.line ?? 0) * 1e3;

/** The `recursion` stage: every rule on a cycle of the dependency graph, as OPA reports it. */
export function checkRecursion(program) {
  const tree = buildTree(modulesInOrder(program.modules));
  const g = buildGraph(tree);
  if (!hasCycle(g)) return;
  const errors = [];
  depthFirst(tree.root, (n) => {
    for (const rule of n.values) {
      for (let r = rule; r !== null && r !== undefined; r = r.else) {
        const e = selfPathError(g, tree.infos, r);
        if (e !== null) errors.push({ ...e, at: placeOf(tree.infos.get(r)) });
      }
    }
  });
  if (errors.length === 0) return;
  // OPA's errors come sorted by location (file, row), then by text.
  errors.sort((a, b) => a.at - b.at || (a.message < b.message ? -1 : Number(a.message > b.message)));
  throw new RegoError(errors.map(({ code, message }) => ({ code, message })));
}

defineStage('recursion', checkRecursion);

// The `modules` stage checks recursion in a reduced form of its own; with this stage landed, that check gives way.
onStageError((stage, error) => stage === 'modules' && error?.code === CODES.recursion);
