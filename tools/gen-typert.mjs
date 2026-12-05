/**
 * Generates `typert.host.js` from the method table below.
 *
 * The DSH typert loader consumes the package's `./typert` export and builds the
 * `ctx.remote.smartMemory.*` bindings for the browser half. Hand-keeping 27
 * invocations in sync with `index.js` is error prone, so this generator is the
 * single source of truth: edit SPEC, run `node tools/gen-typert.mjs`.
 *
 * Result schemas are intentionally permissive (`z.any()`): the Host half already
 * validates every request and returns a `{ok:false,error}` envelope on failure,
 * and permissive results keep the manifest forward compatible when new fields
 * (tags, volatility, promotion plan, …) ride along. Request schemas stay typed
 * so the client cannot silently send garbage keys.
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "typert.host.js");
const PKG = "dsh-smart-memory";
const SERVICE = "smartMemory";

/** [method, summary, params]; a param is [name, zodExpr, required]. */
const SPEC = [
  ["overview", "Storage paths, counts, tag cloud, promotion/topic plans, secrets summary and the generated prompt index.", [["project", "z.string()", false]]],
  ["list", "List memories with filters plus project summaries and stats.", [
    ["project", "z.string()", false],
    ["type", "z.string()", false],
    ["query", "z.string()", false],
    ["scope", "z.string()", false],
    ["includeArchived", "z.boolean()", false],
    ["limit", "z.number()", false],
    ["offset", "z.number()", false],
  ]],
  ["get", "Read one memory (body, revision log, decay curve) by composite id project/name.", [["id", "z.string()", true]]],
  ["create", "Create a memory; secrets in the body are redacted into the shared env file.", [
    ["name", "z.string()", true],
    ["description", "z.string()", false],
    ["type", "z.string()", false],
    ["project", "z.string()", false],
    ["origin", "z.string()", false],
    ["body", "z.string()", false],
    ["pinned", "z.boolean()", false],
    ["persistent", "z.boolean()", false],
    ["volatile", "z.boolean()", false],
    ["topic", "z.string()", false],
    ["tags", "z.union([z.string(), z.array(z.string())])", false],
    ["reason", "z.string()", false],
  ]],
  ["update", "Edit a memory in place; the previous main text moves into the revision log.", [
    ["id", "z.string()", true],
    ["name", "z.string()", false],
    ["description", "z.string()", false],
    ["type", "z.string()", false],
    ["project", "z.string()", false],
    ["origin", "z.string()", false],
    ["body", "z.string()", false],
    ["pinned", "z.boolean()", false],
    ["persistent", "z.boolean()", false],
    ["volatile", "z.boolean()", false],
    ["topic", "z.string()", false],
    ["tags", "z.array(z.string())", false],
    ["reason", "z.string()", false],
  ]],
  ["deleteMemory", "Permanently delete one memory file.", [["id", "z.string()", true]]],
  ["archive", "Move memories into the reversible cold store (never deletes).", [
    ["ids", "z.array(z.string())", false],
    ["id", "z.string()", false],
    ["reason", "z.string()", false],
  ]],
  ["restore", "Restore archived memories.", [["ids", "z.array(z.string())", false], ["id", "z.string()", false]]],
  ["search", "Full-text search ranked by relevance x forgetting curve.", [
    ["query", "z.string()", true],
    ["limit", "z.number()", false],
    ["minScore", "z.number()", false],
    ["project", "z.string()", false],
    ["includeArchived", "z.boolean()", false],
  ]],
  ["report", "Duplicate / forgetting / oversized report.", [["project", "z.string()", false]]],
  ["proposeMerge", "Ask the configured LLM whether two memories should merge (no writes).", [["a", "z.string()", true], ["b", "z.string()", true]]],
  ["applyMerge", "Apply a reviewed merge: archived originals plus one merged memory.", [
    ["a", "z.string()", true],
    ["b", "z.string()", true],
    ["name", "z.string()", false],
    ["description", "z.string()", false],
    ["type", "z.string()", false],
    ["body", "z.string()", false],
    ["reason", "z.string()", false],
  ]],
  ["consolidate", "Batch AI consolidation of duplicate candidates; apply=false previews.", [
    ["apply", "z.boolean()", false],
    ["maxPairs", "z.number()", false],
    ["threshold", "z.number()", false],
    ["project", "z.string()", false],
  ]],
  ["recallTest", "Preview what auto-recall would inject for a query.", [
    ["query", "z.string()", true],
    ["project", "z.string()", false],
    ["limit", "z.number()", false],
    ["includeArchived", "z.boolean()", false],
  ]],
  ["promote", "Run usage-based promotion/demotion of persistent memories.", []],
  ["topics", "List topic clusters; run=true synthesizes topic memories with the LLM.", [["run", "z.boolean()", false]]],
  ["subjectTopics", "List existing topic memories and the card budget; run=true lets the LLM group active memories by subject (cross-project) and writes 专题-<主题>.", [["run", "z.boolean()", false]]],
  ["secrets", "Masked secret inventory with reference counts.", []],
  ["revealSecret", "Explicitly reveal one secret value.", [["key", "z.string()", true]]],
  ["setSecret", "Add or overwrite a secret in the env file.", [
    ["key", "z.string()", false],
    ["value", "z.string()", true],
    ["kind", "z.string()", false],
    ["note", "z.string()", false],
  ]],
  ["removeSecret", "Delete one secret by key.", [["key", "z.string()", true]]],
  ["scanSecrets", "Scan stored memories and redact plaintext credentials.", []],
  ["pruneSecrets", "Delete secrets that no memory references.", []],
  ["getSettings", "Read settings, resolved storage root and defaults.", []],
  ["setSettings", "Patch settings; storage root changes relocate the store.", [
    ["storageRoot", "z.string()", false],
    ["index", "z.record(z.string(), z.any())", false],
    ["recall", "z.record(z.string(), z.any())", false],
    ["forgetting", "z.record(z.string(), z.any())", false],
    ["promotion", "z.record(z.string(), z.any())", false],
    ["tags", "z.record(z.string(), z.any())", false],
    ["volatile", "z.record(z.string(), z.any())", false],
    ["topics", "z.record(z.string(), z.any())", false],
    ["secrets", "z.record(z.string(), z.any())", false],
    ["ai", "z.record(z.string(), z.any())", false],
  ]],
  ["resetSettings", "Restore defaults while keeping the current storage root.", []],
  ["testAi", "One tiny LLM round trip to verify the configured route.", []],
  ["log", "Tail the plugin's own log file.", [["limit", "z.number()", false]]],
];

function paramSchema(entry) {
  const [method, , params] = entry;
  const name = `_${SERVICE}_${method}_parameter_0$schema`;
  const fields = params.map(([field, expr, required]) => `  ${field}: ${expr}${required ? "" : ".optional()"}.readonly(),`).join("\n");
  return `const ${name} = z.object({\n${fields}\n}).readonly();`;
}

const paramSchemas = SPEC.map(paramSchema).join("\n\n");
const invocations = SPEC.map(([method, summary]) => `    {
      id: "${PKG}#${SERVICE}/${method}",
      service: "${SERVICE}",
      namespace: "${SERVICE}",
      method: "${method}",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "${PKG}#${capital(method)}Request",
            schema: _${SERVICE}_${method}_parameter_0$schema,
            create: () => _${SERVICE}_${method}_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "${PKG}#${capital(method)}Result",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },`).join("\n");

/** Declarations published to the client so `ctx.remote.smartMemory` is typed. */
const TYPES = [
  ["ResultEnvelope", "export type ResultEnvelope = { ok: true; value: any } | { ok: false; error: { code: string; message?: string } };"],
  ["MemoryItem", "export interface MemoryItem { id: string; name: string; description: string; type: string; project: string; origin: string; createdAt: number; updatedAt: number; body?: string; history?: string; fullBody?: string; tags: readonly string[]; pinned: boolean; persistent: boolean; volatile: boolean; archived: boolean; archivedReason?: string; revisionCount: number; chars: number; recalls: number; retrievability: number; halfLifeDays: number; importance: number; snippet: string }"],
  ["OverviewPayload", "export interface OverviewPayload { home: string; storageRoot: string; stateDir: string; settings: Record<string, any>; defaults: Record<string, any>; counts: Record<string, any>; projects: readonly any[]; tags: readonly any[]; indexPreview: string; indexChars: number; log: readonly string[]; curation: any; ai: any }"],
];

const members = SPEC.map(([method, summary]) => `          {
            kind: "method",
            name: "${method}",
            signature: "@Remote('${method}') async ${method}(request = {}): Promise<ResultEnvelope>",
            summary: ${JSON.stringify(summary)},
            jsDoc: "/** ${summary.replace(/\*\//g, "*\\/")} */",
          },`).join("\n");

const types = TYPES.map(([name, declaration]) => `          {
            name: "${name}",
            declaration: ${JSON.stringify(declaration)},
          },`).join("\n");

function capital(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const file = `/**
 * ${PKG} — Typert Host manifest (GENERATED, do not edit by hand).
 *
 * Source of truth: \`tools/gen-typert.mjs\`. Regenerate with
 * \`node tools/gen-typert.mjs\` after changing the Remote methods in index.js.
 *
 * The manifest publishes the \`${SERVICE}\` Remote service so the browser half can
 * call \`ctx.remote.${SERVICE}.{${SPEC.map((s) => s[0]).join(",")}}\`.
 */

import { z } from "zod";

/** Every Remote returns \`{ok:true,value}\` or \`{ok:false,error}\`. */
const resultSchema = z.any();

${paramSchemas}

export const TYPERT = {
  package: "${PKG}",
  face: "host",
  schemas: [],
  invocations: [
${invocations}
  ],
  model: {
    services: [
      {
        description:
          "Long-term memory for DSH agents: markdown store, automatic recall, usage-based promotion, forgetting curve with reversible archive, tag/topic consolidation and a redacted secret env file.",
        summary: "Long-term memory service.",
        tags: [],
        jsDoc: "/**\\n * Long-term memory service.\\n */",
        key: "${SERVICE}",
        exportName: "SmartMemoryService",
        members: [
${members}
        ],
        types: [
${types}
        ],
      },
    ],
    events: [],
    objects: [],
  },
};

export default TYPERT;
`;

writeFileSync(OUT, file, "utf8");
console.log(`typert.host.js written: ${SPEC.length} invocations`);
