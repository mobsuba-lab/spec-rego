// L095-annotations: YAML block scalars, literal (|) and folded (>), with their chomping (-, +) and indentation
// indicators, as yaml.v3 reads them.

import { scalarNode, YamlError } from './scalar.js';

const HEADER_RX = /^([|>])(?:([1-9])([-+])?|([-+])([1-9])?)?[ \t]*$/;

function header(text) {
  const m = HEADER_RX.exec(text);
  if (m === null) throw new YamlError('did not find expected comment or line break');
  return { folded: m[1] === '>', indicator: Number(m[2] ?? m[5] ?? 0), chomp: m[3] ?? m[4] ?? '' };
}

// The rows of the scalar: every row after `row` that is blank or indented past `indent`. {lines, width}.
function contentRows(ls, indent, indicator) {
  const rows = [];
  let width = indicator > 0 ? indent + indicator : -1;
  while (ls.pos < ls.rows.length) {
    const r = ls.rows[ls.pos];
    const blank = r.raw.trim() === '';
    if (!blank && width === -1) width = r.indent;
    if (!blank && (r.indent <= indent || r.indent < width)) break;
    rows.push(r);
    ls.pos += 1;
  }
  if (width <= indent) width = indent + 1;
  return { rows, width };
}

function fold(lines) {
  let out = '';
  let prevMore = true;
  let pendingBreaks = 0;
  for (const l of lines) {
    if (l === '') {
      pendingBreaks += 1;
      continue;
    }
    const more = /^[ \t]/.test(l);
    if (out === '' && pendingBreaks === 0) out = l;
    else if (pendingBreaks === 0) out += prevMore || more ? `\n${l}` : ` ${l}`;
    else out += '\n'.repeat(prevMore || more ? pendingBreaks + 1 : pendingBreaks) + l;
    if (out === l && pendingBreaks > 0) out = '\n'.repeat(pendingBreaks) + l;
    pendingBreaks = 0;
    prevMore = more;
  }
  return { body: out, trailing: pendingBreaks };
}

/** The block scalar whose header `text` ends `row`; `indent` is the indent of its key or dash. */
export function blockScalar(ls, text, row, indent) {
  const h = header(text);
  const { rows, width } = contentRows(ls, indent, h.indicator);
  let lines = rows.map((r) => (r.raw.trim() === '' ? '' : r.raw.slice(width)));
  let trailing = 0;
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines = lines.slice(0, -1);
    trailing += 1;
  }
  let body;
  if (h.folded) {
    const f = fold(lines);
    body = f.body;
  } else {
    body = lines.join('\n');
  }
  if (body === '') return scalarNode(h.chomp === '+' ? '\n'.repeat(trailing) : '', row.line, true);
  if (h.chomp === '-') return scalarNode(body, row.line, true);
  if (h.chomp === '+') return scalarNode(`${body}\n${'\n'.repeat(trailing)}`, row.line, true);
  return scalarNode(`${body}\n`, row.line, true);
}
