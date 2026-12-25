// L095-annotations: the `annotations` stage (DESIGN.md "Compile stages"): every module's METADATA comment blocks
// read as YAML (go.yaml.in/yaml/v3's reading, compared through OPA's errors), attached to the package, import or
// rule below them, their scopes defaulted and checked. OPA does this in its parser, so an annotation's error is a
// rego_parse_error and comes before any compile error: the blocks are read before the first stage. A rule's annotations are then kept for each rule, as OPA's attachRuleAnnotations
// does, and each module's for the module (core/annotations.js), for rego.metadata (L096).
// A package or document annotation declared twice is `rego_type_error`, raised here as OPA's setAnnotationSet does.

import { CODES, compileErrors } from '../core/errors.js';
import { beforeStages } from '../core/compile.js';
import { defineStage } from '../core/registry.js';
import { setModuleAnnotations } from '../core/annotations.js';
import { moduleAnnotations } from './annotations/blocks.js';
import { attachRuleAnnotations, redeclared } from './annotations/rules.js';

const done = new WeakMap();

// The program's annotations, read once: {errors, modules: [annotations of each module]}.
function readAll(program) {
  if (done.has(program)) return done.get(program);
  const modules = [];
  const errors = [];
  program.modules.forEach((mod, i) => {
    const r = moduleAnnotations(mod, i);
    modules.push(r.annotations);
    for (const message of r.errors) errors.push({ code: CODES.parse, message });
  });
  const res = { errors, modules };
  done.set(program, res);
  return res;
}

// parseAnnotations(program): the `annotations` stage: each METADATA block read and attached to its rule, package or
// document.
export function parseAnnotations(program) {
  const res = readAll(program);
  if (res.errors.length > 0) throw compileErrors(res.errors);
  program.modules.forEach((mod, i) => {
    setModuleAnnotations(mod, res.modules[i]);
    attachRuleAnnotations(mod, res.modules[i]);
  });
  const errors = redeclared(program.modules);
  if (errors.length > 0) throw compileErrors(errors);
}

defineStage('annotations', parseAnnotations);

beforeStages((program) => {
  const res = readAll(program);
  if (res.errors.length > 0) throw compileErrors(res.errors);
});
