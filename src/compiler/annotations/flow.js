// L095-annotations: YAML flow collections ([a, b], {k: v}) and the scalars inside them, as yaml.v3 reads them.

import { doubleQuoted, scalarNode, singleQuoted, YamlError } from './scalar.js';

const FLOW_END = new Set([',', ']', '}']);

function skipSpace(src, i) {
  let j = i;
  for (;;) {
    while (j < src.length && /[ \t\n]/.test(src[j])) j += 1;
    if (src[j] !== '#' || (j > 0 && !/[ \t\n]/.test(src[j - 1]))) return j;
    while (j < src.length && src[j] !== '\n') j += 1;
  }
}

/** The flow node starting at src[i] ('[' or '{'): {node, end}. `line` is its line, for the nodes. */
export function parseFlow(src, i, line) {
  return src[i] === '[' ? flowSeq(src, i, line) : flowMap(src, i, line);
}

function flowSeq(src, i, line) {
  const items = [];
  let j = skipSpace(src, i + 1);
  while (src[j] !== ']') {
    if (j >= src.length) throw new YamlError("did not find expected ',' or ']'");
    const key = flowValue(src, j, line, true);
    j = skipSpace(src, key.end);
    if (src[j] === ':') {
      const val = flowPairValue(src, j + 1, line);
      items.push({ t: 'map', entries: [[key.node, val.node]], line });
      j = val.end;
    } else {
      items.push(key.node);
    }
    j = afterItem(src, j, ']');
  }
  return { node: { t: 'seq', items, line }, end: j + 1 };
}

function flowMap(src, i, line) {
  const entries = [];
  let j = skipSpace(src, i + 1);
  while (src[j] !== '}') {
    if (j >= src.length) throw new YamlError("did not find expected ',' or '}'");
    const key = flowValue(src, j, line, true);
    j = skipSpace(src, key.end);
    let value = scalarNode('', line, false);
    if (src[j] === ':') {
      const val = flowPairValue(src, j + 1, line);
      value = val.node;
      j = val.end;
    }
    entries.push([key.node, value]);
    j = afterItem(src, j, '}');
  }
  return { node: { t: 'map', entries, line }, end: j + 1 };
}

function flowPairValue(src, i, line) {
  const j = skipSpace(src, i);
  if (FLOW_END.has(src[j])) return { node: scalarNode('', line, false), end: j };
  return flowValue(src, j, line, false);
}

function afterItem(src, i, close) {
  const j = skipSpace(src, i);
  if (src[j] === ',') return skipSpace(src, j + 1);
  if (src[j] !== close) throw new YamlError(`did not find expected ',' or '${close}'`);
  return j;
}

function flowValue(src, i, line, asKey) {
  const c = src[i];
  if (c === '[' || c === '{') return parseFlow(src, i, line);
  if (c === '"' || c === "'") {
    const q = c === '"' ? doubleQuoted(src, i) : singleQuoted(src, i);
    return { node: scalarNode(q.text, line, true), end: q.end };
  }
  if (c === '&' || c === '*' || c === '!' || c === '?' || c === '@' || c === '`') {
    throw new YamlError('found character that cannot start any token');
  }
  let j = i;
  while (j < src.length && !FLOW_END.has(src[j]) && !isColonBreak(src, j, asKey) && !isComment(src, j)) j += 1;
  const text = src.slice(i, j).replace(/\s+/g, ' ').trim();
  return { node: scalarNode(text, line, false), end: j };
}

function isColonBreak(src, j, asKey) {
  return asKey && src[j] === ':' && (j + 1 >= src.length || /[ \t\n,\]}[{]/.test(src[j + 1]));
}

function isComment(src, j) {
  return src[j] === '#' && j > 0 && /[ \t\n]/.test(src[j - 1]);
}
