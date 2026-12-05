/**
 * dsh-smart-memory — Typert Host manifest (GENERATED, do not edit by hand).
 *
 * Source of truth: `tools/gen-typert.mjs`. Regenerate with
 * `node tools/gen-typert.mjs` after changing the Remote methods in index.js.
 *
 * The manifest publishes the `smartMemory` Remote service so the browser half can
 * call `ctx.remote.smartMemory.{overview,list,get,create,update,deleteMemory,archive,restore,search,report,proposeMerge,applyMerge,consolidate,recallTest,promote,topics,subjectTopics,secrets,revealSecret,setSecret,removeSecret,scanSecrets,pruneSecrets,getSettings,setSettings,resetSettings,testAi,log}`.
 */

import { z } from "zod";

/** Every Remote returns `{ok:true,value}` or `{ok:false,error}`. */
const resultSchema = z.any();

const _smartMemory_overview_parameter_0$schema = z.object({
  project: z.string().optional().readonly(),
}).readonly();

const _smartMemory_list_parameter_0$schema = z.object({
  project: z.string().optional().readonly(),
  type: z.string().optional().readonly(),
  query: z.string().optional().readonly(),
  scope: z.string().optional().readonly(),
  includeArchived: z.boolean().optional().readonly(),
  limit: z.number().optional().readonly(),
  offset: z.number().optional().readonly(),
}).readonly();

const _smartMemory_get_parameter_0$schema = z.object({
  id: z.string().readonly(),
}).readonly();

const _smartMemory_create_parameter_0$schema = z.object({
  name: z.string().readonly(),
  description: z.string().optional().readonly(),
  type: z.string().optional().readonly(),
  project: z.string().optional().readonly(),
  origin: z.string().optional().readonly(),
  body: z.string().optional().readonly(),
  pinned: z.boolean().optional().readonly(),
  persistent: z.boolean().optional().readonly(),
  volatile: z.boolean().optional().readonly(),
  topic: z.string().optional().readonly(),
  tags: z.union([z.string(), z.array(z.string())]).optional().readonly(),
  reason: z.string().optional().readonly(),
}).readonly();

const _smartMemory_update_parameter_0$schema = z.object({
  id: z.string().readonly(),
  name: z.string().optional().readonly(),
  description: z.string().optional().readonly(),
  type: z.string().optional().readonly(),
  project: z.string().optional().readonly(),
  origin: z.string().optional().readonly(),
  body: z.string().optional().readonly(),
  pinned: z.boolean().optional().readonly(),
  persistent: z.boolean().optional().readonly(),
  volatile: z.boolean().optional().readonly(),
  topic: z.string().optional().readonly(),
  tags: z.array(z.string()).optional().readonly(),
  reason: z.string().optional().readonly(),
}).readonly();

const _smartMemory_deleteMemory_parameter_0$schema = z.object({
  id: z.string().readonly(),
}).readonly();

const _smartMemory_archive_parameter_0$schema = z.object({
  ids: z.array(z.string()).optional().readonly(),
  id: z.string().optional().readonly(),
  reason: z.string().optional().readonly(),
}).readonly();

const _smartMemory_restore_parameter_0$schema = z.object({
  ids: z.array(z.string()).optional().readonly(),
  id: z.string().optional().readonly(),
}).readonly();

const _smartMemory_search_parameter_0$schema = z.object({
  query: z.string().readonly(),
  limit: z.number().optional().readonly(),
  minScore: z.number().optional().readonly(),
  project: z.string().optional().readonly(),
  includeArchived: z.boolean().optional().readonly(),
}).readonly();

const _smartMemory_report_parameter_0$schema = z.object({
  project: z.string().optional().readonly(),
}).readonly();

const _smartMemory_proposeMerge_parameter_0$schema = z.object({
  a: z.string().readonly(),
  b: z.string().readonly(),
}).readonly();

const _smartMemory_applyMerge_parameter_0$schema = z.object({
  a: z.string().readonly(),
  b: z.string().readonly(),
  name: z.string().optional().readonly(),
  description: z.string().optional().readonly(),
  type: z.string().optional().readonly(),
  body: z.string().optional().readonly(),
  reason: z.string().optional().readonly(),
}).readonly();

const _smartMemory_consolidate_parameter_0$schema = z.object({
  apply: z.boolean().optional().readonly(),
  maxPairs: z.number().optional().readonly(),
  threshold: z.number().optional().readonly(),
  project: z.string().optional().readonly(),
}).readonly();

const _smartMemory_recallTest_parameter_0$schema = z.object({
  query: z.string().readonly(),
  project: z.string().optional().readonly(),
  limit: z.number().optional().readonly(),
  includeArchived: z.boolean().optional().readonly(),
}).readonly();

const _smartMemory_promote_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_topics_parameter_0$schema = z.object({
  run: z.boolean().optional().readonly(),
}).readonly();

const _smartMemory_subjectTopics_parameter_0$schema = z.object({
  run: z.boolean().optional().readonly(),
}).readonly();

const _smartMemory_secrets_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_revealSecret_parameter_0$schema = z.object({
  key: z.string().readonly(),
}).readonly();

const _smartMemory_setSecret_parameter_0$schema = z.object({
  key: z.string().optional().readonly(),
  value: z.string().readonly(),
  kind: z.string().optional().readonly(),
  note: z.string().optional().readonly(),
}).readonly();

const _smartMemory_removeSecret_parameter_0$schema = z.object({
  key: z.string().readonly(),
}).readonly();

const _smartMemory_scanSecrets_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_pruneSecrets_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_getSettings_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_setSettings_parameter_0$schema = z.object({
  storageRoot: z.string().optional().readonly(),
  index: z.record(z.string(), z.any()).optional().readonly(),
  recall: z.record(z.string(), z.any()).optional().readonly(),
  forgetting: z.record(z.string(), z.any()).optional().readonly(),
  promotion: z.record(z.string(), z.any()).optional().readonly(),
  tags: z.record(z.string(), z.any()).optional().readonly(),
  volatile: z.record(z.string(), z.any()).optional().readonly(),
  topics: z.record(z.string(), z.any()).optional().readonly(),
  secrets: z.record(z.string(), z.any()).optional().readonly(),
  ai: z.record(z.string(), z.any()).optional().readonly(),
}).readonly();

const _smartMemory_resetSettings_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_testAi_parameter_0$schema = z.object({

}).readonly();

const _smartMemory_log_parameter_0$schema = z.object({
  limit: z.number().optional().readonly(),
}).readonly();

export const TYPERT = {
  package: "dsh-smart-memory",
  face: "host",
  schemas: [],
  invocations: [
    {
      id: "dsh-smart-memory#smartMemory/overview",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "overview",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#OverviewRequest",
            schema: _smartMemory_overview_parameter_0$schema,
            create: () => _smartMemory_overview_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#OverviewResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/list",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "list",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ListRequest",
            schema: _smartMemory_list_parameter_0$schema,
            create: () => _smartMemory_list_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ListResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/get",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "get",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#GetRequest",
            schema: _smartMemory_get_parameter_0$schema,
            create: () => _smartMemory_get_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#GetResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/create",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "create",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#CreateRequest",
            schema: _smartMemory_create_parameter_0$schema,
            create: () => _smartMemory_create_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#CreateResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/update",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "update",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#UpdateRequest",
            schema: _smartMemory_update_parameter_0$schema,
            create: () => _smartMemory_update_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#UpdateResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/deleteMemory",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "deleteMemory",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#DeleteMemoryRequest",
            schema: _smartMemory_deleteMemory_parameter_0$schema,
            create: () => _smartMemory_deleteMemory_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#DeleteMemoryResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/archive",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "archive",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ArchiveRequest",
            schema: _smartMemory_archive_parameter_0$schema,
            create: () => _smartMemory_archive_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ArchiveResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/restore",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "restore",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#RestoreRequest",
            schema: _smartMemory_restore_parameter_0$schema,
            create: () => _smartMemory_restore_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#RestoreResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/search",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "search",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#SearchRequest",
            schema: _smartMemory_search_parameter_0$schema,
            create: () => _smartMemory_search_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#SearchResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/report",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "report",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ReportRequest",
            schema: _smartMemory_report_parameter_0$schema,
            create: () => _smartMemory_report_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ReportResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/proposeMerge",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "proposeMerge",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ProposeMergeRequest",
            schema: _smartMemory_proposeMerge_parameter_0$schema,
            create: () => _smartMemory_proposeMerge_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ProposeMergeResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/applyMerge",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "applyMerge",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ApplyMergeRequest",
            schema: _smartMemory_applyMerge_parameter_0$schema,
            create: () => _smartMemory_applyMerge_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ApplyMergeResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/consolidate",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "consolidate",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ConsolidateRequest",
            schema: _smartMemory_consolidate_parameter_0$schema,
            create: () => _smartMemory_consolidate_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ConsolidateResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/recallTest",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "recallTest",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#RecallTestRequest",
            schema: _smartMemory_recallTest_parameter_0$schema,
            create: () => _smartMemory_recallTest_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#RecallTestResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/promote",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "promote",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#PromoteRequest",
            schema: _smartMemory_promote_parameter_0$schema,
            create: () => _smartMemory_promote_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#PromoteResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/topics",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "topics",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#TopicsRequest",
            schema: _smartMemory_topics_parameter_0$schema,
            create: () => _smartMemory_topics_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#TopicsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/subjectTopics",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "subjectTopics",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#SubjectTopicsRequest",
            schema: _smartMemory_subjectTopics_parameter_0$schema,
            create: () => _smartMemory_subjectTopics_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#SubjectTopicsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/secrets",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "secrets",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#SecretsRequest",
            schema: _smartMemory_secrets_parameter_0$schema,
            create: () => _smartMemory_secrets_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#SecretsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/revealSecret",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "revealSecret",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#RevealSecretRequest",
            schema: _smartMemory_revealSecret_parameter_0$schema,
            create: () => _smartMemory_revealSecret_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#RevealSecretResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/setSecret",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "setSecret",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#SetSecretRequest",
            schema: _smartMemory_setSecret_parameter_0$schema,
            create: () => _smartMemory_setSecret_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#SetSecretResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/removeSecret",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "removeSecret",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#RemoveSecretRequest",
            schema: _smartMemory_removeSecret_parameter_0$schema,
            create: () => _smartMemory_removeSecret_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#RemoveSecretResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/scanSecrets",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "scanSecrets",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ScanSecretsRequest",
            schema: _smartMemory_scanSecrets_parameter_0$schema,
            create: () => _smartMemory_scanSecrets_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ScanSecretsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/pruneSecrets",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "pruneSecrets",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#PruneSecretsRequest",
            schema: _smartMemory_pruneSecrets_parameter_0$schema,
            create: () => _smartMemory_pruneSecrets_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#PruneSecretsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/getSettings",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "getSettings",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#GetSettingsRequest",
            schema: _smartMemory_getSettings_parameter_0$schema,
            create: () => _smartMemory_getSettings_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#GetSettingsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/setSettings",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "setSettings",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#SetSettingsRequest",
            schema: _smartMemory_setSettings_parameter_0$schema,
            create: () => _smartMemory_setSettings_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#SetSettingsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/resetSettings",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "resetSettings",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#ResetSettingsRequest",
            schema: _smartMemory_resetSettings_parameter_0$schema,
            create: () => _smartMemory_resetSettings_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#ResetSettingsResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/testAi",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "testAi",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#TestAiRequest",
            schema: _smartMemory_testAi_parameter_0$schema,
            create: () => _smartMemory_testAi_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#TestAiResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
    {
      id: "dsh-smart-memory#smartMemory/log",
      service: "smartMemory",
      namespace: "smartMemory",
      method: "log",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-smart-memory#LogRequest",
            schema: _smartMemory_log_parameter_0$schema,
            create: () => _smartMemory_log_parameter_0$schema,
          },
        },
      ],
      result: {
        mode: "strict",
        typeSymbol: "dsh-smart-memory#LogResult",
        schema: resultSchema,
        create: () => resultSchema,
      },
      sourceLocation: { file: "index.js", line: 1, column: 1 },
    },
  ],
  model: {
    services: [
      {
        description:
          "Long-term memory for DSH agents: markdown store, automatic recall, usage-based promotion, forgetting curve with reversible archive, tag/topic consolidation and a redacted secret env file.",
        summary: "Long-term memory service.",
        tags: [],
        jsDoc: "/**\n * Long-term memory service.\n */",
        key: "smartMemory",
        exportName: "SmartMemoryService",
        members: [
          {
            kind: "method",
            name: "overview",
            signature: "@Remote('overview') async overview(request = {}): Promise<ResultEnvelope>",
            summary: "Storage paths, counts, tag cloud, promotion/topic plans, secrets summary and the generated prompt index.",
            jsDoc: "/** Storage paths, counts, tag cloud, promotion/topic plans, secrets summary and the generated prompt index. */",
          },
          {
            kind: "method",
            name: "list",
            signature: "@Remote('list') async list(request = {}): Promise<ResultEnvelope>",
            summary: "List memories with filters plus project summaries and stats.",
            jsDoc: "/** List memories with filters plus project summaries and stats. */",
          },
          {
            kind: "method",
            name: "get",
            signature: "@Remote('get') async get(request = {}): Promise<ResultEnvelope>",
            summary: "Read one memory (body, revision log, decay curve) by composite id project/name.",
            jsDoc: "/** Read one memory (body, revision log, decay curve) by composite id project/name. */",
          },
          {
            kind: "method",
            name: "create",
            signature: "@Remote('create') async create(request = {}): Promise<ResultEnvelope>",
            summary: "Create a memory; secrets in the body are redacted into the shared env file.",
            jsDoc: "/** Create a memory; secrets in the body are redacted into the shared env file. */",
          },
          {
            kind: "method",
            name: "update",
            signature: "@Remote('update') async update(request = {}): Promise<ResultEnvelope>",
            summary: "Edit a memory in place; the previous main text moves into the revision log.",
            jsDoc: "/** Edit a memory in place; the previous main text moves into the revision log. */",
          },
          {
            kind: "method",
            name: "deleteMemory",
            signature: "@Remote('deleteMemory') async deleteMemory(request = {}): Promise<ResultEnvelope>",
            summary: "Permanently delete one memory file.",
            jsDoc: "/** Permanently delete one memory file. */",
          },
          {
            kind: "method",
            name: "archive",
            signature: "@Remote('archive') async archive(request = {}): Promise<ResultEnvelope>",
            summary: "Move memories into the reversible cold store (never deletes).",
            jsDoc: "/** Move memories into the reversible cold store (never deletes). */",
          },
          {
            kind: "method",
            name: "restore",
            signature: "@Remote('restore') async restore(request = {}): Promise<ResultEnvelope>",
            summary: "Restore archived memories.",
            jsDoc: "/** Restore archived memories. */",
          },
          {
            kind: "method",
            name: "search",
            signature: "@Remote('search') async search(request = {}): Promise<ResultEnvelope>",
            summary: "Full-text search ranked by relevance x forgetting curve.",
            jsDoc: "/** Full-text search ranked by relevance x forgetting curve. */",
          },
          {
            kind: "method",
            name: "report",
            signature: "@Remote('report') async report(request = {}): Promise<ResultEnvelope>",
            summary: "Duplicate / forgetting / oversized report.",
            jsDoc: "/** Duplicate / forgetting / oversized report. */",
          },
          {
            kind: "method",
            name: "proposeMerge",
            signature: "@Remote('proposeMerge') async proposeMerge(request = {}): Promise<ResultEnvelope>",
            summary: "Ask the configured LLM whether two memories should merge (no writes).",
            jsDoc: "/** Ask the configured LLM whether two memories should merge (no writes). */",
          },
          {
            kind: "method",
            name: "applyMerge",
            signature: "@Remote('applyMerge') async applyMerge(request = {}): Promise<ResultEnvelope>",
            summary: "Apply a reviewed merge: archived originals plus one merged memory.",
            jsDoc: "/** Apply a reviewed merge: archived originals plus one merged memory. */",
          },
          {
            kind: "method",
            name: "consolidate",
            signature: "@Remote('consolidate') async consolidate(request = {}): Promise<ResultEnvelope>",
            summary: "Batch AI consolidation of duplicate candidates; apply=false previews.",
            jsDoc: "/** Batch AI consolidation of duplicate candidates; apply=false previews. */",
          },
          {
            kind: "method",
            name: "recallTest",
            signature: "@Remote('recallTest') async recallTest(request = {}): Promise<ResultEnvelope>",
            summary: "Preview what auto-recall would inject for a query.",
            jsDoc: "/** Preview what auto-recall would inject for a query. */",
          },
          {
            kind: "method",
            name: "promote",
            signature: "@Remote('promote') async promote(request = {}): Promise<ResultEnvelope>",
            summary: "Run usage-based promotion/demotion of persistent memories.",
            jsDoc: "/** Run usage-based promotion/demotion of persistent memories. */",
          },
          {
            kind: "method",
            name: "topics",
            signature: "@Remote('topics') async topics(request = {}): Promise<ResultEnvelope>",
            summary: "List topic clusters; run=true synthesizes topic memories with the LLM.",
            jsDoc: "/** List topic clusters; run=true synthesizes topic memories with the LLM. */",
          },
          {
            kind: "method",
            name: "subjectTopics",
            signature: "@Remote('subjectTopics') async subjectTopics(request = {}): Promise<ResultEnvelope>",
            summary: "List existing topic memories and the card budget; run=true lets the LLM group active memories by subject (cross-project) and writes 专题-<主题>.",
            jsDoc: "/** List existing topic memories and the card budget; run=true lets the LLM group active memories by subject (cross-project) and writes 专题-<主题>. */",
          },
          {
            kind: "method",
            name: "secrets",
            signature: "@Remote('secrets') async secrets(request = {}): Promise<ResultEnvelope>",
            summary: "Masked secret inventory with reference counts.",
            jsDoc: "/** Masked secret inventory with reference counts. */",
          },
          {
            kind: "method",
            name: "revealSecret",
            signature: "@Remote('revealSecret') async revealSecret(request = {}): Promise<ResultEnvelope>",
            summary: "Explicitly reveal one secret value.",
            jsDoc: "/** Explicitly reveal one secret value. */",
          },
          {
            kind: "method",
            name: "setSecret",
            signature: "@Remote('setSecret') async setSecret(request = {}): Promise<ResultEnvelope>",
            summary: "Add or overwrite a secret in the env file.",
            jsDoc: "/** Add or overwrite a secret in the env file. */",
          },
          {
            kind: "method",
            name: "removeSecret",
            signature: "@Remote('removeSecret') async removeSecret(request = {}): Promise<ResultEnvelope>",
            summary: "Delete one secret by key.",
            jsDoc: "/** Delete one secret by key. */",
          },
          {
            kind: "method",
            name: "scanSecrets",
            signature: "@Remote('scanSecrets') async scanSecrets(request = {}): Promise<ResultEnvelope>",
            summary: "Scan stored memories and redact plaintext credentials.",
            jsDoc: "/** Scan stored memories and redact plaintext credentials. */",
          },
          {
            kind: "method",
            name: "pruneSecrets",
            signature: "@Remote('pruneSecrets') async pruneSecrets(request = {}): Promise<ResultEnvelope>",
            summary: "Delete secrets that no memory references.",
            jsDoc: "/** Delete secrets that no memory references. */",
          },
          {
            kind: "method",
            name: "getSettings",
            signature: "@Remote('getSettings') async getSettings(request = {}): Promise<ResultEnvelope>",
            summary: "Read settings, resolved storage root and defaults.",
            jsDoc: "/** Read settings, resolved storage root and defaults. */",
          },
          {
            kind: "method",
            name: "setSettings",
            signature: "@Remote('setSettings') async setSettings(request = {}): Promise<ResultEnvelope>",
            summary: "Patch settings; storage root changes relocate the store.",
            jsDoc: "/** Patch settings; storage root changes relocate the store. */",
          },
          {
            kind: "method",
            name: "resetSettings",
            signature: "@Remote('resetSettings') async resetSettings(request = {}): Promise<ResultEnvelope>",
            summary: "Restore defaults while keeping the current storage root.",
            jsDoc: "/** Restore defaults while keeping the current storage root. */",
          },
          {
            kind: "method",
            name: "testAi",
            signature: "@Remote('testAi') async testAi(request = {}): Promise<ResultEnvelope>",
            summary: "One tiny LLM round trip to verify the configured route.",
            jsDoc: "/** One tiny LLM round trip to verify the configured route. */",
          },
          {
            kind: "method",
            name: "log",
            signature: "@Remote('log') async log(request = {}): Promise<ResultEnvelope>",
            summary: "Tail the plugin's own log file.",
            jsDoc: "/** Tail the plugin's own log file. */",
          },
        ],
        types: [
          {
            name: "ResultEnvelope",
            declaration: "export type ResultEnvelope = { ok: true; value: any } | { ok: false; error: { code: string; message?: string } };",
          },
          {
            name: "MemoryItem",
            declaration: "export interface MemoryItem { id: string; name: string; description: string; type: string; project: string; origin: string; createdAt: number; updatedAt: number; body?: string; history?: string; fullBody?: string; tags: readonly string[]; pinned: boolean; persistent: boolean; volatile: boolean; archived: boolean; archivedReason?: string; revisionCount: number; chars: number; recalls: number; retrievability: number; halfLifeDays: number; importance: number; snippet: string }",
          },
          {
            name: "OverviewPayload",
            declaration: "export interface OverviewPayload { home: string; storageRoot: string; stateDir: string; settings: Record<string, any>; defaults: Record<string, any>; counts: Record<string, any>; projects: readonly any[]; tags: readonly any[]; indexPreview: string; indexChars: number; log: readonly string[]; curation: any; ai: any }",
          },
        ],
      },
    ],
    events: [],
    objects: [],
  },
};

export default TYPERT;
