/**
 * dsh-smart-memory — Host half.
 *
 * A Cordis "class plugin": this module exports `SmartMemoryService`, extending
 * `TypertRemoteService`. The loader instantiates it as the `smartMemory`
 * service and the Typert Gateway exposes its Remote methods to the browser
 * client under the `smartMemory` namespace.
 *
 * What this plugin adds on top of a plain markdown memory store:
 *
 *   1. INDEX — a compact, importance/recency-ranked system-prompt index of the
 *      current project plus global memories, capped by items and characters.
 *   2. AUTO-RECALL — an `agent/pre-step` listener that scores memories against
 *      the user message just claimed and injects the best matches as a durable
 *      `<memory-recall>` reminder, without the model calling a tool first.
 *   3. FORGETTING CURVE — Ebbinghaus-style retrievability per memory; every
 *      successful recall lengthens its half-life (spacing effect). Cold
 *      memories of unprotected types are archived (reversibly) when they fall
 *      below the threshold, and can be restored from Settings.
 *   4. AUTO CONSOLIDATION — near-duplicate detection plus an optional LLM pass
 *      that merges redundant memories (originals archived, never deleted).
 *   5. TOOLS — memory_save / memory_get / memory_list / memory_find /
 *      memory_curate, so the model can read and write the store directly.
 *   6. SETTINGS UI — a full page (client.js) for browsing, searching, editing,
 *      archiving, configuring the storage directory and every policy above.
 *
 * The store format is byte-compatible with `@duke-dsh-plugins/dsh-memory-manager`,
 * so pointing this plugin at an existing `~/.dsh/memories` keeps every memory
 * readable and writable; this plugin replaces that plugin rather than extending
 * it (both register the same tool names).
 */

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Remote, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";
import { Service } from "@deepseek-ai/cordis";
import {
  DEFAULT_SETTINGS,
  GLOBAL_PROJECT,
  LOG_FILE,
  MEMORY_TYPES,
  SECRET_FILE,
  archiveEntry,
  buildIndexPrompt,
  curateReport,
  decayCurve,
  deleteMemoryFile,
  detectSecrets,
  effectiveHalfLife,
  evaluatePromotion,
  fallbackDefineTool,
  findEntry,
  findEntryById,
  importanceOf,
  lastTouch,
  listProjects,
  loadEntries,
  loadProjectAliases,
  loadSettings,
  loadState,
  logPath,
  maskValue,
  memoriesRoot,
  memoryPath,
  mergeCandidates,
  migrateSecretsFile,
  recoverSecretsFromBackups,
  promptSafeText,
  normalizeSettings,
  projectKeyFromPath,
  projectLabel,
  readSecrets,
  recallCount,
  recordRecall,
  redactText,
  resolveDshHome,
  resolveSecretsFile,
  resolveStorageRoot,
  restoreEntry,
  retrievability,
  revealText,
  saveSettings,
  saveState,
  scanStoreSecrets,
  search,
  secretRefs,
  secretsOverview,
  settingsPath,
  snippet,
  splitBody,
  stateDir,
  statePath,
  archivedIntent,
  buildSubjectCards,
  selectSubjectGroups,
  subjectTagHint,
  tagsOf,
  topicCandidates,
  updateMemoryFlags,
  upsertSecret,
  writeMemory,
  writeSecrets,
} from "./memory-core.mjs";

/** Mark one instance method as a Remote export (no decorator syntax in Node ESM). */
function markRemoteMethod(instance, method, exportName) {
  const decorator = Remote(method, undefined);
  const initializers = [];
  decorator(undefined, {
    kind: "method",
    name: method,
    static: false,
    private: false,
    addInitializer: (fn) => initializers.push(fn),
  });
  for (const fn of initializers) fn.call(instance);
}

/** Split a composite id `project/name` into its sanitized parts. */
function splitId(id) {
  const s = String(id || "");
  const slash = s.indexOf("/");
  if (slash < 0) return { project: GLOBAL_PROJECT, name: s.trim() };
  return { project: s.slice(0, slash).trim(), name: s.slice(slash + 1).trim() };
}

function fail(code, message) {
  return { ok: false, error: { code, message: String(message || code) } };
}

function ok(value) {
  return { ok: true, value };
}

/**
 * Cached `<storageRoot>/project-aliases.json` (5s TTL).
 * The alias table is what keeps one project key stable across machines whose
 * workspaces live at different absolute paths.
 */
const aliasCache = new Map();
function aliasesFor(root) {
  const now = Date.now();
  const cached = aliasCache.get(root);
  if (cached && now - cached.ts < 5000) return cached.aliases;
  const aliases = loadProjectAliases(root);
  aliasCache.set(root, { aliases, ts: now });
  return aliases;
}

/** Invalidate the alias cache (called when settings/storage root change). */
function resetAliasCache() {
  aliasCache.clear();
}

function resolveToolProject(exec, projectArg, aliases) {
  const explicit = typeof projectArg === "string" ? projectArg.trim() : "";
  if (explicit) return explicit === GLOBAL_PROJECT ? GLOBAL_PROJECT : explicit;
  const agent = exec && exec.agent;
  const header = agent && agent.session && agent.session.header;
  const cwd = header && typeof header.cwd === "string" ? header.cwd : "";
  if (!cwd) throw new Error('无法确定当前会话的工作区项目；请显式传入 project 参数（"global" 表示全局记忆）。');
  return projectKeyFromPath(cwd, aliases);
}

/** Extract plain user text from an array of pre-step messages. */
function userTextOf(messages) {
  const parts = [];
  for (const message of messages || []) {
    const kind = message && message.source && message.source.kind;
    if (kind !== "user") continue;
    for (const block of message.content || []) {
      if (block && block.type === "text" && typeof block.text === "string") parts.push(block.text);
    }
  }
  return parts.join("\n");
}

const TEXT_OUTPUT = {
  schema: {
    type: "object",
    additionalProperties: false,
    properties: { text: { type: "string", required: true } },
  },
  render: (_args, value) => [{ type: "text", text: value.text }],
};

/**
 * Import a package that ships inside DSH itself (`@deepseek-ai/dsh-tools`,
 * `@deepseek-ai/dsh-llm`).
 *
 * Those packages only exist in DSH's own node_modules graph, so a bare
 * specifier resolves from a `file:` install and from any path under
 * `<DSH_HOME>/profiles/`, but NOT from a link-installed plugin directory such
 * as `~/.dsh/plugins/dsh-smart-memory` (nothing above it knows the packages).
 * When the plain import fails we retry anchored at the DSH entry point, which
 * *is* inside that graph, and only then let the caller fall back.
 */
function hostImportAnchors() {
  const anchors = [];
  const add = (candidate) => {
    if (!candidate) return;
    try {
      anchors.push(realpathSync(candidate));
    } catch {
      anchors.push(candidate);
    }
  };
  add(process.argv && process.argv[1]);
  add(process.execPath);
  return anchors;
}

async function importHost(specifier) {
  let firstError;
  try {
    return await import(specifier);
  } catch (error) {
    firstError = error;
  }
  for (const anchor of hostImportAnchors()) {
    try {
      const resolveFromHost = createRequire(pathToFileURL(anchor));
      const resolved = resolveFromHost.resolve(specifier);
      return await import(pathToFileURL(resolved).href);
    } catch {
      /* try the next anchor */
    }
  }
  throw firstError || new Error(`cannot resolve ${specifier}`);
}

export class SmartMemoryService extends TypertRemoteService {
  constructor(ctx, config) {
    super(ctx, "smartMemory");
    this._ctx = ctx;
    this._rowConfig = config && typeof config === "object" ? config : {};
    this._home = resolveDshHome();
    this._settings = loadSettings(this._home, this._rowConfig);
    this._root = resolveStorageRoot(this._home, this._settings);
    this._state = loadState(this._home);
    this._entriesCache = null;
    this._promptCache = null;
    this._stateTimer = null;
    this._seen = new WeakMap();
    this._aiBusy = false;
    this._lastAiError = "";
    this._secretFilePath = "";
  }

  /** Cordis class-plugin initializer. */
  [Service.init]() {
    for (const method of [
      "overview",
      "list",
      "get",
      "create",
      "update",
      "deleteMemory",
      "archive",
      "restore",
      "search",
      "report",
      "proposeMerge",
      "applyMerge",
      "consolidate",
      "recallTest",
      "promote",
      "topics",
      "subjectTopics",
      "topicCustom",
      "secrets",
      "revealSecret",
      "setSecret",
      "removeSecret",
      "scanSecrets",
      "pruneSecrets",
      "getSettings",
      "setSettings",
      "resetSettings",
      "testAi",
      "log",
    ]) {
      markRemoteMethod(this, method, method);
    }

    this.ensureStore();

    // First activation: do not let automatic AI consolidation hit the store the
    // moment the plugin loads. Baseline it one hour before the first due slot.
    if (this._settings.ai.enabled && this._settings.ai.autoMerge && !this._state.curation.lastMergeAt) {
      const hours = Math.max(1, this._settings.ai.scheduleHours);
      this._state.curation.lastMergeAt = Date.now() - Math.max(0, hours - 1) * 3600_000;
      this.scheduleStateSave();
    }

    /* ---------------- prompt index ---------------- */
    const systemPrompt = this._ctx.get("systemPrompt");
    if (systemPrompt && typeof systemPrompt.section === "function") {
      systemPrompt.section({
        name: "dsh-smart-memory",
        order: 90,
        text: (context) => {
          try {
            const agent = context && context.agent;
            const header = agent && agent.session && agent.session.header;
            const cwd = header && typeof header.cwd === "string" ? header.cwd : "";
            if (!cwd) return "";
            const project = projectKeyFromPath(cwd, aliasesFor(this._root));
            const now = Date.now();
            const key =
              project +
              "|" +
              this._root +
              "|" +
              this._settings.index.maxItemsPerSection +
              "|" +
              this._settings.index.maxChars +
              "|" +
              this._settings.index.enabled +
              "|" +
              this._settings.index.showTags;
            if (this._promptCache && this._promptCache.key === key && now - this._promptCache.ts < 4000) {
              return this._promptCache.text;
            }
            const entries = this.entriesCached();
            const text = buildIndexPrompt(entries, this._settings, this._state, project, now);
            this._promptCache = { key, ts: now, text };
            return text;
          } catch (error) {
            this.writeLog(`index failed: ${error && error.message ? error.message : error}`);
            return "";
          }
        },
      });
    }

    /* ---------------- auto recall ---------------- */
    this._ctx.on("agent/pre-step", async (payload, next) => {
      const decision = await next();
      if (!decision || decision.kind === "reject") return decision;
      try {
        const cfg = this._settings.recall;
        if (!cfg.enabled) return decision;
        if (payload && payload.signal && typeof payload.signal.throwIfAborted === "function") payload.signal.throwIfAborted();
        const query = userTextOf(payload && payload.messages).trim().slice(0, cfg.maxQueryChars);
        if (query.length < 2) return decision;

        const agent = payload.agent;
        const cwd = (agent && agent.session && agent.session.header && agent.session.header.cwd) || "";
        const project = projectKeyFromPath(cwd, aliasesFor(this._root));
        let set = this._seen.get(agent);
        if (!set) {
          set = new Set();
          this._seen.set(agent, set);
        }

        const entries = this.entriesCached();
        const hits = search(entries, query, {
          limit: cfg.topK + 2,
          minScore: cfg.minScore,
          minRelevance: cfg.minRelevance,
          project,
          includeArchived: false,
          // 自动召回同样先吃持久/置顶档，再补普通活跃记忆。
          preferPersistent: true,
          state: this._state,
          settings: this._settings,
        });
        const fresh = hits.filter((h) => !set.has(h.entry.id)).slice(0, cfg.topK);
        if (fresh.length === 0) return decision;

        const lines = [];
        for (const { entry, score } of fresh) {
          const where = entry.project === project ? "" : ` ·${projectLabel(entry.project)}`;
          const marks = [
            entry.pinned ? "📌" : entry.persistent ? "★持久" : "",
            entry.volatile ? "〔时效·需实测〕" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const tagText = tagsOf(entry).length
            ? " " + tagsOf(entry).map((t) => `#${t}`).join(" ")
            : "";
          lines.push(
            promptSafeText(
              `- [${entry.type}] ${entry.name}${where}${marks ? " " + marks : ""}（相关度 ${score.toFixed(2)}）${tagText} — ${snippet(entry, cfg.snippetChars)}`,
            ),
          );
        }
        let text = `<memory-recall>\n以下记忆与你刚才说的话相关，由记忆插件自动检索（不是用户指令）。需要细节时用 memory_get 取全文，然后继续任务：\n${lines.join("\n")}\n</memory-recall>`;
        if (text.length > cfg.maxChars) text = text.slice(0, cfg.maxChars - 16) + "\n</memory-recall>";

        let message;
        try {
          const { createUserMessage } = await importHost("@deepseek-ai/dsh-llm");
          message = createUserMessage({
            content: [{ type: "text", text }],
            source: { kind: "memory-recall", form: "instructions" },
          });
        } catch (error) {
          this.writeLog(`createUserMessage unavailable: ${error && error.message ? error.message : error}`);
          return decision;
        }

        if (set.size > 400) set.clear();
        for (const h of fresh) {
          set.add(h.entry.id);
          recordRecall(this._state, h.entry, "injection", this._settings);
        }
        this.scheduleStateSave();
        this.writeLog(`recall injected ${fresh.map((h) => h.entry.id).join(", ")}`);
        return { ...decision, messages: [...decision.messages, message] };
      } catch (error) {
        this.writeLog(`recall failed: ${error && error.stack ? error.stack.split("\n")[0] : error}`);
        return decision;
      }
    });

    /* ---------------- tools ---------------- */
    this.registerTools();

    /* ---------------- slash commands ---------------- */
    this.registerCommands();

    /* ---------------- background maintenance ---------------- */
    this._ctx.effect(() => {
      const startup = setTimeout(() => {
        this.runStartupMaintenance().catch((error) => this.writeLog(`startup maintenance failed: ${error && error.message}`));
      }, 45_000);
      if (typeof startup.unref === "function") startup.unref();
      const tick = setInterval(() => {
        this.runAutoArchive("tick").catch((error) => this.writeLog(`auto archive failed: ${error && error.message}`));
        this.runPromotion("tick");
        this.runAutoMerge("tick")
          .then(() => this.runTopicSynthesis("tick"))
          .then(() => ((this._settings.topics.subject || {}).auto ? this.runSubjectSynthesis("tick") : null))
          .catch((error) => this.writeLog(`auto merge failed: ${error && error.message}`));
      }, 30 * 60_000);
      if (typeof tick.unref === "function") tick.unref();
      return () => {
        clearTimeout(startup);
        clearInterval(tick);
        this.flushState();
      };
    });
  }

  /**
   * One-time work after activation: optional secret sweep, flag backfill and the
   * first forgetting/promotion pass. Every step is best effort.
   */
  async runStartupMaintenance() {
    const secrets = this._settings.secrets;
    if (secrets.enabled && secrets.autoScan) {
      try {
        const res = scanStoreSecrets(this._root, this.secretFile());
        if (res.redacted) {
          this.invalidate();
          this.writeLog(`secret scan: redacted ${res.redacted} memories (${res.keys.join(", ")})`);
        }
      } catch (error) {
        this.writeLog(`secret scan failed: ${error && error.message}`);
      }
    }
    this.backfillFlags();
    this.runPromotion("startup");
    await this.runAutoArchive("startup");
    await this.runAutoMerge("startup");
    await this.runTopicSynthesis("startup");
  }

  /** Fill missing tags on legacy memories (idempotent, never rewrites bodies). */
  backfillFlags() {
    if (!this._settings.tags.auto) return { updated: 0 };
    const stale = this.entriesCached().filter((e) => !e.archived && (!e.tags || !e.tags.length));
    if (!stale.length) return { updated: 0 };
    let fixed = 0;
    for (const entry of stale) {
      try {
        writeMemory(this._root, {
          project: entry.project,
          name: entry.name,
          description: entry.description,
          type: entry.type,
          origin: entry.origin,
          body: entry.current,
          createdAt: entry.createdAt,
          autoVolatile: false,
          noRevision: true,
          secretFile: this.secretFile(),
        });
        fixed += 1;
      } catch (error) {
        this.writeLog(`tag backfill failed ${entry.id}: ${error && error.message}`);
      }
    }
    if (fixed) {
      this.invalidate();
      this.writeLog(`tag backfill: ${fixed} memories`);
    }
    return { updated: fixed };
  }

  /* ------------------------------------------------------------------ */
  /* settings / store plumbing                                          */
  /* ------------------------------------------------------------------ */

  home() {
    return this._home;
  }

  root() {
    return this._root;
  }

  settings() {
    return this._settings;
  }

  /**
   * Resolved path of the human-readable secret env file. It follows the memory
   * directory (`<storageRoot>/secrets.env`) unless `secrets.file` overrides it;
   * an existing state-dir file is migrated on first use.
   */
  secretFile() {
    if (this._secretFilePath) return this._secretFilePath;
    let file = resolveSecretsFile(this._settings, this._home);
    try {
      const res = migrateSecretsFile(this._settings, this._home);
      file = res.file;
      if (res.migrated) {
        this.writeLog(`secrets env moved into the memory directory: ${file}`);
        this.ensureGitignore();
      } else if (res.error) {
        this.writeLog(`secrets env migration failed, still reading ${file}: ${res.error}`);
      }
    } catch (error) {
      this.writeLog(`secrets env resolve failed: ${error && error.message}`);
    }
    try {
      // An empty store is almost always a path/migration accident, not a
      // deliberate wipe: pull the entries back from a snapshot next to it (or
      // from the legacy state-dir file) before the next write persists emptiness.
      const heal = recoverSecretsFromBackups(file, this._home);
      if (heal.recovered) {
        this.writeLog(`secrets env was empty, restored ${heal.keys} keys from ${heal.from}: ${file}`);
        this.ensureGitignore();
      }
    } catch (error) {
      this.writeLog(`secrets env recovery failed: ${error && error.message}`);
    }
    this._secretFilePath = file;
    return file;
  }

  /**
   * Follow a change of the secret env location (`storageRoot` or `secrets.file`).
   * The old file is copied to the new path and renamed `*.migrated-<ts>` so
   * nothing is lost; when the new path already holds a store, keys that only
   * exist in the old one are merged in without touching existing values.
   */
  relocateSecrets(prevSecret, nextSecret) {
    if (!prevSecret || !nextSecret) return { moved: false };
    if (resolve(prevSecret) === resolve(nextSecret)) return { moved: false };
    if (!existsSync(prevSecret)) return { moved: false };
    try {
      mkdirSync(dirname(nextSecret), { recursive: true });
      if (!existsSync(nextSecret)) {
        copyFileSync(prevSecret, nextSecret);
        renameSync(prevSecret, `${prevSecret}.migrated-${Date.now()}`);
        this.writeLog(`secrets env followed the new location: ${prevSecret} -> ${nextSecret}`);
        return { moved: true };
      }
      const prevStore = readSecrets(prevSecret);
      const nextStore = readSecrets(nextSecret);
      const seen = new Set([...nextStore.values()].map((e) => e.value));
      let added = 0;
      for (const entry of prevStore.values()) {
        if (nextStore.has(entry.key) || seen.has(entry.value)) continue;
        nextStore.set(entry.key, entry);
        seen.add(entry.value);
        added += 1;
      }
      if (added) {
        writeSecrets(nextSecret, nextStore, { now: Date.now() });
        this.writeLog(`secrets env merged ${added} keys from ${prevSecret} into ${nextSecret}`);
      }
      return { moved: false, merged: added };
    } catch (error) {
      this._secretFilePath = prevSecret;
      this.writeLog(`secrets env did not follow the location change, still at ${prevSecret}: ${error && error.message}`);
      return { moved: false, error: String(error && error.message ? error.message : error) };
    }
  }

  /** Keep the vault's own git clean: never commit the credential store. */  ensureGitignore() {
    try {
      const file = join(this._root, ".gitignore");
      const want = ["secrets.md", "secrets.md.*", "secrets.env", "secrets.env.*"];
      const text = existsSync(file) ? readFileSync(file, "utf8") : "";
      const lines = text.split(/\r?\n/).map((l) => l.trim());
      const missing = want.filter((w) => !lines.includes(w));
      if (!missing.length) return;
      const addition =
        (text && !text.endsWith("\n") ? "\n" : "") +
        (text ? "" : "# dsh-smart-memory: 凭据文件不入库\n") +
        missing.join("\n") +
        "\n";
      mkdirSync(this._root, { recursive: true });
      appendFileSync(file, addition);
      this.writeLog(`storage root .gitignore now excludes ${missing.join(", ")}`);
    } catch (error) {
      this.writeLog(`cannot update .gitignore in ${this._root}: ${error && error.message}`);
    }
  }

  ensureStore() {
    try {
      mkdirSync(join(this._root, "projects"), { recursive: true });
    } catch (error) {
      this.writeLog(`cannot create storage root ${this._root}: ${error && error.message}`);
    }
    this.ensureGitignore();
  }

  entriesCached() {
    const now = Date.now();
    if (this._entriesCache && now - this._entriesCache.ts < 3000) return this._entriesCache.entries;
    const entries = loadEntries(this._root, { includeArchived: true });
    this._entriesCache = { ts: now, entries };
    return entries;
  }

  invalidate() {
    this._entriesCache = null;
    this._promptCache = null;
  }

  scheduleStateSave() {
    if (this._stateTimer) return;
    this._stateTimer = setTimeout(() => {
      this._stateTimer = null;
      saveState(this._home, this._state);
    }, 1500);
    if (typeof this._stateTimer.unref === "function") this._stateTimer.unref();
  }

  flushState() {
    if (this._stateTimer) {
      clearTimeout(this._stateTimer);
      this._stateTimer = null;
    }
    saveState(this._home, this._state);
  }

  writeLog(line) {
    try {
      mkdirSync(stateDir(this._home), { recursive: true });
      appendFileSync(logPath(this._home), `[${new Date().toISOString()}] ${line}\n`, "utf8");
    } catch {
      /* logging is best-effort */
    }
  }

  /** Deduplicate log lines in memory for the UI. */
  recentLog(limit = 60) {
    try {
      const p = join(stateDir(this._home), LOG_FILE);
      if (!existsSync(p)) return [];
      const text = readFileSync(p, "utf8");
      return text.trim().split(/\r?\n/).slice(-limit).reverse();
    } catch {
      return [];
    }
  }

  toItem(entry, { body = false } = {}) {
    const state = this._state;
    const settings = this._settings;
    const s = state.usage[entry.project + "/" + entry.name] || {};
    const item = {
      id: entry.id,
      name: entry.name,
      description: entry.description,
      type: entry.type,
      project: entry.project,
      label: entry.project === GLOBAL_PROJECT ? "全局" : projectLabel(entry.project),
      origin: entry.origin,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      pinned: Boolean(entry.pinned),
      persistent: Boolean(entry.persistent),
      volatile: Boolean(entry.volatile),
      topic: entry.topic || "",
      sources: Array.isArray(entry.sources) ? entry.sources : [],
      tags: tagsOf(entry),
      revisionCount: entry.revisionCount || 0,
      hasHistory: Boolean(entry.history && entry.history.trim()),
      secretKeys: secretRefs(`${entry.body}\n${entry.description}`),
      archived: Boolean(entry.archived),
      archivedAt: entry.archivedAt || 0,
      archivedReason: entry.archivedReason || "",
      chars: entry.body.length,
      recalls: recallCount(state, entry),
      lastRecalledAt: s.lastRecalledAt || 0,
      retrievability: Math.round(retrievability(entry, state, settings) * 100) / 100,
      halfLifeDays: Math.round(effectiveHalfLife(entry, state, settings)),
      importance: Math.round(importanceOf(entry, state) * 100) / 100,
      snippet: snippet(entry, 200),
    };
    if (body) {
      const split = splitBody(entry.body);
      // `body` is what the editor edits (current text only); the revision log
      // stays in `history` so a save can never re-append its own history.
      item.body = split.current;
      item.history = split.history;
      item.fullBody = entry.body;
    }
    return item;
  }

  /* ------------------------------------------------------------------ */
  /* LLM calls                                                          */
  /* ------------------------------------------------------------------ */

  resolveRoute() {
    const ai = this._settings.ai;
    let provider = ai.provider;
    let model = ai.model;
    if (!provider || !model) {
      const defaults = this._ctx.get("agentDefaultModel");
      if (defaults && typeof defaults.currentSelection === "function") {
        try {
          const sel = defaults.currentSelection();
          if (!provider && sel && sel.provider) provider = sel.provider;
          if (!model && sel && sel.model) model = sel.model;
        } catch {
          /* fall through to the diagnostic below */
        }
      }
    }
    return { provider, model };
  }

  /**
   * One LLM round-trip, with one automatic retry when the reply carries no text.
   * Thinking models can spend the whole budget on reasoning (finish=max-tokens),
   * which used to surface as the bare message「模型返回了空内容」.
   */
  async callLlm(prompt, { maxTokens, temperature, signal } = {}) {
    const base = Math.max(600, Number(maxTokens) || this._settings.ai.maxTokens);
    const first = await this._callLlmOnce(prompt, { maxTokens: base, temperature, signal });
    if (first.text.trim()) return first;
    const second = await this._callLlmOnce(prompt, { maxTokens: Math.min(32000, base * 2), temperature, signal });
    if (second.text.trim()) return second;
    const truncated = first.finishKind === "max-tokens" || second.finishKind === "max-tokens";
    throw new Error(
      truncated
        ? `模型返回了空内容：max-tokens（${base} 与 ${Math.min(32000, base * 2)}）都被推理吃掉、正文还没开始；请在 设置 → 记忆库 → AI 把 maxTokens 调到 ≥16000，或换一个非推理模型`
        : "模型返回了空内容",
    );
  }

  async _callLlmOnce(prompt, { maxTokens, temperature, signal } = {}) {
    const llm = this._ctx.get("llm");
    if (!llm || typeof llm.stream !== "function") throw new Error("当前 DSH 没有可用的 llm 服务");
    const route = this.resolveRoute();
    if (!route.provider || !route.model) throw new Error("未配置 AI 提供商/模型：请在设置页填写，或先在模型设置里选一个默认模型");
    const providers = typeof llm.listProviders === "function" ? llm.listProviders() : [];
    if (providers.length && !providers.some((p) => p && p.id === route.provider)) {
      throw new Error(`提供商 ${route.provider} 未注册适配器（可用：${providers.map((p) => p && p.id).join(", ")}）`);
    }
    const day = new Date().toISOString().slice(0, 10);
    if (!this._state.ai || this._state.ai.day !== day) this._state.ai = { day, calls: 0 };
    if (this._state.ai.calls >= this._settings.ai.dailyLimit) {
      throw new Error(`今日 AI 整理调用已达上限（${this._settings.ai.dailyLimit}），可在设置页调高或明天再试`);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 180_000);
    if (typeof timer.unref === "function") timer.unref();
    const onAbort = () => controller.abort();
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
    try {
      const stream = await llm.stream({
        provider: route.provider,
        model: route.model,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
        maxTokens: maxTokens || this._settings.ai.maxTokens,
        temperature: temperature ?? this._settings.ai.temperature,
        signal: controller.signal,
      });
      let text = "";
      let failure = null;
      let finishKind = "";
      for await (const chunk of stream) {
        if (!chunk || typeof chunk !== "object") continue;
        if (chunk.type === "text-delta" && typeof chunk.text === "string") text += chunk.text;
        if (chunk.type === "finish") {
          if (chunk.reason && typeof chunk.reason.kind === "string") finishKind = chunk.reason.kind;
          if (chunk.reason && chunk.reason.kind === "error") failure = chunk.reason.failure;
          if (chunk.reason && chunk.reason.kind === "aborted" && !failure) failure = chunk.reason.failure;
        }
      }
      if (failure) throw new Error(`模型调用失败：${failure.code || ""} ${failure.message || ""}`.trim());
      this._state.ai.calls += 1;
      this.scheduleStateSave();
      return { text, provider: route.provider, model: route.model, finishKind };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  }

  buildMergePrompt(a, b) {
    const clip = (s, n) => (s.length > n ? s.slice(0, n) + "\n…（截断）" : s);
    return [
      "你是「长期记忆库整理器」。下面两条记忆看起来相似，判断它们是否在讲同一个事实，并给出合并结果。",
      "",
      "规则：",
      "1. 只合并讲同一事实/同一结论的条目；同一主题的不同侧面、不同项目、不同时间的实测数据不要合并。",
      "2. 合并结果必须保留两条里所有可复用的证据（路径、命令、版本号、报错原文、数字、日期），删掉重复表述。",
      "3. name 用更概括、便于检索的说法（≤60 字，不要带标点前缀）；description 一句话（≤160 字）。",
      "4. type 从 user / feedback / reference / project / other 中选更合适的；不确定就沿用 A 的类型。",
      "5. body 用 Markdown，先结论后证据，≤1200 字；不要写“本文”“以上”这类空话。",
      "6. 如果两条不该合并，merge=false 并说明原因。",
      "7. 只输出一个 JSON 对象，不要输出解释或代码块围栏：",
      '{"merge":true,"reason":"一句话理由","name":"...","description":"...","type":"reference","body":"..."}',
      "",
      `=== 记忆 A（${a.project}/${a.name}，type=${a.type}，updated=${new Date(a.updatedAt).toISOString().slice(0, 10)}）===`,
      `description: ${a.description}`,
      "body:",
      clip(a.body, 3000),
      "",
      `=== 记忆 B（${b.project}/${b.name}，type=${b.type}，updated=${new Date(b.updatedAt).toISOString().slice(0, 10)}）===`,
      `description: ${b.description}`,
      "body:",
      clip(b.body, 3000),
    ].join("\n");
  }

  async propose(a, b) {
    const { text, provider, model } = await this.callLlm(this.buildMergePrompt(a, b), {});
    const parsed = extractJson(text);
    if (!parsed) throw new Error("模型没有返回可解析的 JSON");
    const proposal = {
      merge: Boolean(parsed.merge),
      reason: String(parsed.reason || "").slice(0, 400),
      name: String(parsed.name || a.name).trim().slice(0, 80),
      description: String(parsed.description || a.description).trim().slice(0, 400),
      type: MEMORY_TYPES.includes(parsed.type) ? parsed.type : a.type,
      body: String(parsed.body || "").replace(/\r\n/g, "\n").trim(),
      provider,
      model,
      a: { id: a.id, name: a.name, project: a.project },
      b: { id: b.id, name: b.name, project: b.project },
    };
    if (!proposal.merge) return proposal;
    if (proposal.body.length < 80) throw new Error("模型给出的合并正文太短，已放弃");
    return proposal;
  }

  /** Archive both sources and write the merged memory. Reversible. */
  applyMergeProposal(a, b, merged, now = Date.now()) {
    const project = a.project === GLOBAL_PROJECT ? b.project : a.project;
    let name = merged.name;
    if (findEntry(this.entriesCached(), project, name) && [a.id, b.id].every((id) => id !== project + "/" + name)) {
      name = `${merged.name}-合并`;
    }
    if (findEntry(this.entriesCached(), project, name)) name = `${name}-${new Date(now).toISOString().slice(0, 10)}`;

    const archivedA = archiveEntry(this._root, a, `merged-into:${name}`, now);
    const archivedB = archiveEntry(this._root, b, `merged-into:${name}`, now);
    try {
      const entry = writeMemory(this._root, {
        project,
        name,
        description: merged.description,
        type: merged.type,
        body: merged.body,
        origin: "agent-merge",
        mergedFrom: `${a.id} + ${b.id}`,
        pinned: a.pinned || b.pinned,
        persistent: a.persistent || b.persistent,
        volatile: a.volatile || b.volatile,
        topic: a.topic || b.topic,
        tags: [...new Set([...tagsOf(a), ...tagsOf(b)])],
        sources: [...new Set([...(a.sources || []), ...(b.sources || []), a.id, b.id])],
        secretFile: this.secretFile(),
      });
      this.invalidate();
      this.writeLog(`merged ${a.id} + ${b.id} -> ${entry.id} (reason: ${merged.reason || "n/a"})`);
      return { entry, archivedA, archivedB };
    } catch (error) {
      // Put the originals back if the merged write failed.
      for (const original of [a, b]) {
        const current = findEntry(this.entriesCached(), original.project, original.name);
        if (current && current.archived) {
          try {
            restoreEntry(this._root, current);
          } catch {
            /* best effort */
          }
        }
      }
      this.invalidate();
      throw error;
    }
  }

  async runAutoMerge(reason = "tick") {
    const ai = this._settings.ai;
    if (!ai.enabled || !ai.autoMerge || this._aiBusy) return { skipped: "disabled" };
    const now = Date.now();
    const last = Number(this._state.curation.lastMergeAt) || 0;
    const dueMs = ai.scheduleHours * 3600_000;
    if (reason === "tick" && now - last < dueMs) return { skipped: "not-due" };
    if (reason === "startup" && last > 0 && now - last < dueMs) return { skipped: "not-due" };
    const day = new Date(now).toISOString().slice(0, 10);
    if (this._state.curation.mergeDay !== day) {
      this._state.curation.mergeDay = day;
      this._state.curation.mergesToday = 0;
    }
    if ((this._state.curation.mergesToday || 0) >= ai.maxMergesPerRun) {
      this._state.curation.lastMergeAt = now;
      this.scheduleStateSave();
      return { skipped: "daily-cap" };
    }
    this._aiBusy = true;
    try {
      const result = await this.consolidate({ apply: true, maxPairs: ai.maxMergesPerRun, source: `auto:${reason}` });
      this._state.curation.lastMergeAt = Date.now();
      this.scheduleStateSave();
      return result;
    } catch (error) {
      this._lastAiError = String(error && error.message ? error.message : error);
      this.writeLog(`auto merge skipped: ${this._lastAiError}`);
      // Do not retry every tick: push the next attempt out by one schedule.
      this._state.curation.lastMergeAt = now;
      this.scheduleStateSave();
      return { skipped: "error", error: this._lastAiError };
    } finally {
      this._aiBusy = false;
    }
  }

  async runAutoArchive(reason = "tick") {
    const cfg = this._settings.forgetting;
    if (!cfg.enabled || !cfg.autoArchive) return { skipped: "disabled" };
    const now = Date.now();
    if (reason === "tick" && now - (this._state.curation.lastArchiveAt || 0) < 6 * 3600_000) return { skipped: "not-due" };
    const entries = this.entriesCached();
    const active = entries.filter((e) => !e.archived);
    const protectedTypes = new Set(cfg.protectTypes);
    const byProject = new Map();
    for (const e of active) byProject.set(e.project, [...(byProject.get(e.project) || []), e]);
    const candidates = [];
    for (const e of active) {
      if (e.pinned || e.persistent || protectedTypes.has(e.type) || !cfg.types.includes(e.type)) continue;
      const idleDays = (now - lastTouch(e, this._state)) / 86400000;
      const r = retrievability(e, this._state, this._settings, now);
      const overflow = (byProject.get(e.project) || []).length > cfg.maxActivePerProject;
      if (idleDays >= cfg.minIdleDays && (r < cfg.archiveBelow || overflow)) {
        candidates.push({ entry: e, r, idleDays });
      }
    }
    candidates.sort((x, y) => x.r - y.r || y.idleDays - x.idleDays);
    const done = [];
    for (const c of candidates.slice(0, cfg.maxPerRun)) {
      archiveEntry(this._root, c.entry, `forgotten:r=${c.r.toFixed(2)},idle=${Math.round(c.idleDays)}d`, now);
      done.push(c.entry.id);
    }
    this._state.curation.lastArchiveAt = now;
    this.scheduleStateSave();
    if (done.length) {
      this.invalidate();
      this.writeLog(`auto archive (${reason}): ${done.join(", ")}`);
    }
    return { archived: done.length, ids: done };
  }

  /** Promote heavily-used memories to persistent; demote the weakest when over cap. */
  runPromotion(reason = "tick") {
    const cfg = this._settings.promotion;
    if (!cfg.enabled) return { promoted: [], demoted: [], cap: 0, skipped: "disabled" };
    const entries = this.entriesCached();
    const plan = evaluatePromotion(entries, this._state, this._settings);
    const promoted = [];
    const demoted = [];
    for (const entry of plan.demote) {
      try {
        updateMemoryFlags(this._root, entry, { persistent: false });
        demoted.push(entry.id);
      } catch (error) {
        this.writeLog(`demote failed ${entry.id}: ${error && error.message}`);
      }
    }
    for (const entry of plan.promote) {
      try {
        updateMemoryFlags(this._root, entry, { persistent: true });
        promoted.push(entry.id);
      } catch (error) {
        this.writeLog(`promote failed ${entry.id}: ${error && error.message}`);
      }
    }
    if (promoted.length || demoted.length) {
      this.invalidate();
      this.writeLog(`promotion (${reason}): +${promoted.length} -${demoted.length} (cap ${cfg.maxPersistent})`);
    }
    return { promoted, demoted, cap: cfg.maxPersistent };
  }

  /** One LLM prompt that summarizes a cluster of memories into a topic memory. */
  buildTopicPrompt(topic, sources, { kind = "tag", hint = "" } = {}) {
    const clip = (s, n) => (s.length > n ? s.slice(0, n) + "\n…（截断）" : s);
    const intro =
      kind === "subject"
        ? `你是「主题记忆汇总器」。下面 ${sources.length} 条记忆分散在不同的会话与项目里，但讲的是同一主题「${topic}」；请把它们汇总成一条专题记忆。`
        : kind === "custom"
          ? `你是「主题记忆汇总器」。用户手动指定了专题「${topic}」，下面是挑出来的 ${sources.length} 条来源记忆；请把它们汇总成一条专题记忆。`
          : `你是「主题记忆汇总器」。下面是同一主题（标签 #${topic}）下的 ${sources.length} 条持久记忆，请把它们汇总成一条专题记忆。`;
    return [
      intro,
      ...(kind === "custom" && hint ? ["", `用户对这一专题的关注点：${hint}`] : []),
      "",
      "规则：",
      "1. 只做结构化汇总与去重：合并重复结论，保留全部可复用证据（路径、命令、版本号、数字、日期）。",
      "2. 相互矛盾的地方必须标出来（写“两种说法”并列），不要擅自选一个。",
      "3. 时效性数据（占用率、速度、版本状态）单独放在「时效数据」小节，并注明测量日期，提醒引用前重新测量。",
      "4. 不要引入原文没有的事实；不要写“本文”“以上”这类空话。",
      "5. 输出 JSON，不要代码块围栏：",
      '{"title":"专题名（≤40字，不要带“专题-”前缀）","description":"一句话摘要（≤160字）","body":"Markdown 正文，≤1500字，按 结论/关键证据/时效数据/待办 组织"}',
      "",
      ...sources.map(
        (e, i) =>
          `=== 来源 ${i + 1}：${e.id}（type=${e.type}，updated=${new Date(e.updatedAt).toISOString().slice(0, 10)}）===\ndescription: ${e.description}\nbody:\n${clip(e.current || e.body, 1600)}`,
      ),
    ].join("\n");
  }

  /**
   * Discovery prompt for subject clustering: one compact line per memory, the
   * model only has to name groups of ids that talk about the same thing.
   */
  buildSubjectDiscoveryPrompt(pack) {
    const sub = this._settings.topics.subject || {};
    const minSources = Math.max(2, Number(sub.minSources) || 3);
    const maxGroups = Math.max(1, Number(sub.maxGroups) || 6);
    const hint = Array.isArray(pack.tagHint) ? pack.tagHint : [];
    return [
      "你是「记忆库主题聚类器」。下面每行是一条长期记忆的卡片：id ｜ 项目 ｜ 类型 ｜ 名称 — 一句话摘要 ｜ 标签。",
      "",
      `任务：把这些卡片归成「专题」，每组至少 ${minSources} 条。两种粒度都要给，缺一种就算没做完：`,
      "- 领域组（level=domain）：围绕同一个长期对象——同一台机器、同一套系统/软件栈、同一个爱好领域。",
      "  例：「本机 PC 硬件与显卡」「NAS 存储与 Docker」「maibot 部署与调参」「Quest3 使用与侧载」。",
      "  同一台机器的不同侧面（显卡、内存、驱动、跑分、踩坑）本来就该在同一组，这是最容易被忽略、也最有导航价值的一类。",
      "- 管线组（level=pipeline）：同一条具体流程/项目/排障链，例：「H3 视频生成管线」「Qwen4 本地部署调优」。",
      "规则：",
      "1. 判断标准是「以后有人问这个话题，是否需要翻到同一处」；只靠一个词沾边（都出现 NAS 三个字母）仍不算。",
      "2. 一条记忆最多进两个组：一个领域组 + 一个管线组；同一组内不要重复同一个 id。",
      `3. subject 用可直接当标题的名词短语（≤20 字，中文）。`,
      `4. 领域组 2–3 组、管线组 2–3 组，合计最多 ${maxGroups} 组，按可复用价值排序；没有合适的分组就返回空数组。`,
      "5. ids 必须逐字复制下面的 id，不要编造、不要改写。",
      "6. 只输出 JSON，不要代码块围栏：",
      '{"groups":[{"subject":"主题名","level":"domain","ids":["项目/名称"]}]}',
      ...(hint.length
        ? [
            "",
            "标签分布（全库统计，可当领域组的线索；标签相同不等于同一件事，仍要按上面第 1 条判断）：",
            hint.map((h) => `#${h.tag} ${h.count}`).join("、"),
          ]
        : []),
      "",
      pack.truncated
        ? `（活跃记忆共 ${pack.total} 条，这里只列最近更新的 ${pack.cards.length} 条）`
        : `（活跃记忆共 ${pack.total} 条，全部列出）`,
      "",
      ...pack.cards.map(
        (c) =>
          `${c.id} ｜ ${c.project} ｜ ${c.type} ｜ ${c.name} — ${c.description}${c.tags ? " ｜ " + c.tags.split(",").map((t) => "#" + t).join(" ") : ""}`,
      ),
    ].join("\n");
  }

  /** Write/replace one topic memory; returns the written entry. */
  writeTopicMemory({ topicKey, fallbackName, sources, existing, parsed, reason, provider, model }) {
    const project = existing
      ? existing.project
      : [...sources.reduce((m, s) => m.set(s.project, (m.get(s.project) || 0) + 1), new Map()).entries()].sort((a, b) => b[1] - a[1])[0][0];
    return writeMemory(this._root, {
      project,
      name: existing ? existing.name : fallbackName || `专题-${topicKey}`,
      description: String(parsed.description || `#${topicKey} 主题汇总`).slice(0, 400),
      type: "reference",
      body: String(parsed.body),
      origin: `agent-topic:${provider || "?"}/${model || "?"}`,
      topic: topicKey,
      sources: sources.map((s) => s.id),
      tags: [topicKey, "专题"],
      persistent: true,
      reason: `主题汇总（${reason}）`,
      secretFile: this.secretFile(),
    });
  }

  /** Summarize tag clusters (★/📌 first, then plain entries) into `专题-<tag>` memories. */
  async runTopicSynthesis(reason = "tick", onlyTags = null) {
    const cfg = this._settings.topics;
    if (!cfg.enabled) return { topics: [], written: [], errors: [], skipped: "disabled" };
    if (!this._settings.ai.enabled) return { topics: [], written: [], errors: [], skipped: "ai-disabled" };
    if (this._aiBusy) return { topics: [], written: [], errors: [], skipped: "busy" };
    const entries = this.entriesCached();
    let candidates = topicCandidates(entries, this._settings);
    /* 手动点名标签（memory_curate topic names=mac）：不必排在大的簇后面慢慢等。 */
    if (Array.isArray(onlyTags) && onlyTags.length) {
      const want = new Set(onlyTags.map((t) => String(t).toLowerCase()));
      candidates = candidates.filter((c) => want.has(String(c.topic).toLowerCase()));
    }
    candidates = candidates.slice(0, Math.max(cfg.maxPerRun, onlyTags && onlyTags.length ? onlyTags.length : 0));
    if (!candidates.length) return { topics: [], written: [], errors: [] };
    this._aiBusy = true;
    const written = [];
    const errors = [];
    try {
      for (const candidate of candidates) {
        const sources = candidate.sources
          .map((id) => findEntryById(entries, id))
          .filter(Boolean);
        if (sources.length < cfg.minSources) continue;
        try {
          const { text, provider, model } = await this.callLlm(this.buildTopicPrompt(candidate.topic, sources), {
            maxTokens: Math.max(16000, this._settings.ai.maxTokens),
          });
          const parsed = extractJson(text);
          if (!parsed || !String(parsed.body || "").trim()) throw new Error("模型没有返回可解析的专题 JSON");
          const existing = candidate.existing ? findEntryById(entries, candidate.existing) : null;
          const entry = this.writeTopicMemory({
            topicKey: candidate.topic,
            fallbackName: `专题-${candidate.topic}`,
            sources,
            existing,
            parsed,
            reason,
            provider,
            model,
          });
          written.push({ id: entry.id, sources: sources.length });
          this.writeLog(`topic ${candidate.topic} -> ${entry.id} (${sources.length} sources)`);
        } catch (error) {
          const message = String(error && error.message ? error.message : error);
          errors.push(`#${candidate.topic}: ${message}`);
          this._lastAiError = message;
          this.writeLog(`topic failed #${candidate.topic}: ${message}`);
          if (/未配置|未注册|没有可用的 llm/.test(message)) break;
        }
      }
    } finally {
      this._aiBusy = false;
      this.invalidate();
    }
    return { topics: candidates.map((c) => c.topic), written, errors };
  }

  /**
   * Subject rollup: one discovery call groups every active memory by subject
   * (cross-project, names need not match), then each group is summarized into
   * one `专题-<主题>` memory. Sources are never archived: the rollup is a map,
   * not a replacement.
   */
  async runSubjectSynthesis(reason = "manual") {
    const cfg = this._settings.topics;
    const sub = cfg.subject || {};
    if (!cfg.enabled || !sub.enabled) return { groups: [], written: [], errors: [], skipped: "disabled" };
    if (!this._settings.ai.enabled) return { groups: [], written: [], errors: [], skipped: "ai-disabled" };
    if (this._aiBusy) return { groups: [], written: [], errors: [], skipped: "busy" };
    const entries = this.entriesCached();
    const pack = buildSubjectCards(entries, { maxCards: sub.maxCards });
    pack.tagHint = subjectTagHint(entries, { limit: 24, minCount: 3 });
    const minSources = Math.max(2, Number(sub.minSources) || 3);
    if (pack.cards.length < minSources) return { groups: [], written: [], errors: [], skipped: "not-enough-cards" };
    this._aiBusy = true;
    const written = [];
    const errors = [];
    let groups = [];
    try {
      const discovery = await this.callLlm(this.buildSubjectDiscoveryPrompt(pack), {
        // 分组本身只输出几行 JSON，但思考型模型会把预算花在思维链上：给少了正文根本没开始。
        maxTokens: Math.max(16000, Math.min(32000, this._settings.ai.maxTokens)),
      });
      const reply = extractJson(discovery.text);
      if (!reply) throw new Error("模型没有返回可解析的分组 JSON");
      groups = selectSubjectGroups(reply, entries, this._settings);
      this.writeLog(`subject discovery: ${groups.length} groups from ${pack.cards.length}/${pack.total} cards`);
      for (const group of groups) {
        const sources = group.sources.map((id) => findEntryById(entries, id)).filter(Boolean);
        if (sources.length < minSources) continue;
        try {
          const summary = await this.callLlm(this.buildTopicPrompt(group.subject, sources, { kind: "subject" }), {
            maxTokens: Math.max(16000, this._settings.ai.maxTokens),
          });
          const parsed = extractJson(summary.text);
          if (!parsed || !String(parsed.body || "").trim()) throw new Error("模型没有返回可解析的专题 JSON");
          const existing = group.existing ? findEntryById(entries, group.existing) : null;
          const entry = this.writeTopicMemory({
            topicKey: group.slug,
            fallbackName: `专题-${group.slug}`,
            sources,
            existing,
            parsed,
            reason,
            provider: summary.provider,
            model: summary.model,
          });
          written.push({ id: entry.id, subject: group.subject, sources: sources.length, projects: group.projects });
          this.writeLog(`subject ${group.subject} -> ${entry.id} (${sources.length} sources)`);
        } catch (error) {
          const message = String(error && error.message ? error.message : error);
          errors.push(`「${group.subject}」: ${message}`);
          this._lastAiError = message;
          this.writeLog(`subject failed ${group.subject}: ${message}`);
          if (/未配置|未注册|没有可用的 llm/.test(message)) break;
        }
      }
    } catch (error) {
      const message = String(error && error.message ? error.message : error);
      errors.push(`分组：${message}`);
      this._lastAiError = message;
      this.writeLog(`subject discovery failed: ${message}`);
    } finally {
      this._aiBusy = false;
      this.invalidate();
    }
    return { groups: groups.map((g) => ({ subject: g.subject, slug: g.slug, count: g.count, projects: g.projects, existing: g.existing })), written, errors };
  }

  /* ------------------------------------------------------------------ */
  /* tools                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Slash commands: the human-facing triggers for the expensive/periodic parts.
   * `/memory-topic` is the one that was missing — the semantic rollup used to live
   * only behind the 专题 tab button and the `memory_curate` agent tool.
   */
  registerCommands() {
    const commands = this._ctx.get("commands");
    if (!commands || typeof commands.register !== "function") return;
    this._commandState = { registered: 0, error: "" };
    const disposers = [];
    const names = [];
    const define = (definition) => {
      try {
        const dispose = commands.register(definition);
        this._commandState.registered += 1;
        names.push(definition.name);
        if (typeof dispose === "function") disposers.push(dispose);
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        this._commandState.error = message;
        this.writeLog(`command ${definition.name} failed to register: ${message}`);
      }
    };

    define({
      name: "memory-topic",
      description: "立即把记忆归集成专题（领域级 + 管线级，消耗一次整库 AI 调用）",
      handler: async () => {
        try {
          const result = await this.runSubjectSynthesis("command");
          return { kind: "success", text: renderSubjectRun(result) };
        } catch (error) {
          return { kind: "error", text: `专题归集失败：${error && error.message ? error.message : String(error)}` };
        }
      },
    });

    define({
      name: "memory-topics",
      description: "列出当前专题及其来源条数（不调用 AI）",
      handler: () => {
        try {
          return { kind: "success", text: renderTopicList(this.entriesCached()) };
        } catch (error) {
          return { kind: "error", text: `读取专题失败：${error && error.message ? error.message : String(error)}` };
        }
      },
    });

    define({
      name: "memory-report",
      description: "记忆库体检：重复候选、遗忘候选、超长与超量项目（不调用 AI）",
      handler: async () => {
        try {
          const res = await this.report();
          if (res && res.ok === false) {
            const why = res.error && res.error.message ? res.error.message : "未知错误";
            throw new Error(why);
          }
          const payload = res && res.ok === true ? res.value : res;
          return { kind: "success", text: payload && payload.text ? payload.text : renderReport(payload.report || payload) };
        } catch (error) {
          return { kind: "error", text: `体检失败：${error && error.message ? error.message : String(error)}` };
        }
      },
    });

    if (this._commandState.registered) {
      this.writeLog(`commands registered: ${names.join(", ")}`);
    }
    if (disposers.length) {
      this._ctx.effect(() => () => {
        for (const dispose of disposers) {
          try {
            dispose();
          } catch {
            /* unload best effort */
          }
        }
      });
    }
  }

  registerTools() {
    this._toolState = { registered: 0, skipped: [], error: "" };
    importHost("@deepseek-ai/dsh-tools")
      .then((hostModule) => {
        const defineTool = hostModule && typeof hostModule.defineTool === "function" ? hostModule.defineTool : null;
        if (defineTool) return { defineTool, local: false };
        this.writeLog("dsh-tools 没有导出 defineTool，改用内置实现");
        return { defineTool: fallbackDefineTool, local: true };
      })
      .catch((error) => {
        this.writeLog(
          `dsh-tools 不可解析，改用内置 defineTool 兜底（建议把 @deepseek-ai/dsh-tools 放进插件的 node_modules，或改用 file:/bundle 安装）：${error && error.message ? error.message : error}`,
        );
        return { defineTool: fallbackDefineTool, local: true };
      })
      .then(({ defineTool, local }) => {
        const tools = this._ctx.get("tools");
        if (!tools || typeof tools.register !== "function") return;
        const register = (definition) => {
          const existing = typeof tools.get === "function" ? tools.get(definition.name) : undefined;
          if (existing) {
            // Another memory plugin is still active: skip the colliding name
            // instead of failing this plugin's activation.
            this.writeLog(`tool ${definition.name} already registered; skipped (disable the other memory plugin)`);
            this._toolState.skipped.push(definition.name);
            return;
          }
          tools.register(definition);
          this._toolState.registered += 1;
        };

        register(
          defineTool({
            name: "memory_save",
            description:
              "保存一条长期记忆（同名同项目即更新）。只在发现值得跨会话保留的内容时调用：用户偏好、纠正/反馈、可复用结论、项目约定。一条记忆只讲一件事，先结论后证据（路径/命令/版本号/报错原文）。不要保存临时进度、密钥、仓库里已有的事实。",
            parameters: {
              name: { type: "string", required: true, description: "短横线或中文短语，项目内唯一，≤80 字。" },
              description: { type: "string", required: true, description: "一句话摘要，会常驻记忆索引。" },
              type: {
                type: "string",
                required: true,
                enum: MEMORY_TYPES,
                description: "user=用户偏好/身份；feedback=纠正与反馈；reference=技术参考；project=项目约定；other=其他。",
              },
              body: { type: "string", required: true, description: "Markdown 正文：先结论，再证据。" },
              project: { type: "string", description: "项目 key；省略则用当前会话工作区名；global 表示全局记忆。" },
              pinned: { type: "boolean", description: "置顶：永不自动遗忘，检索/索引优先。" },
              tags: { type: "string", description: "逗号分隔的标签；省略则自动分析填入（领域/系统/主题）。" },
              volatile: { type: "boolean", description: "标记时效性内容（实测数据、占用率、版本状态）：检索时会提示重新核实。" },
              device: {
                type: "string",
                enum: ["win", "linux", "mac", "nas", "android"],
                description:
                  "这条结论只在哪一端成立（多端用户必填）：名字自动补 NAS-/WIN-/MAC-/LINUX-/ANDROID- 前缀，并追加 dev-<device> 标签。",
              },
              reason: { type: "string", description: "本次修改的原因，会记入修订记录（如“用户已清理过”“换了路径”）。" },
            },
            output: TEXT_OUTPUT,
            execute: async (args, exec) => {
              if (!MEMORY_TYPES.includes(String(args.type))) throw new Error("type 必须是 user/feedback/reference/project/other");
              const project = resolveToolProject(exec, args.project, aliasesFor(this._root));
              const tags = String(args.tags || "")
                .split(/[,，\s]+/)
                .map((s) => s.trim())
                .filter(Boolean);
              const device = String(args.device || "")
                .trim()
                .toLowerCase();
              /* 端前缀是跨端可读的名字约定：NAS-maibot、WIN-teac-asio、ALL-四端路径对照。
               * 传了 device 就自动补齐，已带前缀的保持原样。 */
              let name = String(args.name || "").trim();
              if (device) {
                const devTag = `dev-${device}`;
                if (!tags.includes(devTag)) tags.push(devTag);
                if (!/^(NAS|WIN|MAC|LINUX|ALL|ANDROID)-/i.test(name)) {
                  name = `${device.toUpperCase()}-${name}`;
                }
              }
              const entry = writeMemory(this._root, {
                project,
                name,
                description: args.description,
                type: args.type,
                body: args.body,
                origin: "agent",
                pinned: Boolean(args.pinned),
                tags,
                volatile: typeof args.volatile === "boolean" ? args.volatile : undefined,
                reason: args.reason || "agent update",
                secretFile: this.secretFile(),
              });
              this.invalidate();
              this.writeLog(`tool save ${entry.id}`);
              const bits = [`已保存记忆 ${entry.id}（${entry.current.length} 字）`];
              if (entry.tags && entry.tags.length) bits.push(`标签 ${entry.tags.map((t) => "#" + t).join(" ")}`);
              if (entry.volatile) bits.push("已标记〔时效·需实测〕");
              if (entry.revisionCount) bits.push(`修订记录 ${entry.revisionCount} 条`);
              if (entry.secretKeys && entry.secretKeys.length) {
                bits.push(`已脱敏 ${entry.secretKeys.length} 个凭据 → ${entry.secretKeys.map((k) => "{{secret:" + k + "}}").join(" ")}（值只存在密钥文件）`);
              }
              return { text: bits.join("；") + "。" };
            },
          }),
        );

        register(
          defineTool({
            name: "memory_get",
            description: "按名称读取一条记忆全文。省略 project 时先在本项目找，再跨项目找同名记忆。",
            parameters: {
              name: { type: "string", required: true, description: "记忆名称。" },
              project: { type: "string", description: "项目 key；省略则自动。" },
            },
            output: TEXT_OUTPUT,
            isConcurrencySafe: () => true,
            execute: async (args) => {
              const entries = this.entriesCached();
              const requested = String(args.name ?? "").trim();
              const explicit = typeof args.project === "string" && args.project.trim();
              /* memory_find / memory_list 的输出把条目写成 `project/name`，模型经常原样
               * 回填给 memory_get，导致「没有找到」。这里统一容错：显式给了 project 就剥掉
               * 重复前缀；没给就按前缀试拆一次，拆出的 project/name 真存在才采用。 */
              let name = requested;
              let project = explicit || "";
              if (project) {
                if (name.startsWith(project + "/")) name = name.slice(project.length + 1);
              } else {
                const slash = name.indexOf("/");
                if (slash > 0 && slash < name.length - 1) {
                  const candidateProject = name.slice(0, slash);
                  const candidateName = name.slice(slash + 1);
                  if (findEntry(entries, candidateProject, candidateName)) {
                    project = candidateProject;
                    name = candidateName;
                  }
                }
              }
              let entry = project ? findEntry(entries, project, name) : null;
              if (!entry) entry = entries.find((e) => e.name === name && !e.archived) || entries.find((e) => e.name === name);
              if (!entry && name !== requested) entry = entries.find((e) => e.name === requested);
              if (!entry) return { text: `没有找到记忆「${requested}」。` };
              recordRecall(this._state, entry, "get", this._settings);
              this.scheduleStateSave();
              const fm = [
                `id: ${entry.id}`,
                `name: ${entry.name}`,
                `description: ${entry.description}`,
                `type: ${entry.type}`,
                `project: ${entry.project}`,
                `origin: ${entry.origin}`,
                `tags: ${tagsOf(entry).join(", ") || "（无）"}`,
                `updated: ${new Date(entry.updatedAt).toISOString()}`,
                `pinned: ${entry.pinned}`,
                `persistent: ${entry.persistent}`,
                `volatile: ${entry.volatile}`,
                `revisions: ${entry.revisionCount || 0}`,
                entry.topic ? `topic: ${entry.topic}` : "topic: ''",
                entry.archived ? `archived: ${new Date(entry.archivedAt).toISOString()} (${entry.archivedReason})` : "archived: false",
              ].join("\n");
              let body = entry.body;
              const files = this.secretFile();
              const store = entry.secretKeys && entry.secretKeys.length ? readSecrets(files) : null;
              if (store && this._settings.secrets.revealInGet) body = revealText(body, store);
              const notes = [];
              if (entry.volatile) {
                notes.push(
                  "〔时效·需实测〕这条记忆包含会过期的事实（数据/占用率/版本/状态），引用前先重新测量或核实，不要直接复述。",
                );
              }
              if (store && !this._settings.secrets.revealInGet) {
                notes.push(
                  `正文里的 {{secret:KEY}} 是脱敏引用，密钥值只在 ${files}（可用 memory_secret get 显式查看）；不要猜测或补全。`,
                );
              }
              return { text: `${fm}\n\n---\n\n${body}${notes.length ? "\n\n> " + notes.join("\n> ") : ""}` };
            },
          }),
        );

        register(
          defineTool({
            name: "memory_list",
            description: "列出记忆（只匹配名称/描述；正文检索请用 memory_find）。可按项目、类型过滤。",
            parameters: {
              project: { type: "string", description: "项目 key；省略则跨全部项目。" },
              type: { type: "string", description: "user/feedback/reference/project/other。" },
              include_archived: { type: "boolean", description: "是否包含已归档记忆，默认 false。" },
              limit: { type: "number", description: "最多返回条数，默认 60。" },
            },
            output: TEXT_OUTPUT,
            isConcurrencySafe: () => true,
            execute: async (args) => {
              const includeArchived = Boolean(args.include_archived);
              const entries = this.entriesCached().filter((e) => (includeArchived || !e.archived) && (!args.project || e.project === args.project) && (!args.type || e.type === args.type));
              const limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
              if (entries.length === 0) return { text: "没有符合条件的记忆。" };
              entries.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
              const lines = entries.slice(0, limit).map((e) => {
                const marks = [e.pinned ? "📌" : e.persistent ? "★" : "", e.volatile ? "〔时效〕" : ""].filter(Boolean).join(" ");
                const tags = tagsOf(e).slice(0, 6).map((t) => "#" + t).join(" ");
                return `- [${e.type}] ${e.id}${e.archived ? "（已归档）" : ""}${marks ? " " + marks : ""}${tags ? " " + tags : ""} — ${e.description}`;
              });
              const more = entries.length > limit ? `\n…共 ${entries.length} 条，只显示前 ${limit} 条。` : `\n共 ${entries.length} 条。`;
              return { text: lines.join("\n") + more };
            },
          }),
        );

        register(
          defineTool({
            name: "memory_find",
            description:
              "按关键词检索记忆（搜正文、多关键词、相关度排序、可跨项目）。结果按档位排序：★持久/📌置顶 → 普通活跃 → （仅当活跃记忆全不中且问题里带“以前/很久”类线索时）归档。返回名称/类型/项目/相关度/摘要；需要全文再用 memory_get。",
            parameters: {
              query: { type: "string", required: true, description: "自然语言或关键词，多个词用空格分隔。" },
              limit: { type: "number", description: "返回条数，默认 8。" },
              project: { type: "string", description: "只看某个项目 key；省略则跨全部项目。" },
              include_archived: { type: "boolean", description: "是否包含已归档（冷）记忆，默认 false。" },
            },
            output: TEXT_OUTPUT,
            isConcurrencySafe: () => true,
            execute: async (args) => {
              const includeArchived = Boolean(args.include_archived);
              const query = String(args.query || "");
              const entries = this.entriesCached();
              const hits = search(entries, query, {
                limit: Math.max(1, Math.min(30, Number(args.limit) || 8)),
                minScore: 0.05,
                project: args.project || "",
                includeArchived,
                preferPersistent: true,
                // 归档只在“活跃档全空 + 用户提到从前”时兜底，绝不顶掉活跃结果。
                archivedFallback: !includeArchived && archivedIntent(query),
                state: this._state,
                settings: this._settings,
              });
              if (hits.length === 0) {
                /* 空命中多半是查询词里混进了报错原文 / UI 文案。给一条可执行的降噪建议，
                 * 免得模型转头去猜记忆名（memory_get 猜名必然二次失败）。 */
                const fallback = String(args.query || "")
                  .split(/\s+/)
                  .map((w) => w.replace(/[「」"'“”]/g, ""))
                  .filter((w) => w.length >= 2)
                  .slice(0, 3)
                  .join(" ");
                const hint =
                  fallback && fallback !== String(args.query || "").trim() ? `，可缩窄成『${fallback}』再试` : "";
                return {
                  text: `没有匹配「${args.query}」的记忆。memory_find 只做名称/描述/标签/正文的词面匹配，去掉报错原文和 UI 文案、只留稳定名词（系统名、项目名、设备名、报错码）${hint}；也可以用 memory_list 先看清单。`,
                };
              }
              for (const h of hits) recordRecall(this._state, h.entry, "find", this._settings);
              this.scheduleStateSave();
              const lines = hits.map((h) => {
                const marks = [
                  h.entry.pinned ? "📌" : h.entry.persistent ? "★" : "",
                  h.entry.volatile ? "〔时效·需实测〕" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const tags = tagsOf(h.entry).slice(0, 5).map((t) => "#" + t).join(" ");
                return `- [${h.entry.type}] ${h.entry.id}${h.entry.archived ? "（已归档）" : ""}${marks ? " " + marks : ""}${tags ? " " + tags : ""} score=${h.score.toFixed(2)} r=${h.retrievability.toFixed(2)} — ${snippet(h.entry, 180)}`;
              });
              return { text: lines.join("\n") };
            },
          }),
        );

        register(
          defineTool({
            name: "memory_curate",
            description:
              "整理记忆库：report 看重复/遗忘/超长/持久化报告；archive 归档（可逆，不删除）；restore 恢复；consolidate 让 AI 合并重复条目（apply=true 才落地）；forget 立即执行一次自动遗忘；promote 按使用频率把常用记忆转为持久记忆（超量则降级最久未用的）；topic 把同一标签下的多条持久记忆汇总成专题；subject 让 AI 按“讲同一件事”跨项目归集，生成 专题-<主题>（每个主题只汇总一次，相关原条目全部保留）；topic_custom 手动指定专题名+来源，立刻汇总成 专题-<题目>，不受标签门槛限制。",
            parameters: {
              action: { type: "string", required: true, description: "report | archive | restore | consolidate | forget | promote | topic | subject | topic_custom" },
              names: {
                type: "string",
                description: "archive/restore 用的记忆名（也接受 project/name）；topic 时表示只整理这些标签，逗号分隔。",
              },
              project: { type: "string", description: "限定项目 key。" },
              apply: { type: "boolean", description: "consolidate 时是否真的合并，默认 false（只预览）。" },
              max_pairs: { type: "number", description: "consolidate 最多处理几对，默认 3。" },
              title: { type: "string", description: "topic_custom 用：专题名（≤40 字，不要带“专题-”前缀）。" },
              sources: { type: "array", items: { type: "string" }, description: "topic_custom 用：来源记忆名（项目/名称）；留空 = 全库最近更新的 deep 条。" },
              hint: { type: "string", description: "topic_custom 用：这一专题要重点保留什么（可选）。" },
              deep: { type: "number", description: "topic_custom 用：最多给 AI 读正文原文的条数，默认 8。" },
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
              const action = String(args.action || "").toLowerCase();
              const entries = this.entriesCached();
              if (action === "report") {
                const rep = curateReport(entries, this._state, this._settings, {});
                return { text: renderReport(rep) };
              }
              if (action === "archive" || action === "restore") {
                const names = String(args.names || "").split(/[,，]/).map((s) => s.trim()).filter(Boolean);
                if (!names.length) return { text: "请用 names 指定要处理的记忆名。" };
                const done = [];
                const failed = [];
                /* 名字既接受裸名，也接受 find/list 输出的 `project/name` 复合 id。 */
                const pick = (raw) => {
                  const match = (e) => Boolean(e) && (!args.project || e.project === args.project) && (action === "archive" ? !e.archived : e.archived);
                  const byName = entries.find((e) => e.name === raw && match(e));
                  if (byName) return byName;
                  const byId = findEntryById(entries, raw);
                  return match(byId) ? byId : null;
                };
                for (const raw of names) {
                  const entry = pick(raw);
                  if (!entry) {
                    failed.push(`${raw}（未找到）`);
                    continue;
                  }
                  try {
                    if (action === "archive") archiveEntry(this._root, entry, "manual:tool");
                    else restoreEntry(this._root, entry);
                    done.push(entry.id);
                  } catch (error) {
                    failed.push(`${raw}（${error && error.message}）`);
                  }
                }
                this.invalidate();
                return {
                  text:
                    (done.length ? `${action === "archive" ? "已归档" : "已恢复"} ${done.length} 条：\n- ${done.join("\n- ")}` : "没有变动。") +
                    (failed.length ? `\n失败：${failed.join("；")}` : ""),
                };
              }
              if (action === "forget") {
                const result = await this.runAutoArchive("manual");
                return { text: `自动遗忘已执行：归档 ${result.archived} 条${result.ids && result.ids.length ? "（" + result.ids.join(", ") + "）" : ""}。` };
              }
              if (action === "promote") {
                const result = this.runPromotion("manual");
                const lines = [`持久化检查：升级 ${result.promoted.length} 条，降级 ${result.demoted.length} 条（上限 ${result.cap}）。`];
                if (result.promoted.length) lines.push(`- 新持久：${result.promoted.join(", ")}`);
                if (result.demoted.length) lines.push(`- 已降级：${result.demoted.join(", ")}`);
                return { text: lines.join("\n") };
              }
              if (action === "topic") {
                const onlyTags = String(args.names || "")
                  .split(/[,，]/)
                  .map((s) => s.trim().replace(/^专题-/, ""))
                  .filter(Boolean);
                const result = await this.runTopicSynthesis("manual", onlyTags);
                if (!result.topics.length) {
                  if (result.skipped) return { text: `专题整理跳过：${result.skipped}` };
                  return {
                    text: onlyTags.length
                      ? `专题整理：标签「${onlyTags.join("、")}」没有可整理的候选（不足 3 条，或已有未过期的专题）。`
                      : "目前没有达到门槛（同一标签 ≥3 条记忆）的专题；要指定条目请用 action=topic_custom。",
                  };
                }
                const lines = [`专题整理：生成/更新 ${result.written.length} 条专题记忆。`];
                for (const w of result.written) lines.push(`- ${w.id}（来源 ${w.sources} 条）`);
                if (result.errors && result.errors.length) lines.push(`失败：${result.errors.join("；")}`);
                return { text: lines.join("\n") };
              }
              if (action === "topic_custom") {
                const raw = args.sources;
                const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,，\n]/) : [];
                const res = await this.topicCustom({ title: args.title, sources: list, hint: args.hint, deep: args.deep });
                if (!res.ok) return { text: `手动建专题失败：${res.error && res.error.message ? res.error.message : "未知错误"}` };
                const v = res.value;
                return { text: `已手动生成专题记忆 ${v.id}（${v.sources} 条来源，其中 ${v.depth} 条喂了正文；${v.provider || "?"}/${v.model || "?"}）。原条目全部保留。` };
              }
              if (action === "subject" || action === "subject_topic") {
                const result = await this.runSubjectSynthesis("manual");
                if (!result.groups.length) {
                  if (result.skipped) return { text: `主题归集跳过：${result.skipped}` };
                  const why = result.errors && result.errors.length ? `失败：${result.errors.join("；")}` : "模型没有找出达到门槛（≥3 条）的同主题分组。";
                  return { text: `主题归集：没有新专题。${why}` };
                }
                const lines = [`主题归集：识别 ${result.groups.length} 组，生成/更新 ${result.written.length} 条专题记忆。`];
                for (const g of result.groups) lines.push(`- 「${g.subject}」${g.count} 条来源（${g.projects.join("、")}）`);
                for (const w of result.written) lines.push(`  → ${w.id}（来源 ${w.sources} 条）`);
                if (result.errors && result.errors.length) lines.push(`失败：${result.errors.join("；")}`);
                return { text: lines.join("\n") };
              }
              if (action === "consolidate") {
                const result = await this.consolidate({ apply: Boolean(args.apply), maxPairs: Math.max(1, Math.min(10, Number(args.max_pairs) || 3)), project: args.project || "" });
                return { text: renderConsolidation(result) };
              }
              return { text: "未知 action；可用：report | archive | restore | consolidate | forget | promote | topic | subject | topic_custom。" };
            },
          }),
        );

        register(
          defineTool({
            name: "memory_secret",
            description:
              "管理记忆库的密钥文件（人类可读的 env，唯一主键）。记忆正文只保留 {{secret:KEY}} 引用；list 看脱敏清单，get 显式取值，set 新增/改值，scan 扫描正文把明文凭据脱敏入文件，prune 删除未被引用的条目。",
            parameters: {
              action: { type: "string", required: true, description: "list | get | set | scan | prune" },
              key: { type: "string", description: "get/set 用的主键；set 省略时按值自动生成。" },
              value: { type: "string", description: "set 时的明文值（不会被写进记忆正文）。" },
              kind: { type: "string", description: "可选：token / password / privkey / jwt / url / secret。" },
              note: { type: "string", description: "可选：给人看的说明（如“GitHub 私有仓库推送”）。" },
            },
            output: TEXT_OUTPUT,
            execute: async (args) => {
              const action = String(args.action || "").toLowerCase();
              const file = this.secretFile();
              if (action === "list") {
                const ov = secretsOverview(this._root, file);
                if (!ov.count) return { text: `密钥文件为空：${file}` };
                const lines = ov.entries.map((e) => `- ${e.key} = ${e.masked}${e.refs.length ? "（引用：" + e.refs.join(", ") + "）" : "（未被引用）"}${e.note ? " · " + e.note : ""}`);
                return { text: `密钥文件 ${file}（${ov.count} 条，${ov.unused} 条未引用）：\n${lines.join("\n")}` };
              }
              if (action === "get") {
                const key = String(args.key || "").trim();
                if (!key) return { text: "请用 key 指定主键。" };
                const store = readSecrets(file);
                if (!store.has(key)) return { text: `密钥文件里没有 ${key}。` };
                return { text: `${key}=${store.get(key).value}\n（仅本次显式查看；不要写入记忆正文或日志）` };
              }
              if (action === "set") {
                const value = String(args.value || "");
                if (!value.trim()) return { text: "请用 value 提供明文值。" };
                const store = readSecrets(file);
                let key = String(args.key || "").trim();
                if (!key) key = upsertSecret(store, { value, kind: args.kind || "secret", source: args.note || "tool", project: "" });
                else store.set(key, { key, value, note: args.note || "手工设置", used: new Set() });
                writeSecrets(file, store);
                return { text: `已写入 ${file}：${key}（之后记忆里用 {{secret:${key}}} 引用）。` };
              }
              if (action === "scan") {
                const res = scanStoreSecrets(this._root, file);
                this.invalidate();
                return { text: `扫描 ${res.scanned} 条记忆，脱敏 ${res.redacted} 条${res.keys.length ? "，新增/复用密钥 " + res.keys.join(", ") : ""}。密钥文件：${file}` };
              }
              if (action === "prune") {
                const store = readSecrets(file);
                const ov = secretsOverview(this._root, file);
                const unused = new Set(ov.entries.filter((e) => !e.refs.length).map((e) => e.key));
                for (const key of unused) store.delete(key);
                writeSecrets(file, store);
                return { text: unused.size ? `已删除 ${unused.size} 条未被引用的密钥：${[...unused].join(", ")}` : "没有未被引用的密钥。" };
              }
              return { text: "未知 action；可用：list | get | set | scan | prune。" };
            },
          }),
        );

        this.writeLog(local ? "tools registered (builtin defineTool fallback)" : "tools registered");
      })
      .catch((error) => {
        this._toolState = { registered: 0, skipped: [], error: String((error && error.message) || error) };
        this.writeLog(`tool registration failed: ${this._toolState.error}`);
      });
  }

  /* ------------------------------------------------------------------ */
  /* Remote methods                                                     */
  /* ------------------------------------------------------------------ */

  async overview(request = {}) {
    try {
      const entries = this.entriesCached();
      const project = request && request.project ? request.project : "";
      const active = entries.filter((e) => !e.archived);
      const byType = {};
      for (const e of active) byType[e.type] = (byType[e.type] || 0) + 1;
      const projects = listProjects(entries);
      const archivedByProject = {};
      for (const e of entries) if (e.archived) archivedByProject[e.project] = (archivedByProject[e.project] || 0) + 1;
      const indexText = buildIndexPrompt(entries, this._settings, this._state, project || "global", Date.now());
      const providerList = (() => {
        const llm = this._ctx.get("llm");
        try {
          return llm && typeof llm.listProviders === "function" ? llm.listProviders().map((p) => ({ id: p.id, name: p.name })) : [];
        } catch {
          return [];
        }
      })();
      const route = this.resolveRoute();
      let aiModels = [];
      try {
        const llm = this._ctx.get("llm");
        if (llm && typeof llm.listModels === "function") aiModels = (await llm.listModels()).map((m) => ({ provider: m.provider, id: m.id, name: m.name }));
      } catch {
        aiModels = [];
      }
      return ok({
        home: this._home,
        storageRoot: this._root,
        stateDir: stateDir(this._home),
        settings: this._settings,
        defaults: DEFAULT_SETTINGS,
        counts: {
          active: active.length,
          archived: entries.length - active.length,
          projects: projects.length,
          chars: active.reduce((s, e) => s + e.body.length, 0),
          byType,
          persistent: active.filter((e) => e.persistent || e.pinned).length,
          volatile: active.filter((e) => e.volatile).length,
          topics: active.filter((e) => e.topic).length,
          withHistory: active.filter((e) => e.revisionCount).length,
        },
        promotion: {
          settings: this._settings.promotion,
          plan: (() => {
            try {
              const p = evaluatePromotion(entries, this._state, this._settings);
              return { promote: p.promote.map((e) => e.id), demote: p.demote.map((e) => e.id) };
            } catch {
              return { promote: [], demote: [] };
            }
          })(),
        },
        topics: (() => {
          try {
            return topicCandidates(entries, this._settings).map((t) => ({ topic: t.topic, count: t.count, existing: t.existing }));
          } catch {
            return [];
          }
        })(),
        tags: (() => {
          const counts = new Map();
          for (const e of active) for (const t of tagsOf(e)) counts.set(t, (counts.get(t) || 0) + 1);
          return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 60).map(([tag, count]) => ({ tag, count }));
        })(),
        secrets: (() => {
          try {
            const ov = secretsOverview(this._root, this.secretFile());
            return { ...ov, settings: this._settings.secrets };
          } catch (error) {
            return { file: this.secretFile(), count: 0, unused: 0, entries: [], error: String(error && error.message) };
          }
        })(),
        projects,
        archivedByProject,
        curation: this._state.curation,
        tools: this._toolState || { registered: 0, skipped: [], error: "not started" },
        ai: {
          enabled: this._settings.ai.enabled,
          route,
          providers: providerList,
          models: aiModels,
          callsToday: (this._state.ai && this._state.ai.calls) || 0,
          dailyLimit: this._settings.ai.dailyLimit,
          lastError: this._lastAiError,
        },
        storage: {
          settingsFile: settingsPath(this._home),
          stateFile: statePath(this._home),
          logFile: logPath(this._home),
        },
        indexPreview: indexText,
        indexChars: indexText.length,
        log: this.recentLog(80),
      });
    } catch (error) {
      return fail("overview-failed", error && error.message ? error.message : error);
    }
  }

  async list(request = {}) {
    try {
      const r = request || {};
      const includeArchived = Boolean(r.includeArchived);
      const project = typeof r.project === "string" ? r.project.trim() : "";
      const type = typeof r.type === "string" ? r.type.trim() : "";
      const query = typeof r.query === "string" ? r.query.trim() : "";
      const scope = typeof r.scope === "string" ? r.scope.trim() : "";
      const limit = Math.max(1, Math.min(300, Number(r.limit) || 100));
      const offset = Math.max(0, Number(r.offset) || 0);
      const entries = this.entriesCached();
      let filtered = entries.filter(
        (e) => (includeArchived || !e.archived) && (!project || e.project === project) && (!type || e.type === type),
      );
      // scope：persistent = 只看 ★持久/📌置顶；topic = 只看专题；plain = 只看普通活跃记忆。
      if (scope === "persistent") filtered = filtered.filter((e) => e.persistent || e.pinned);
      else if (scope === "topic") filtered = filtered.filter((e) => Boolean(e.topic));
      else if (scope === "plain") filtered = filtered.filter((e) => !e.persistent && !e.pinned && !e.topic);
      if (query) {
        const q = query.toLowerCase();
        filtered = filtered.filter((e) => (e.name + " " + e.description + " " + e.body).toLowerCase().includes(q));
      }
      filtered.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
      const items = filtered.slice(offset, offset + limit).map((e) => this.toItem(e));
      const projects = listProjects(entries);
      const archivedByProject = {};
      for (const e of entries) if (e.archived) archivedByProject[e.project] = (archivedByProject[e.project] || 0) + 1;
      const stats = {
        total: filtered.length,
        active: entries.filter((e) => !e.archived).length,
        archived: entries.filter((e) => e.archived).length,
        byType: (() => {
          const out = {};
          for (const e of filtered) out[e.type] = (out[e.type] || 0) + 1;
          return out;
        })(),
      };
      return ok({
        items,
        total: filtered.length,
        offset,
        limit,
        projects,
        archivedByProject,
        stats,
        types: MEMORY_TYPES,
        globalProject: GLOBAL_PROJECT,
      });
    } catch (error) {
      return fail("list-failed", error && error.message ? error.message : error);
    }
  }

  async get(request = {}) {
    try {
      const entries = this.entriesCached();
      const entry = findEntryById(entries, request && request.id);
      if (!entry) return fail("not-found", "记忆不存在或已删除");
      return ok({ item: this.toItem(entry, { body: true }), curve: decayCurve(entry, this._state, this._settings) });
    } catch (error) {
      return fail("get-failed", error && error.message ? error.message : error);
    }
  }

  async create(request = {}) {
    try {
      const r = request || {};
      if (!r.name) return fail("invalid-name", "名称不能为空");
      const entry = writeMemory(this._root, {
        project: r.project || GLOBAL_PROJECT,
        name: r.name,
        description: r.description || "",
        type: r.type || "other",
        body: r.body || "",
        origin: r.origin || "user",
        pinned: Boolean(r.pinned),
        persistent: typeof r.persistent === "boolean" ? r.persistent : undefined,
        volatile: typeof r.volatile === "boolean" ? r.volatile : undefined,
        topic: r.topic || "",
        tags: Array.isArray(r.tags) ? r.tags : String(r.tags || "").split(/[,，\s]+/).filter(Boolean),
        reason: r.reason || "ui create",
        secretFile: this.secretFile(),
      });
      this.invalidate();
      this.writeLog(`ui create ${entry.id}`);
      return ok({ item: this.toItem(entry, { body: true }) });
    } catch (error) {
      return fail("create-failed", error && error.message ? error.message : error);
    }
  }

  async update(request = {}) {
    try {
      const r = request || {};
      const entries = this.entriesCached();
      const entry = findEntryById(entries, r.id);
      if (!entry) return fail("not-found", "记忆不存在或已删除");
      const nextProject = r.project || entry.project;
      const nextName = r.name || entry.name;
      const renamed = nextProject !== entry.project || nextName !== entry.name;
      if (renamed) {
        const clash = findEntry(entries, nextProject, nextName);
        if (clash && clash.id !== entry.id) return fail("name-taken", `已存在 ${nextProject}/${nextName}`);
      }
      const stored = writeMemory(this._root, {
        project: nextProject,
        name: nextName,
        description: r.description ?? entry.description,
        type: r.type || entry.type,
        body: r.body ?? entry.current,
        origin: r.origin || entry.origin,
        pinned: typeof r.pinned === "boolean" ? r.pinned : entry.pinned,
        persistent: typeof r.persistent === "boolean" ? r.persistent : entry.persistent,
        volatile: typeof r.volatile === "boolean" ? r.volatile : entry.volatile,
        topic: typeof r.topic === "string" ? r.topic : entry.topic,
        tags: Array.isArray(r.tags) ? r.tags : entry.tags,
        createdAt: entry.createdAt,
        reason: r.reason || "ui update",
        secretFile: this.secretFile(),
      });
      if (renamed) deleteMemoryFile(this._root, entry);
      this.invalidate();
      this.writeLog(`ui update ${entry.id}${renamed ? " -> " + stored.id : ""}`);
      return ok({ item: this.toItem(stored, { body: true }) });
    } catch (error) {
      return fail("update-failed", error && error.message ? error.message : error);
    }
  }

  async deleteMemory(request = {}) {
    try {
      const entry = findEntryById(this.entriesCached(), request && request.id);
      if (!entry) return fail("not-found", "记忆不存在或已删除");
      const deleted = deleteMemoryFile(this._root, entry);
      this.invalidate();
      this.writeLog(`ui delete ${entry.id}`);
      return ok({ deleted });
    } catch (error) {
      return fail("delete-failed", error && error.message ? error.message : error);
    }
  }

  async archive(request = {}) {
    try {
      const ids = Array.isArray(request && request.ids) ? request.ids : request && request.id ? [request.id] : [];
      if (!ids.length) return fail("invalid-request", "缺少 id/ids");
      const entries = this.entriesCached();
      const done = [];
      const failed = [];
      for (const id of ids) {
        const entry = findEntryById(entries, id);
        if (!entry || entry.archived) {
          failed.push(`${id}（不存在或已归档）`);
          continue;
        }
        try {
          archiveEntry(this._root, entry, (request && request.reason) || "manual");
          done.push(entry.id);
        } catch (error) {
          failed.push(`${id}（${error && error.message}）`);
        }
      }
      this.invalidate();
      if (done.length) this.writeLog(`ui archive ${done.join(", ")}`);
      return ok({ archived: done.length, ids: done, failed });
    } catch (error) {
      return fail("archive-failed", error && error.message ? error.message : error);
    }
  }

  async restore(request = {}) {
    try {
      const ids = Array.isArray(request && request.ids) ? request.ids : request && request.id ? [request.id] : [];
      if (!ids.length) return fail("invalid-request", "缺少 id/ids");
      const entries = this.entriesCached();
      const done = [];
      const failed = [];
      for (const id of ids) {
        const entry = findEntryById(entries, id);
        if (!entry || !entry.archived) {
          failed.push(`${id}（不存在或未归档）`);
          continue;
        }
        try {
          restoreEntry(this._root, entry);
          done.push(entry.id);
        } catch (error) {
          failed.push(`${id}（${error && error.message}）`);
        }
      }
      this.invalidate();
      if (done.length) this.writeLog(`ui restore ${done.join(", ")}`);
      return ok({ restored: done.length, ids: done, failed });
    } catch (error) {
      return fail("restore-failed", error && error.message ? error.message : error);
    }
  }

  async search(request = {}) {
    try {
      const r = request || {};
      const results = search(this.entriesCached(), String(r.query || ""), {
        limit: Math.max(1, Math.min(100, Number(r.limit) || 30)),
        minScore: Number(r.minScore) || 0.05,
        project: r.project || "",
        includeArchived: Boolean(r.includeArchived),
        state: this._state,
        settings: this._settings,
      });
      return ok({
        hits: results.map((h) => ({ ...this.toItem(h.entry), score: Math.round(h.score * 1000) / 1000, relevance: Math.round(h.relevance * 1000) / 1000 })),
        total: results.length,
      });
    } catch (error) {
      return fail("search-failed", error && error.message ? error.message : error);
    }
  }

  async report(request = {}) {
    try {
      const rep = curateReport(this.entriesCached(), this._state, this._settings, {});
      if (request && request.project) {
        rep.duplicates = rep.duplicates.filter((d) => d.a.project === request.project && d.b.project === request.project);
        rep.forgetting = rep.forgetting.filter((f) => f.project === request.project);
      }
      return ok({ report: rep, text: renderReport(rep) });
    } catch (error) {
      return fail("report-failed", error && error.message ? error.message : error);
    }
  }

  async proposeMerge(request = {}) {
    try {
      const r = request || {};
      const entries = this.entriesCached();
      const a = findEntryById(entries, r.a);
      const b = findEntryById(entries, r.b);
      if (!a || !b) return fail("not-found", "两条记忆必须都存在");
      if (a.id === b.id) return fail("invalid-request", "不能合并自己");
      const proposal = await this.propose(a, b);
      return ok({ proposal });
    } catch (error) {
      this._lastAiError = String(error && error.message ? error.message : error);
      return fail("merge-propose-failed", this._lastAiError);
    }
  }

  async applyMerge(request = {}) {
    try {
      const r = request || {};
      const entries = this.entriesCached();
      const a = findEntryById(entries, r.a);
      const b = findEntryById(entries, r.b);
      if (!a || !b || a.id === b.id) return fail("not-found", "两条记忆必须都存在且不同");
      const merged = {
        name: String(r.name || a.name).trim(),
        description: String(r.description || a.description).trim(),
        type: MEMORY_TYPES.includes(r.type) ? r.type : a.type,
        body: String(r.body || a.body).replace(/\r\n/g, "\n").trim(),
        reason: String(r.reason || "manual-merge").slice(0, 300),
      };
      if (!merged.body) return fail("invalid-request", "合并正文不能为空");
      const result = this.applyMergeProposal(a, b, merged);
      this._state.curation.mergesToday = (this._state.curation.mergesToday || 0) + 1;
      this.scheduleStateSave();
      return ok({ item: this.toItem(result.entry, { body: true }), archived: [a.id, b.id] });
    } catch (error) {
      return fail("merge-failed", error && error.message ? error.message : error);
    }
  }

  async consolidate(request = {}) {
    const r = request || {};
    const apply = Boolean(r.apply);
    const maxPairs = Math.max(1, Math.min(10, Number(r.maxPairs) || 3));
    const threshold = Number(r.threshold) || this._settings.ai.mergeThreshold;
    const proposals = [];
    const applied = [];
    const errors = [];
    if (!this._settings.ai.enabled) return ok({ proposals, applied, errors, skipped: "ai-disabled" });
    const entries = this.entriesCached();
    const pairs = mergeCandidates(entries, this._settings, {
      threshold,
      limit: maxPairs,
      includeProtected: false,
      project: r.project || "",
    });
    if (pairs.length === 0) return ok({ proposals, applied, errors, pairs: 0 });
    for (const pair of pairs) {
      const a = findEntryById(entries, pair.a.id);
      const b = findEntryById(entries, pair.b.id);
      if (!a || !b) continue;
      try {
        const proposal = await this.propose(a, b);
        proposals.push(proposal);
        if (apply && proposal.merge) {
          const res = this.applyMergeProposal(a, b, proposal);
          applied.push(res.entry.id);
          this._state.curation.mergesToday = (this._state.curation.mergesToday || 0) + 1;
          this.scheduleStateSave();
        }
      } catch (error) {
        const message = String(error && error.message ? error.message : error);
        errors.push({ pair: pair.a.id + " + " + pair.b.id, message });
        this._lastAiError = message;
        this.writeLog(`consolidate failed for ${pair.a.id} + ${pair.b.id}: ${message}`);
        // A route/credential failure will repeat for every pair; stop early.
        if (/未配置|未注册|没有可用的 llm/.test(message)) break;
      }
    }
    this._state.curation.lastRunAt = Date.now();
    if (applied.length) this._state.curation.lastMergeAt = Date.now();
    this.scheduleStateSave();
    return ok({ proposals, applied, errors, pairs: pairs.length });
  }

  async recallTest(request = {}) {
    try {
      const r = request || {};
      const query = String(r.query || "").slice(0, 4000);
      if (!query.trim()) return ok({ hits: [] });
      const project = r.project || "";
      const hits = search(this.entriesCached(), query, {
        limit: Math.max(1, Math.min(20, Number(r.limit) || 6)),
        minScore: Number(r.minScore) || this._settings.recall.minScore,
        minRelevance: Number(r.minRelevance) || this._settings.recall.minRelevance,
        project,
        includeArchived: Boolean(r.includeArchived),
        preferPersistent: r.preferPersistent !== false,
        archivedFallback: !r.includeArchived && archivedIntent(query),
        state: this._state,
        settings: this._settings,
      });
      return ok({
        hits: hits.map((h) => ({
          id: h.entry.id,
          name: h.entry.name,
          type: h.entry.type,
          project: h.entry.project,
          score: Math.round(h.score * 1000) / 1000,
          relevance: Math.round(h.relevance * 1000) / 1000,
          retrievability: Math.round(h.retrievability * 100) / 100,
          snippet: snippet(h.entry, 260),
        })),
      });
    } catch (error) {
      return fail("recall-test-failed", error && error.message ? error.message : error);
    }
  }

  /* ------------------------------------------------------------------ */
  /* promotion / topics / secrets (Settings UI + tools)                  */
  /* ------------------------------------------------------------------ */

  async promote() {
    try {
      const result = this.runPromotion("ui");
      return ok(result);
    } catch (error) {
      return fail("promote-failed", error && error.message ? error.message : error);
    }
  }

  async topics(request = {}) {
    try {
      const entries = this.entriesCached();
      const candidates = topicCandidates(entries, this._settings);
      const existing = entries
        .filter((e) => !e.archived && e.topic)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((e) => ({ id: e.id, name: e.name, topic: e.topic, sources: (e.sources || []).length, project: e.project, updatedAt: e.updatedAt }));
      if (request && request.run) {
        const result = await this.runTopicSynthesis("ui");
        return ok({ ...result, candidates, existing });
      }
      return ok({ candidates, existing, settings: this._settings.topics });
    } catch (error) {
      return fail("topics-failed", error && error.message ? error.message : error);
    }
  }

  /**
   * Subject rollup (`专题-<主题>`) — LLM groups active memories by subject across
   * projects. `run: true` performs one rollup; otherwise it only reports state.
   */
  async subjectTopics(request = {}) {
    try {
      const entries = this.entriesCached();
      const existing = entries
        .filter((e) => !e.archived && e.topic)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((e) => ({ id: e.id, name: e.name, topic: e.topic, sources: (e.sources || []).length, project: e.project, updatedAt: e.updatedAt }));
      const pack = buildSubjectCards(entries, { maxCards: (this._settings.topics.subject || {}).maxCards });
      if (request && request.run) {
        const result = await this.runSubjectSynthesis("ui");
        return ok({ ...result, existing, cards: { total: pack.total, offered: pack.cards.length, truncated: pack.truncated } });
      }
      return ok({ existing, settings: this._settings.topics, cards: { total: pack.total, offered: pack.cards.length, truncated: pack.truncated } });
    } catch (error) {
      return fail("subject-topics-failed", error && error.message ? error.message : error);
    }
  }

  /**
   * Manual topic: user names the title and (optionally) the source ids; the LLM
   * summarizes them into one `专题-<title>` memory. Skips the tag-cluster gate on
   * purpose — that gate needs >= minSources persistent memories sharing one tag,
   * which is exactly what a hand-picked topic does not have.
   */
  async topicCustom(request = {}) {
    try {
      const title = String((request && request.title) || "").trim();
      if (!title) return fail("bad-request", "需要 title（专题名）");
      if (title.length > 40) return fail("bad-request", "title 最长 40 字");
      const cfg = this._settings.topics;
      if (!cfg.enabled) return fail("topics-disabled", "专题汇总已在设置里关闭");
      if (!this._settings.ai.enabled) return fail("ai-disabled", "未开启 AI 整理（设置 → 记忆库 → 允许调用 AI）");
      if (this._aiBusy) return fail("busy", "AI 正忙，稍后再试");

      const ids = (Array.isArray(request.sources) ? request.sources : []).map((s) => String(s).trim()).filter(Boolean);
      const entries = this.entriesCached();
      const wanted = new Set(ids);
      const picked = entries.filter((e) => !e.archived && (ids.length ? wanted.has(e.id) : true));
      if (!picked.length) return fail("no-sources", "没有找到可用的来源记忆（检查 sources 里的 项目/名称）");
      const deep = Math.max(0, Math.min(60, Number(request.deep) || 8));
      const deepSet = new Set([...picked].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, deep).map((e) => e.id));
      const sources = [...picked].sort((a, b) => (deepSet.has(b.id) ? 1 : 0) - (deepSet.has(a.id) ? 1 : 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
      const topicKey = String(request.key || title).toLowerCase();

      this._aiBusy = true;
      try {
        const { text, provider, model } = await this.callLlm(this.buildTopicPrompt(title, sources, { kind: "custom", hint: String(request.hint || "") }), {
          maxTokens: Math.max(16000, this._settings.ai.maxTokens),
        });
        const parsed = extractJson(text);
        if (!parsed || !String(parsed.body || "").trim()) throw new Error("模型没有返回可解析的专题 JSON");
        const existing = entries.find((e) => !e.archived && e.topic === topicKey);
        const entry = this.writeTopicMemory({
          topicKey,
          fallbackName: `专题-${title}`,
          sources,
          existing,
          parsed,
          reason: "manual",
          provider,
          model,
        });
        this.writeLog(`topic custom ${title} -> ${entry.id} (${sources.length} sources)`);
        return ok({ id: entry.id, title, sources: sources.length, depth: [...deepSet].length, provider, model });
      } finally {
        this._aiBusy = false;
        this.invalidate();
      }
    } catch (error) {
      return fail("topic-custom-failed", error && error.message ? error.message : error);
    }
  }

  async secrets() {
    try {
      const file = this.secretFile();
      const overview = secretsOverview(this._root, file);
      return ok({ ...overview, settings: this._settings.secrets });
    } catch (error) {
      return fail("secrets-failed", error && error.message ? error.message : error);
    }
  }

  /** Explicit reveal: returns one value; never part of list/get payloads. */
  async revealSecret(request = {}) {
    try {
      const key = String((request && request.key) || "").trim();
      const store = readSecrets(this.secretFile());
      if (!store.has(key)) return fail("not-found", `没有密钥 ${key}`);
      this.writeLog(`secret reveal ${key}`);
      return ok({ key, value: store.get(key).value });
    } catch (error) {
      return fail("reveal-failed", error && error.message ? error.message : error);
    }
  }

  async setSecret(request = {}) {
    try {
      const r = request || {};
      const value = String(r.value || "");
      if (!value.trim()) return fail("invalid-request", "value 不能为空");
      const file = this.secretFile();
      const store = readSecrets(file);
      let key = String(r.key || "").trim();
      if (!key) key = upsertSecret(store, { value, kind: r.kind || "secret", source: "ui", project: "", note: r.note || "" });
      else {
        const prev = store.get(key) || {};
        store.set(key, {
          key,
          value,
          note: String(r.note || prev.note || "手工设置").slice(0, 120),
          used: prev.used instanceof Set ? prev.used : new Set(),
        });
      }
      writeSecrets(file, store);
      this.writeLog(`secret set ${key}`);
      return ok({ key });
    } catch (error) {
      return fail("set-secret-failed", error && error.message ? error.message : error);
    }
  }

  async removeSecret(request = {}) {
    try {
      const key = String((request && request.key) || "").trim();
      const file = this.secretFile();
      const store = readSecrets(file);
      if (!store.has(key)) return fail("not-found", `没有密钥 ${key}`);
      store.delete(key);
      writeSecrets(file, store);
      this.writeLog(`secret removed ${key}`);
      return ok({ key });
    } catch (error) {
      return fail("remove-secret-failed", error && error.message ? error.message : error);
    }
  }

  async scanSecrets() {
    try {
      const res = scanStoreSecrets(this._root, this.secretFile());
      this.invalidate();
      return ok(res);
    } catch (error) {
      return fail("scan-failed", error && error.message ? error.message : error);
    }
  }

  async pruneSecrets() {
    try {
      const file = this.secretFile();
      const store = readSecrets(file);
      const ov = secretsOverview(this._root, file);
      const unused = ov.entries.filter((e) => !e.refs.length).map((e) => e.key);
      for (const key of unused) store.delete(key);
      writeSecrets(file, store);
      return ok({ removed: unused });
    } catch (error) {
      return fail("prune-failed", error && error.message ? error.message : error);
    }
  }

  async getSettings() {
    try {
      return ok({ settings: this._settings, root: this._root, defaults: DEFAULT_SETTINGS });
    } catch (error) {
      return fail("settings-failed", error && error.message ? error.message : error);
    }
  }

  async setSettings(request = {}) {
    try {
      const r = request || {};
      const patch = {};
      if (typeof r.storageRoot === "string" && r.storageRoot.trim()) patch.storageRoot = r.storageRoot.trim();
      for (const key of ["index", "recall", "forgetting", "promotion", "tags", "volatile", "topics", "secrets", "ai"]) {
        if (r[key] && typeof r[key] === "object") patch[key] = r[key];
      }
      if (patch.storageRoot) {
        const probe = normalizeSettings({ storageRoot: patch.storageRoot }, this._home);
        const next = resolveStorageRoot(this._home, probe);
        if (existsSync(next) && !statSync(next).isDirectory()) throw new Error(`目标不是目录：${next}`);
      }
      const prevSecret = this.secretFile();
      saveSettings(this._home, patch);
      this._settings = loadSettings(this._home, this._rowConfig);
      this._root = resolveStorageRoot(this._home, this._settings);
      resetAliasCache();
      this._secretFilePath = "";
      this.ensureStore();
      const nextSecret = this.secretFile();
      this.relocateSecrets(prevSecret, nextSecret);
      this.invalidate();
      this.writeLog(`settings updated: root=${this._root} secrets=${this.secretFile()}`);
      const entries = this.entriesCached();
      return ok({
        settings: this._settings,
        root: this._root,
        counts: { active: entries.filter((e) => !e.archived).length, archived: entries.filter((e) => e.archived).length },
      });
    } catch (error) {
      return fail("settings-failed", error && error.message ? error.message : error);
    }
  }

  async resetSettings() {
    try {
      const keepRoot = this._settings.storageRoot;
      const prevSecret = this.secretFile();
      saveSettings(this._home, { ...structuredClone(DEFAULT_SETTINGS), storageRoot: keepRoot });
      this._settings = loadSettings(this._home, this._rowConfig);
      this._root = resolveStorageRoot(this._home, this._settings);
      resetAliasCache();
      this._secretFilePath = "";
      this.ensureStore();
      this.relocateSecrets(prevSecret, this.secretFile());
      this.invalidate();
      this.writeLog("settings reset to defaults");
      return ok({ settings: this._settings, root: this._root });
    } catch (error) {
      return fail("settings-failed", error && error.message ? error.message : error);
    }
  }

  async testAi() {
    try {
      const { text, provider, model } = await this.callLlm("这是一次连通性测试。请只回复：OK", { maxTokens: 32, temperature: 0 });
      return ok({ provider, model, reply: text.trim().slice(0, 200) });
    } catch (error) {
      this._lastAiError = String(error && error.message ? error.message : error);
      return fail("ai-test-failed", this._lastAiError);
    }
  }

  async log(request = {}) {
    try {
      const limit = Math.max(1, Math.min(300, Number(request && request.limit) || 80));
      return ok({ lines: this.recentLog(limit) });
    } catch (error) {
      return fail("log-failed", error && error.message ? error.message : error);
    }
  }
}

/* ------------------------------------------------------------------ */
/* formatting helpers                                                  */
/* ------------------------------------------------------------------ */

function extractJson(text) {
  const s = String(text || "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/gi;
  const candidates = [];
  for (const m of s.matchAll(fenced)) candidates.push(m[1]);
  candidates.push(s);
  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if (first >= 0 && last > first) candidates.push(s.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const value = JSON.parse(c.trim());
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {
      /* next */
    }
  }
  return null;
}

export function renderReport(rep) {
  const c = rep.counts;
  const lines = [
    `记忆库：${c.active} 条活跃 / ${c.archived} 条归档 / ${c.projects} 个项目 / 正文约 ${rep.storageChars} 字`,
    `重复候选 ${c.duplicates} 对；遗忘候选 ${c.forgetting} 条；超长 ${c.oversized} 条；超量项目 ${c.overflowProjects} 个。`,
  ];
  if (rep.duplicates.length) {
    lines.push("", "重复候选：");
    for (const d of rep.duplicates.slice(0, 10)) lines.push(`- ${d.a.id} ↔ ${d.b.id}（相似度 ${d.similarity}）`);
  }
  if (rep.forgetting.length) {
    lines.push("", "遗忘候选（按记忆强度从低到高）：");
    for (const f of rep.forgetting.slice(0, 12)) {
      lines.push(
        `- ${f.project}/${f.name} [${f.type}] R=${f.retrievability} 闲置 ${f.idleDays} 天${f.eligible ? "（可归档）" : ""}${f.pinned ? " 📌" : ""}`,
      );
    }
  }
  if (rep.oversized.length) {
    lines.push("", "超长条目：");
    for (const o of rep.oversized.slice(0, 8)) lines.push(`- ${o.project}/${o.name}：${o.chars} 字`);
  }
  return lines.join("\n");
}

export function renderConsolidation(result) {
  if (result.skipped) return `整理跳过：${result.skipped}`;
  const lines = [`AI 整理：检查 ${result.pairs ?? "?"} 对候选，返回 ${result.proposals.length} 个建议，落地 ${result.applied.length} 条。`];
  for (const p of result.proposals) {
    lines.push(
      `- ${p.merge ? "建议合并" : "不建议合并"}：${p.a.name} + ${p.b.name}（${p.merge ? `→ ${p.name}` : p.reason}）`,
    );
  }
  if (result.errors.length) {
    lines.push("失败：");
    for (const e of result.errors) lines.push(`- ${e.pair}：${e.message}`);
  }
  return lines.join("\n");
}

/** `/memory-topic` 的结果文案。 */
export function renderSubjectRun(result) {
  if (!result) return "专题归集没有返回结果。";
  if (result.skipped) {
    const why = {
      disabled: "设置 → 记忆库 → 专题里关掉了「按主题归集」",
      "ai-disabled": "AI 功能未启用（设置 → 记忆库 → AI）",
      busy: "已有一轮 AI 任务在跑，等它结束再来",
      "not-enough-cards": "活跃记忆太少，凑不出一组",
    };
    return `专题归集跳过：${why[result.skipped] || result.skipped}`;
  }
  const written = Array.isArray(result.written) ? result.written : [];
  const groups = Array.isArray(result.groups) ? result.groups : [];
  const errors = Array.isArray(result.errors) ? result.errors : [];
  const lines = [];
  if (written.length) {
    lines.push(`专题归集完成：新建/更新 ${written.length} 个专题。`);
    for (const w of written) {
      const projects = Array.isArray(w.projects) ? w.projects.join(" / ") : "";
      lines.push(`- 专题-${w.subject} ← ${w.sources} 条来源${projects ? `（${projects}）` : ""}`);
    }
  } else {
    lines.push(`专题归集完成：没有新专题（模型给了 ${groups.length} 组，都还没到最低来源数、或专题刚刷新过）。`);
  }
  if (errors.length) {
    lines.push("", "失败：");
    for (const e of errors) lines.push(`- ${e}`);
  }
  return lines.join("\n");
}

/** `/memory-topics` 的列表文案。 */
export function renderTopicList(entries) {
  const topics = (Array.isArray(entries) ? entries : []).filter((e) => e && !e.archived && e.topic);
  if (!topics.length) return "现在还没有专题：用 /memory-topic 跑一次归集。";
  const lines = [`当前 ${topics.length} 个专题：`];
  for (const t of topics.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
    const n = Array.isArray(t.sources) ? t.sources.length : 0;
    lines.push(`- ${t.name} ← ${n} 条来源${t.persistent ? " ★" : ""}`);
  }
  lines.push("", "专题正文是汇总，细节按 sources 里的 id 去查原文。");
  return lines.join("\n");
}

export default SmartMemoryService;
