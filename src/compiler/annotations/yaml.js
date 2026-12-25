// L095-annotations: the block structure of a METADATA block's YAML, read as go.yaml.in/yaml/v3 reads it: mappings,
// sequences, plain, quoted and block scalars, flow collections, anchors and the !!str-style tags. A node is
// {t: 'map', entries: [[key, value]]} | {t: 'seq', items} | {t: 'scalar', tag, text, value}, each with its `line`
// (1-based in the block). What yaml.v3 refuses throws a YamlError: OPA reports it as a rego_parse_error, compared by
// its code alone (DESIGN.md "Errors"), so the messages here are only indicative.

import { parseFlow } from './flow.js';
import { doubleQuoted, scalarNode, singleQuoted, YamlError } from './scalar.js';
import { blockScalar } from './block-scalar.js';

export { YamlError };

const KEY_RX = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s\-?:,[\]{}#&*!|>'"%@`][^#]*?|-[^\s#][^#]*?|\?[^\s#][^#]*?|:[^\s#][^#]*?)[ \t]*:(?=[ \t]|$)/;

function stripComment(text) {
  let quote = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      if (i === 0 || /[\s:[{,]/.test(text[i - 1])) quote = c;
    } else if (c === '#' && (i === 0 || /[ \t]/.test(text[i - 1]))) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

class Lines {
  constructor(src) {
    this.rows = src.replace(/\n$/, '').split('\n').map((raw, i) => {
      const indent = raw.length - raw.replace(/^ +/, '').length;
      if (raw[indent] === '\t') throw new YamlError('found character that cannot start any token');
      return { raw, indent, text: stripComment(raw.slice(indent)), line: i + 1 };
    });
    this.pos = 0;
    this.anchors = new Map();
  }

  /** The next row holding content, at or after pos, or null. */
  peek() {
    while (this.pos < this.rows.length && this.rows[this.pos].text === '') this.pos += 1;
    const row = this.pos < this.rows.length ? this.rows[this.pos] : null;
    return row === null || (row.indent === 0 && row.text === '...') ? null : row;
  }
}

const isSeqItem = (text) => text === '-' || text.startsWith('- ') || text.startsWith('-\t');

/** The document of the YAML text `src`: a node, or null when it holds none. */
export function parseYaml(src) {
  const ls = new Lines(src);
  const first = ls.peek();
  if (first !== null && first.indent === 0 && /^---(\s|$)/.test(first.text)) {
    first.text = first.text.slice(3).trim();
    if (first.text === '') ls.pos += 1;
  }
  const doc = parseBlock(ls, 0);
  const rest = ls.peek();
  if (rest !== null) throw new YamlError("did not find expected <document start>");
  return doc;
}

function parseBlock(ls, minIndent) {
  const row = ls.peek();
  if (row === null || row.indent < minIndent) return null;
  if (isSeqItem(row.text)) return parseSeq(ls, row.indent);
  if (KEY_RX.test(row.text)) return parseMap(ls, row.indent);
  ls.pos += 1;
  return valueOf(ls, row.text, row, row.indent - 1, false);
}

function keyNode(raw, line) {
  const t = raw.trim();
  if (t.startsWith('"')) return scalarNode(doubleQuoted(t, 0).text, line, true);
  if (t.startsWith("'")) return scalarNode(singleQuoted(t, 0).text, line, true);
  if (t.startsWith('[') || t.startsWith('{')) return parseFlow(t, 0, line).node;
  return scalarNode(t, line, false);
}

const keyId = (k) => (k.t === 'scalar' ? `${k.tag}\0${k.text}` : null);

function parseMap(ls, indent) {
  const entries = [];
  const seen = new Set();
  const line = ls.peek().line;
  for (let row = ls.peek(); row !== null && row.indent >= indent; row = ls.peek()) {
    if (row.indent > indent) throw new YamlError('mapping values are not allowed in this context');
    const m = KEY_RX.exec(row.text);
    if (m === null) throw new YamlError("could not find expected ':'");
    const key = keyNode(m[0].replace(/[ \t]*:$/, ''), row.line);
    const id = keyId(key);
    if (id !== null && seen.has(id)) throw new YamlError(`mapping key "${key.text}" already defined`);
    seen.add(id);
    ls.pos += 1;
    entries.push([key, valueOf(ls, row.text.slice(m[0].length).trim(), row, indent, true)]);
  }
  return { t: 'map', entries, line };
}

function parseSeq(ls, indent) {
  const items = [];
  const line = ls.peek().line;
  for (let row = ls.peek(); row !== null && row.indent >= indent; row = ls.peek()) {
    if (row.indent > indent || !isSeqItem(row.text)) throw new YamlError("did not find expected '-' indicator");
    const rest = row.text.slice(1).replace(/^[ \t]+/, '');
    if (rest !== '' && (isSeqItem(rest) || KEY_RX.test(rest))) {
      const offset = row.text.length - rest.length;
      Object.assign(row, { indent: row.indent + offset, text: rest });
      items.push(isSeqItem(rest) ? parseSeq(ls, row.indent) : parseMap(ls, row.indent));
    } else {
      ls.pos += 1;
      items.push(valueOf(ls, rest, row, indent, false));
    }
  }
  return { t: 'seq', items, line };
}

// The properties before a node: an anchor (&a), a tag (!!str, !x). {anchor, tag, rest}.
function properties(text) {
  let rest = text;
  let anchor = null;
  let tag = null;
  for (let m = /^([&!])(\S*)(?:[ \t]+|$)/.exec(rest); m !== null; m = /^([&!])(\S*)(?:[ \t]+|$)/.exec(rest)) {
    if (m[1] === '&') anchor = m[2];
    else tag = `!${m[2]}`;
    rest = rest.slice(m[0].length);
  }
  return { anchor, tag, rest };
}

// The value after a key or a dash: `text` the rest of its row, `indent` the indent of its key or dash. `inMap`
// lets a sequence sit at the key's own indent (`k:` then `- a`).
function valueOf(ls, text, row, indent, inMap) {
  const { anchor, tag, rest } = properties(text);
  let node = nodeOf(ls, rest, row, indent, inMap);
  if (tag === '!!str' && node.t === 'scalar') node = scalarNode(node.text, node.line, true);
  else if (tag !== null && tag !== '' && !['!!map', '!!seq', '!!int', '!!float', '!!bool', '!!null', '!!timestamp'].includes(tag)) {
    throw new YamlError(`unknown tag ${tag}`);
  }
  if (anchor !== null) ls.anchors.set(anchor, node);
  return node;
}

function nodeOf(ls, text, row, indent, inMap) {
  if (text === '') return nestedNode(ls, row, indent, inMap);
  if (text.startsWith('*')) {
    const node = ls.anchors.get(text.slice(1));
    if (node === undefined) throw new YamlError(`unknown anchor '${text.slice(1)}' referenced`);
    return node;
  }
  if (text[0] === '|' || text[0] === '>') return blockScalar(ls, text, row, indent);
  if (text[0] === '"' || text[0] === "'" || text[0] === '[' || text[0] === '{') return spanning(ls, text, row, indent);
  if (/^[@`%]/.test(text) || isSeqItem(text)) throw new YamlError('found character that cannot start any token');
  return plainScalar(ls, text, row, indent);
}

function nestedNode(ls, row, indent, inMap) {
  const next = ls.peek();
  if (next !== null && inMap && next.indent === indent && isSeqItem(next.text)) return parseSeq(ls, indent);
  const node = parseBlock(ls, indent + 1);
  return node ?? scalarNode('', row.line, false);
}

// A quoted scalar or a flow collection, which may run over the rows below its own.
function spanning(ls, text, row, indent) {
  let src = text;
  for (;;) {
    try {
      const r = text[0] === '"' ? doubleQuoted(src, 0) : text[0] === "'" ? singleQuoted(src, 0) : parseFlow(src, 0, row.line);
      const tail = src.slice(r.end).trim();
      if (tail !== '' && !tail.startsWith('#')) throw new YamlError('did not find expected key');
      return r.node ?? scalarNode(r.text, row.line, true);
    } catch (err) {
      const next = ls.rows[ls.pos];
      if (!(err instanceof YamlError) || !/end of stream|expected ','/.test(err.message) || next === undefined || (next.text !== '' && next.indent <= indent)) throw err;
      src += `\n${next.raw.trim()}`;
      ls.pos += 1;
    }
  }
}

function plainScalar(ls, text, row, indent) {
  if (/:[ \t]|:$/.test(text)) throw new YamlError('mapping values are not allowed in this context');
  let out = text;
  let breaks = 0;
  while (ls.pos < ls.rows.length) {
    const next = ls.rows[ls.pos];
    if (next.raw.trimStart().startsWith('#')) break;
    if (next.text === '') {
      breaks += 1;
      ls.pos += 1;
      continue;
    }
    if (next.indent <= indent) break;
    if (/:[ \t]|:$/.test(next.text)) throw new YamlError('mapping values are not allowed in this context');
    out += breaks === 0 ? ` ${next.text}` : '\n'.repeat(breaks) + next.text;
    breaks = 0;
    ls.pos += 1;
  }
  return scalarNode(out, row.line, false);
}
