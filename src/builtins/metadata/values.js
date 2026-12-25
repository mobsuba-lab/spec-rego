// L096-metadata: an annotation as the Rego object OPA v1.23.0's Annotations.toTerm makes of it: scope, title,
// entrypoint (when true), description, organizations, related_resources, authors, schemas, custom and labels, each
// only when it holds something; YAML numbers as yaml.v3 hands them over (integers exact, other numbers as Go's
// shortest %g text), timestamps as their RFC 3339 text.

import { num } from '../../core/number.js';
import { arrayOf, objectOf } from '../../core/value.js';

// A float's text as Go's strconv.FormatFloat(f, 'g', -1, 64) writes it.
function goFloat(x) {
  const [mant, expText] = x.toExponential().split('e');
  const exp = Number(expText);
  if (exp < -4 || exp >= 6) {
    const e = Math.abs(exp) < 10 ? `0${Math.abs(exp)}` : String(Math.abs(exp));
    return `${mant}e${exp < 0 ? '-' : '+'}${e}`;
  }
  return String(x);
}

/** The Rego value of a plain YAML value (fields.js plainValue). */
export function regoOf(v) {
  if (v instanceof Map) return objectOf([...v].map(([k, x]) => [k, regoOf(x)]));
  if (Array.isArray(v)) return arrayOf(v.map(regoOf));
  if (typeof v === 'bigint') return num(v);
  if (typeof v === 'number') return num(goFloat(v));
  return v;
}

const strs = (xs) => arrayOf(xs);

function authorOf(a) {
  const pairs = [];
  if (a.name !== '') pairs.push(['name', a.name]);
  if (a.email !== '') pairs.push(['email', a.email]);
  return objectOf(pairs);
}

function relatedOf(r) {
  const pairs = [['ref', r.ref]];
  if (r.description !== '') pairs.push(['description', r.description]);
  return objectOf(pairs);
}

function schemaOf(s) {
  const pairs = [['path', strs(s.path)]];
  if (s.schema !== undefined) pairs.push(['schema', strs(s.schema)]);
  if (s.definition !== undefined) pairs.push(['definition', regoOf(s.definition)]);
  return objectOf(pairs);
}

const FIELDS = [
  ['scope', (a) => a.scope !== '', (a) => a.scope],
  ['title', (a) => a.title !== '', (a) => a.title],
  ['entrypoint', (a) => a.entrypoint, () => true],
  ['description', (a) => a.description !== '', (a) => a.description],
  ['organizations', (a) => a.organizations.length > 0, (a) => strs(a.organizations)],
  ['related_resources', (a) => a.related_resources.length > 0, (a) => arrayOf(a.related_resources.map(relatedOf))],
  ['authors', (a) => a.authors.length > 0, (a) => arrayOf(a.authors.map(authorOf))],
  ['schemas', (a) => a.schemas.length > 0, (a) => arrayOf(a.schemas.map(schemaOf))],
  ['custom', (a) => a.custom !== null && a.custom.size > 0, (a) => regoOf(a.custom)],
  ['labels', (a) => a.labels !== null && a.labels.size > 0, (a) => regoOf(a.labels)],
];

/** The Rego object of the annotation `a`. */
export function annotationValue(a) {
  return objectOf(FIELDS.filter(([, has]) => has(a)).map(([k, , val]) => [k, val(a)]));
}
