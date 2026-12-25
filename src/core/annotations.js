// The annotations of modules and rules, kept beside the AST rather than in it: the compile stages walk the AST's
// properties, and an annotation points back at the statement it is attached to. L095-annotations sets them in the
// `annotations` stage; rego.metadata (L096-metadata) reads them.

const byModule = new WeakMap();
const byRule = new WeakMap();

/** Records the annotations of a module (each with `scope`, `row`, `module`, `node`, its fields). */
export function setModuleAnnotations(mod, annotations) {
  byModule.set(mod, annotations);
}

/** The annotations of a module, in source order (empty if none). */
export const moduleAnnotationsOf = (mod) => byModule.get(mod) ?? [];

/** Records the annotations attached to a rule, in module order. */
export function setRuleAnnotations(rule, annotations) {
  byRule.set(rule, annotations);
}

/** The annotations attached to a rule (empty if none). */
export const ruleAnnotationsOf = (rule) => byRule.get(rule) ?? [];
