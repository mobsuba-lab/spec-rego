// L095-annotations: a module's METADATA blocks, read and attached as OPA v1.23.0's parser does: a block starts at a
// comment in column 1 whose text is METADATA, runs over the comments on the rows right below it in column 1 up to
// the next such comment, and belongs to the first package, import or rule below its first row. Its scope defaults
// by that node (rule, or document for an entrypoint; package), and a scope that does not fit the node is an error.

import { parseYaml, YamlError } from './yaml.js';
import { annotationOf } from './fields.js';

const SCOPES = ['rule', 'document', 'package', 'subpackages'];

// The comment's text after '#', as OPA's Comment.Text holds it.
const bodyOf = (c) => c.text.slice(1);
const isMetadata = (c) => c.col === 1 && bodyOf(c).trim().startsWith('METADATA');

function blocksOf(comments) {
  const blocks = [];
  for (let i = 0; i < comments.length; ) {
    if (!isMetadata(comments[i])) {
      i += 1;
      continue;
    }
    let end = i + 1;
    while (end < comments.length && comments[end].col === 1 && comments[end].line === comments[end - 1].line + 1 && !isMetadata(comments[end])) end += 1;
    blocks.push(comments.slice(i, end));
    i = end;
  }
  return blocks;
}

const newlines = (s, upTo) => (s.slice(0, upTo).match(/\n/g) ?? []).length;

// The rows of the module's package, imports and rules. Rules carry theirs; the package's and imports' are found
// from the module's text, which starts at the package, anchored on a rule or on a comment that lies inside it.
function statementRows(mod) {
  const text = mod.text;
  let base = null;
  let at = 0;
  const imports = mod.imports.map((imp) => {
    const i = text.indexOf(imp.text, at);
    at = i + imp.text.length;
    return i;
  });
  const firstRule = mod.rules[0];
  if (firstRule !== undefined) {
    const i = text.indexOf(firstRule.text, at);
    if (i !== -1) base = firstRule.line - newlines(text, i);
  }
  if (base === null) base = anchorFromComments(mod);
  const stmts = [{ kind: 'package', row: base, node: mod.package }];
  mod.imports.forEach((imp, k) => stmts.push({ kind: 'import', row: base + newlines(text, imports[k]), node: imp }));
  for (const r of mod.rules) stmts.push({ kind: 'rule', row: r.line, node: r });
  return stmts.sort((a, b) => a.row - b.row);
}

function anchorFromComments(mod) {
  for (const c of mod.comments) {
    const i = mod.text.indexOf(c.text);
    if (i !== -1) return c.line - newlines(mod.text, i);
  }
  // A comment standing after the end of the module's last line, past a space, trails that line.
  const lastLine = mod.text.slice(mod.text.lastIndexOf('\n') + 1);
  const trailing = mod.comments.find((c) => c.col >= lastLine.length + 2);
  if (trailing !== undefined) return trailing.line - newlines(mod.text, mod.text.length);
  // Nothing anchors the package's row: the comments before it are taken as the run of rows from the first.
  const cs = mod.comments;
  if (cs.length === 0 || cs[0].line !== 1) return 0;
  let k = 1;
  while (k < cs.length && cs[k].line === cs[k - 1].line + 1) k += 1;
  return cs[k - 1].line + 1;
}

function parseBlock(block) {
  const yaml = block.slice(1).map((c) => `${bodyOf(c).replace(/^ /, '')}\n`).join('');
  if (yaml.trim() === '') throw new YamlError('expected METADATA block, found whitespace');
  return annotationOf(parseYaml(yaml));
}

function defaultScope(a, stmt) {
  if (a.scope !== '' || stmt === null) return;
  if (stmt.kind === 'rule') a.scope = a.entrypoint ? 'document' : 'rule';
  else if (stmt.kind === 'package') a.scope = 'package';
  else a.scope = 'import';
}

function scopeError(a, stmt) {
  if (!SCOPES.includes(a.scope)) {
    return `invalid annotation scope '${a.scope}'. Use one of 'rule', 'document', 'package', or 'subpackages'`;
  }
  const want = a.scope === 'rule' || a.scope === 'document' ? 'rule' : 'package';
  if (stmt === null || stmt.kind !== want) {
    const have = stmt === null ? 'nothing' : stmt.kind;
    return `annotation scope '${a.scope}' must be applied to ${want} (have ${have})`;
  }
  if (a.entrypoint && a.scope !== 'document' && a.scope !== 'package') {
    return `annotation entrypoint applied to non-document or package scope '${a.scope}'`;
  }
  return null;
}

/**
 * The annotations of module `mod` (index `index`): {annotations, errors}. Each annotation is its fields with
 * `row` (its METADATA comment's row), `module` and `node` (the statement it is attached to, {kind, row, node}).
 * `errors` are the parse errors' messages, in source order; with any, the annotations are not attached.
 */
export function moduleAnnotations(mod, index) {
  const blocks = blocksOf(mod.comments ?? []);
  if (blocks.length === 0) return { annotations: [], errors: [] };
  const annotations = [];
  const errors = [];
  for (const block of blocks) {
    try {
      annotations.push({ ...parseBlock(block), row: block[0].line, module: index, node: null });
    } catch (err) {
      if (!(err instanceof YamlError)) throw err;
      errors.push(`yaml: ${err.message}`);
    }
  }
  if (errors.length > 0) return { annotations: [], errors };
  const stmts = statementRows(mod);
  for (const a of annotations) {
    a.node = stmts.find((s) => s.row > a.row) ?? null;
    defaultScope(a, a.node);
    const err = scopeError(a, a.node);
    if (err !== null) errors.push(err);
  }
  return { annotations, errors };
}
