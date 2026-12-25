// L095-annotations: a METADATA block's YAML document turned into its annotation, as OPA v1.23.0's metadataParser
// does: yaml.v3 decodes it into the rawAnnotation struct (scope, title, description, entrypoint, organizations,
// related_resources, authors, schemas, custom, labels; other keys ignored), then authors, related resources and
// schemas are read. Anything refused throws a YamlError, a rego_parse_error.

import { YamlError } from './scalar.js';

const OLD_TRUE = new Set(['y', 'Y', 'yes', 'Yes', 'YES', 'on', 'On', 'ON']);
const OLD_FALSE = new Set(['n', 'N', 'no', 'No', 'NO', 'off', 'Off', 'OFF']);

const isNull = (n) => n.t === 'scalar' && n.tag === 'null';
const typeName = (n) => (n.t === 'scalar' ? `!!${n.tag}` : `!!${n.t}`);
const refuse = (n, into) => {
  throw new YamlError(`cannot unmarshal ${typeName(n)} into ${into}`);
};

function asString(n) {
  if (n.t !== 'scalar') return refuse(n, 'string');
  if (n.tag === 'null') return '';
  return n.tag === 'str' ? n.value : n.text;
}

function asBool(n) {
  if (isNull(n)) return false;
  if (n.t === 'scalar' && n.tag === 'bool') return n.value;
  if (n.t === 'scalar' && n.tag === 'str' && OLD_TRUE.has(n.value)) return true;
  if (n.t === 'scalar' && n.tag === 'str' && OLD_FALSE.has(n.value)) return false;
  return refuse(n, 'bool');
}

function asList(n, into) {
  if (isNull(n)) return [];
  if (n.t !== 'seq') return refuse(n, into);
  return n.items;
}

const keyText = (k) => {
  if (k.t !== 'scalar') return refuse(k, 'string');
  return k.tag === 'str' ? k.value : k.text;
};

/** The plain value of a node: objects (Map of string keys), arrays, strings, numbers, booleans, null. */
export function plainValue(n) {
  if (n.t === 'seq') return n.items.map(plainValue);
  if (n.t === 'map') return new Map(n.entries.filter(([k]) => !isNull(k)).map(([k, v]) => [keyText(k), plainValue(v)]));
  return n.tag === 'str' || n.tag === 'timestamp' ? n.value : n.value;
}

function asMap(n, into) {
  if (isNull(n)) return null;
  if (n.t !== 'map') return refuse(n, into);
  return plainValue(n);
}

function parseAuthor(v) {
  if (typeof v === 'string') {
    const parts = v.split(/\s+/).filter((p) => p !== '');
    if (parts.length === 0) throw new YamlError('author is an empty string');
    const last = parts[parts.length - 1];
    if (last.length >= 2 && last.startsWith('<') && last.endsWith('>')) {
      return { name: parts.slice(0, -1).join(' '), email: last.slice(1, -1) };
    }
    return { name: parts.join(' '), email: '' };
  }
  if (v instanceof Map) {
    const name = typeof v.get('name') === 'string' ? v.get('name').trim() : '';
    const email = typeof v.get('email') === 'string' ? v.get('email').trim() : '';
    if (name !== '' || email !== '') return { name, email };
    throw new YamlError("'name' and/or 'email' values required in object");
  }
  throw new YamlError('invalid value type, must be string or map');
}

// A URL as Go's url.Parse then String give it back: the scheme lower-cased, spaces escaped.
function urlText(s) {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(s);
  const out = m === null ? s : m[1].toLowerCase() + s.slice(m[1].length);
  return out.replaceAll(' ', '%20');
}

function parseRelated(v) {
  if (typeof v === 'string') {
    if (v === '') throw new YamlError('ref URL may not be empty string');
    return { ref: urlText(v), description: '' };
  }
  if (v instanceof Map) {
    const ref = typeof v.get('ref') === 'string' ? v.get('ref').trim() : '';
    const description = typeof v.get('description') === 'string' ? v.get('description').trim() : '';
    if (ref === '') throw new YamlError("'ref' value required in object");
    return { ref: urlText(ref), description };
  }
  throw new YamlError('invalid value type, must be string or map');
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

// A document reference as OPA's ParseRef reads one: a variable, then .name or ["string"] segments.
export function parseRefText(s) {
  const t = s.trim();
  const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(t);
  if (m === null) return null;
  const out = [m[1]];
  let rest = t.slice(m[1].length);
  while (rest !== '') {
    const dot = /^\.([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
    const br = /^\["((?:[^"\\]|\\.)*)"\]/.exec(rest);
    if (dot !== null) out.push(dot[1]);
    else if (br !== null) out.push(JSON.parse(`"${br[1]}"`));
    else return null;
    rest = rest.slice((dot ?? br)[0].length);
  }
  return out.every((x, i) => i > 0 || IDENT.test(x)) ? out : null;
}

function parseSchema(item) {
  if (isNull(item)) throw new YamlError('invalid document reference');
  if (item.t !== 'map') refuse(item, 'map[string]interface {}');
  const [k, v] = item.entries[0] ?? [null, null];
  const path = k === null ? null : parseRefText(keyText(k));
  if (path === null || !['input', 'data'].includes(path[0])) throw new YamlError('invalid document reference');
  if (v.t === 'map') return { path, definition: plainValue(v) };
  if (v.t === 'scalar' && v.tag === 'str') {
    const ref = parseRefText(v.value);
    if (ref === null || ref[0] !== 'schema') throw new YamlError('invalid schema reference');
    return { path, schema: ref };
  }
  throw new YamlError(`invalid schema declaration for path "${keyText(k)}"`);
}

const READERS = {
  scope: (n, a) => (a.scope = asString(n)),
  title: (n, a) => (a.title = asString(n)),
  description: (n, a) => (a.description = asString(n)),
  entrypoint: (n, a) => (a.entrypoint = asBool(n)),
  organizations: (n, a) => (a.organizations = asList(n, '[]string').filter((x) => !isNull(x)).map(asString)),
  related_resources: (n, a) => (a.related_resources = asList(n, '[]interface {}').map((x) => parseRelated(isNull(x) ? null : plainValue(x)))),
  authors: (n, a) => (a.authors = asList(n, '[]interface {}').map((x) => parseAuthor(isNull(x) ? null : plainValue(x)))),
  schemas: (n, a) => (a.schemas = asList(n, '[]map[string]interface {}').map(parseSchema)),
  custom: (n, a) => (a.custom = asMap(n, 'map[string]interface {}')),
  labels: (n, a) => (a.labels = asMap(n, 'map[string]interface {}')),
  compile: (n) => asMap(n, 'map[string]interface {}'),
};

/** The annotation of a METADATA block's document `doc` (a YAML node, or null for none). */
export function annotationOf(doc) {
  if (doc === null || isNull(doc)) return emptyAnnotation();
  if (doc.t !== 'map') refuse(doc, 'ast.rawAnnotation');
  const a = emptyAnnotation();
  for (const [k, v] of doc.entries) {
    const read = k.t === 'scalar' ? READERS[keyText(k)] : undefined;
    if (read !== undefined) read(v, a);
  }
  return a;
}

function emptyAnnotation() {
  return { scope: '', title: '', description: '', entrypoint: false, organizations: [], related_resources: [], authors: [], schemas: [], custom: null, labels: null };
}
