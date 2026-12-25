// L095-annotations: YAML scalars as go.yaml.in/yaml/v3 resolves them (the library OPA v1.23.0 reads METADATA blocks
// with): quoted strings with their escapes, and the tag of a plain scalar (null, bool, int, float, timestamp, str).

export class YamlError extends Error {}

const NULLS = new Set(['', '~', 'null', 'Null', 'NULL']);
const TRUES = new Set(['true', 'True', 'TRUE']);
const FALSES = new Set(['false', 'False', 'FALSE']);
const INFS = new Set(['.inf', '.Inf', '.INF', '+.inf', '+.Inf', '+.INF', '-.inf', '-.Inf', '-.INF']);
const NANS = new Set(['.nan', '.NaN', '.NAN']);
const INT_MAX = 2n ** 63n - 1n;
const INT_MIN = -(2n ** 63n);
const INT_RX = /^[-+]?(0b[01_]+|0o?[0-7_]+|0x[0-9a-fA-F_]+|[0-9][0-9_]*)$/;
const FLOAT_RX = /^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/;
const DATE_RX = /^(\d{4})-(\d\d?)-(\d\d?)(?:(?:[Tt]|[ \t]+)(\d\d?):(\d\d):(\d\d)(\.\d*)?[ \t]*(Z|[-+]\d\d?(?::?\d\d)?)?)?$/;

/** A scalar node: {t: 'scalar', tag, text, value, line}. value is the resolved JS value; ints are BigInt. */
export function scalarNode(text, line, quoted) {
  if (quoted) return { t: 'scalar', tag: 'str', text, value: text, line };
  return { t: 'scalar', ...resolvePlain(text), text, line };
}

function intValue(text) {
  const neg = text.startsWith('-');
  let body = text.replace(/^[-+]/, '').replaceAll('_', '');
  if (/^0[0-7]+$/.test(body)) body = `0o${body.slice(1)}`;
  try {
    const v = BigInt(body);
    return neg ? -v : v;
  } catch {
    return null;
  }
}

/** The tag and value yaml.v3 gives a plain scalar. */
export function resolvePlain(text) {
  if (NULLS.has(text)) return { tag: 'null', value: null };
  if (TRUES.has(text)) return { tag: 'bool', value: true };
  if (FALSES.has(text)) return { tag: 'bool', value: false };
  if (INT_RX.test(text)) {
    const v = intValue(text);
    if (v !== null && v >= INT_MIN && v <= INT_MAX) return { tag: 'int', value: v };
  }
  const plain = text.replaceAll('_', '');
  if (FLOAT_RX.test(plain) && Number.isFinite(Number(plain))) return { tag: 'float', value: Number(plain) };
  if (INFS.has(text)) return { tag: 'float', value: text.startsWith('-') ? -Infinity : Infinity };
  if (NANS.has(text)) return { tag: 'float', value: NaN };
  const ts = timestamp(text);
  if (ts !== null) return { tag: 'timestamp', value: ts };
  return { tag: 'str', value: text };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

// A timestamp as Go's time.Time marshals it (RFC 3339, fraction without trailing zeros), or null.
function timestamp(text) {
  const m = DATE_RX.exec(text);
  if (m === null) return null;
  const [, y, mo, d, h, mi, s, frac, zone] = m;
  const date = `${y}-${pad(mo)}-${pad(d)}`;
  if (h === undefined) return `${date}T00:00:00Z`;
  const f = (frac ?? '').replace(/0+$/, '');
  return `${date}T${pad(h)}:${mi}:${s}${f === '.' ? '' : f}${zoneText(zone)}`;
}

function zoneText(zone) {
  if (zone === undefined || zone === 'Z') return 'Z';
  const m = /^([-+])(\d\d?)(?::?(\d\d))?$/.exec(zone);
  const off = `${m[1]}${pad(m[2])}:${m[3] ?? '00'}`;
  return off === '+00:00' || off === '-00:00' ? 'Z' : off;
}

const ESCAPES = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b', ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
const HEX = { x: 2, u: 4, U: 8 };

/** The double-quoted scalar starting at src[i] ('"'): {text, end} where end is past the closing quote. */
export function doubleQuoted(src, i) {
  let out = '';
  let j = i + 1;
  while (j < src.length && src[j] !== '"') {
    if (src[j] === '\\') {
      const r = escapeAt(src, j);
      out += r.text;
      j = r.end;
    } else if (src[j] === '\n') {
      const r = foldBreak(src, j);
      out += r.text;
      j = r.end;
    } else {
      out += src[j];
      j += 1;
    }
  }
  if (j >= src.length) throw new YamlError('found unexpected end of stream');
  return { text: out, end: j + 1 };
}

function escapeAt(src, j) {
  const c = src[j + 1];
  if (c === undefined) throw new YamlError('found unexpected end of stream');
  if (c === '\n') {
    let k = j + 2;
    while (src[k] === ' ' || src[k] === '\t') k += 1;
    return { text: '', end: k };
  }
  if (c in ESCAPES) return { text: ESCAPES[c], end: j + 2 };
  const n = HEX[c];
  if (n === undefined) throw new YamlError('found unknown escape character while parsing a quoted scalar');
  const hex = src.slice(j + 2, j + 2 + n);
  if (hex.length !== n || !/^[0-9a-fA-F]+$/.test(hex)) throw new YamlError('did not find expected hexdecimal number');
  return { text: String.fromCodePoint(parseInt(hex, 16)), end: j + 2 + n };
}

// A line break inside a quoted scalar: one break folds to a space, more keep all but the first.
function foldBreak(src, j) {
  let k = j;
  let breaks = 0;
  while (k < src.length && /[\n \t]/.test(src[k])) {
    if (src[k] === '\n') breaks += 1;
    k += 1;
  }
  const text = breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
  return { text, end: k };
}

/** The single-quoted scalar starting at src[i] ("'"): {text, end}. */
export function singleQuoted(src, i) {
  let out = '';
  let j = i + 1;
  for (;;) {
    if (j >= src.length) throw new YamlError('found unexpected end of stream');
    if (src[j] === "'") {
      if (src[j + 1] !== "'") break;
      out += "'";
      j += 2;
    } else if (src[j] === '\n') {
      const r = foldBreak(src, j);
      out += r.text;
      j = r.end;
    } else {
      out += src[j];
      j += 1;
    }
  }
  return { text: out, end: j + 1 };
}
