/**
 * dsh-smart-memory — memory-core.mjs
 *
 * Dependency-free core of the smart memory store. Imported by the Host half
 * (`index.js`), the standalone test suite (`test/core.test.mjs`), and nothing
 * else, so every byte here must stay plain Node ESM without DSH or third-party
 * imports.
 *
 * Storage layout (compatible with `@duke-dsh-plugins/dsh-memory-manager`, so an
 * existing store keeps working untouched):
 *
 *   <storageRoot>/
 *     projects/<projectKey>/
 *       memory/<name>.md         one memory per file (YAML frontmatter + body)
 *       MEMORY.md                regenerated index
 *       memory_summary.md        regenerated summary
 *     archive/<projectKey>/<name>.md   cold storage (reversible, never deleted)
 *
 * Sidecar state (outside the vault, so Obsidian/git sync stays clean):
 *
 *   <DSH_HOME>/state/dsh-smart-memory/
 *     settings.json     UI-owned settings (overrides the plugin row config)
 *     state.json        usage counts, forgetting strength, curation history
 *     curation.log      append-only audit log of merges / archives
 *
 * Retrieval model (adapted from Generative Agents' recency*relevance*importance
 * and Mem0's "compare against existing, then decide" idea):
 *
 *   relevance = Σ_t idf(t) * fieldWeight(t) / Σ_t idf(t)      // weighted coverage
 *   score     = relevance^1.5 * recency * importance * usage * projectBonus
 *
 * Forgetting model (Ebbinghaus): each memory has a half-life in days derived
 * from its type; every successful recall (injection / find / get) multiplies the
 * half-life (spacing effect), so frequently used memories decay slower:
 *
 *   retrievability R(t) = 0.5 ^ (idleDays / halfLife)
 *   decayScore        = R * importance
 *
 * Low-score memories of non-protected types are archived (moved to `archive/`),
 * never deleted, and can be restored from the Settings page at any time.
 */

import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { readSecrets, writeSecrets, redactText, detectSecrets, secretRefs, markUsage, maskValue, upsertSecret, SECRET_FILE, SECRET_MD_FILE } from "./secrets.mjs";

// Convenience re-exports so the Host half and the tests only import this module.
export { readSecrets, writeSecrets, redactText, detectSecrets, secretRefs, maskValue, markUsage, upsertSecret, SECRET_FILE, SECRET_MD_FILE };
export { revealText, secretKey, SECRET_REF_PREFIX, SECRET_KINDS, kindToken } from "./secrets.mjs";

export const MEMORY_TYPES = ["user", "feedback", "reference", "project", "other"];
export const GLOBAL_PROJECT = "global";
export const INDEX_FILE = "MEMORY.md";
export const SUMMARY_FILE = "memory_summary.md";
/** Optional cwd → project-key mapping, read from `<storageRoot>/project-aliases.json`. */
export const PROJECT_ALIASES_FILE = "project-aliases.json";
/**
 * Markdown-first project alias table. `<storageRoot>/记忆约定.md` 里写
 * `- <路径> => <域>` 或两列表格即可；它比 JSON 更适合留在 Obsidian 里阅读，
 * 也是「只依赖 md」模式下的默认位置。JSON 仍作为兼容兜底。
 */
export const MEMORY_CONVENTION_FILE = "记忆约定.md";
export const ARCHIVE_DIR = "archive";
export const STATE_FILE = "state.json";
export const SETTINGS_FILE = "settings.json";
export const LOG_FILE = "curation.log";

/** Files that are generated indexes, never memories. */
const INDEX_FILES = new Set([INDEX_FILE, SUMMARY_FILE]);

export const TYPE_IMPORTANCE = { user: 1.25, feedback: 1.3, project: 1.12, reference: 1.0, other: 0.9 };

export const DEFAULT_SETTINGS = {
  version: 1,
  /** Absolute path of the markdown store. Empty = `<DSH_HOME>/memories`. */
  storageRoot: "",
  index: {
    enabled: true,
    /* 316 条活跃记忆时 24 条只覆盖 8%，新存的条目常被挤掉（真实案例：鼠须管繁体
     * 的结论存下后下一轮根本没进索引）。放宽到 40 条 / 9000 字符，约 +700 tokens。 */
    maxItemsPerSection: 40,
    maxChars: 9000,
    includeGlobal: true,
    showTags: true,
  },
  recall: {
    enabled: true,
    topK: 4,
    minScore: 0.25,
    minRelevance: 0.5,
    maxChars: 1400,
    snippetChars: 220,
    maxQueryChars: 1500,
    crossProject: true,
  },
  forgetting: {
    enabled: true,
    halfLifeDays: { user: 365, feedback: 365, project: 210, reference: 150, other: 90 },
    recallBoost: 0.5,
    archiveBelow: 0.12,
    minIdleDays: 180,
    maxActivePerProject: 240,
    autoArchive: true,
    maxPerRun: 5,
    types: ["reference", "other"],
    protectTypes: ["user", "feedback"],
  },
  /** Usage-driven promotion to "persistent" (never auto-forgotten). */
  promotion: {
    enabled: true,
    minRecalls: 8,
    maxPersistent: 40,
    demoteIdleDays: 90,
    recencyHalfLifeDays: 60,
  },
  /** Automatic tags written into frontmatter and MEMORY.md. */
  tags: {
    auto: true,
    max: 8,
  },
  /** Time-sensitive facts get a callout and must be re-measured before use. */
  volatile: {
    enabled: true,
    autoDetect: true,
    extraHalfLifeFactor: 0.6,
  },
  /** Persistent memories sharing a tag get summarized into a topic memory. */
  topics: {
    enabled: true,
    minSources: 3,
    maxPerRun: 1,
    refreshDays: 14,
    /**
     * 泛标签过滤：一个标签出现在超过 skipTagCount 条活跃记忆里就不再参与专题聚合，
     * 否则 `pc` / `dsh` 这类全领域标签会合出「专题-pc」这种废话。
     */
    skipTagCount: 40,
    /** 额外排除的标签（逗号分隔，永远不参与聚合）。 */
    skipTags: [],
    /**
     * 主题归集：把全部活跃记忆的「名称+摘要」交给模型做语义分组，找出讲同一件事的条目
     * （例如散落多处的「本机硬件配置」），再逐组汇总成 `专题-<主题>`。跨项目、手动触发。
     */
    subject: {
      enabled: true,
      minSources: 3,
      maxGroups: 6,
      maxCards: 260,
      refreshDays: 30,
      auto: false,
    },
  },
  /**
   * Credentials never stay in a memory body: they are replaced by
   * `{{secret:KEY}}` and stored in one human-readable env file, keyed by a
   * stable unique primary key.
   */
  secrets: {
    enabled: true,
    file: "",
    redactOnWrite: true,
    // 存量扫描会重写 200+ 个记忆文件（Obsidian 同步会抖动），默认交给设置页手动触发。
    autoScan: false,
    revealInGet: false,
    pruneUnused: false,
  },
  ai: {
    enabled: true,
    provider: "",
    model: "",
    maxTokens: 8000,
    temperature: 0.2,
    mergeThreshold: 0.62,
    maxMergesPerRun: 2,
    dailyLimit: 30,
    autoMerge: true,
    scheduleHours: 24,
  },
};

/* ------------------------------------------------------------------ */
/* paths & settings                                                    */
/* ------------------------------------------------------------------ */

/** Resolve the DSH home directory (same rule as @deepseek-ai/dsh-home-paths). */
export function resolveDshHome() {
  const env = process.env.DSH_HOME && process.env.DSH_HOME.trim();
  return env && env.length > 0 ? env : join(homedir(), ".dsh");
}

/** `true` on filesystems that fold case (Windows, default macOS). */
export const CASE_INSENSITIVE_FS = process.platform === "win32" || process.platform === "darwin";

/** Windows device names that cannot be used as a file stem. */
const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** Sanitize a name / project key into one safe path segment (CJK survives). */
export function sanitizeSegment(input, fallback = "") {
  const value = String(input ?? "").normalize("NFC").trim();
  const out = value
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/[^\p{L}\p{N}_\-. ]+/gu, "-")
    .replace(/[\s.]+$/g, "")
    .replace(/-+/g, "-")
    .replace(/^[-\s]+|[-\s]+$/g, "")
    .slice(0, 80)
    .trim();
  if (!out || out === "." || out === "..") return fallback;
  return RESERVED_NAMES.test(out) ? out + "_" : out;
}

/**
 * Read the optional cwd → project alias table shipped with the memory store.
 *
 * Shape (either flat or wrapped):
 *   { "D:\\Project": "home-pc", "Project": "home-pc", "/home/me/项目": "dsh" }
 *   { "aliases": { ... } }
 *
 * Keys hold either a full path prefix or a bare basename; matching is
 * case-insensitive because Windows and default macOS fold case. Missing or
 * broken file = no aliases, never an error.
 */
/**
 * Parse `路径 => 域` 列表或两列表格。表格必须两列以上；表头与分隔行跳过。
 * 路径里允许出现表格竖线以外的任意字符，反引号会被剥掉。
 */
export function parseAliasTable(text) {
  const out = {};
  let inCode = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (/^```/.test(line)) {
      inCode = !inCode;
      continue;
    }
    if (inCode || !line) continue;
    if (/^[-*+]\s+/.test(line)) {
      const m = /^[-*+]\s+`?(.+?)`?\s*(?:=>|→|＝>)\s*`?([^\s`]+)`?\s*$/.exec(line);
      if (m) out[m[1].trim()] = m[2].trim();
      continue;
    }
    if (line.startsWith("|")) {
      const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
      if (cells.length < 2) continue;
      if (/^[-: ]+$/.test(cells[0])) continue;
      if (cells[0] === "路径" || cells[1] === "域") continue;
      const key = cells[0].replace(/^`+|`+$/g, "").trim();
      const value = cells[1].replace(/^`+|`+$/g, "").trim();
      if (key && value) out[key] = value;
    }
  }
  return out;
}

/**
 * cwd → project alias table.
 *
 * Markdown first (`记忆约定.md`, keeps the store pure markdown and readable in
 * Obsidian), then the legacy `project-aliases.json` for already-deployed
 * machines. Missing/broken files are never an error.
 */
export function loadProjectAliases(root) {
  const out = {};
  try {
    const md = readTextSafe(join(root, MEMORY_CONVENTION_FILE));
    if (md) Object.assign(out, parseAliasTable(md));
  } catch {
    /* ignore */
  }
  try {
    const text = readTextSafe(join(root, PROJECT_ALIASES_FILE));
    if (text) {
      const data = JSON.parse(text);
      const src = data && typeof data === "object" && data.aliases && typeof data.aliases === "object" ? data.aliases : data;
      for (const [key, value] of Object.entries(src || {})) {
        if (typeof key !== "string" || !key.trim()) continue;
        if (typeof value !== "string" || !value.trim()) continue;
        if (!(key.trim() in out)) out[key.trim()] = value.trim();
      }
    }
  } catch {
    /* ignore */
  }
  return out;
}

/**
 * Map a workspace path to a project key.
 *
 * Resolution order: explicit `aliases` (longest full-path prefix wins, then
 * basename, both case-insensitive) → basename slug → `global` when blank.
 * The alias layer is what keeps one memory domain stable when the same job runs
 * from `/home/me/项目`, `D:\Project` or `/Users/me/projects` on different machines.
 */
export function projectKeyFromPath(workspacePath, aliases) {
  if (typeof workspacePath !== "string" || workspacePath.trim().length === 0) return GLOBAL_PROJECT;
  const raw = workspacePath.trim().replace(/[\\/]+$/, "");
  const base = raw.split(/[\\/]/).pop() || "";
  if (aliases && typeof aliases === "object") {
    const norm = (s) => String(s).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const target = norm(raw);
    let bestKey = "";
    let bestValue = "";
    for (const key of Object.keys(aliases)) {
      const k = norm(key);
      if (!k) continue;
      if ((target === k || target.startsWith(k + "/")) && k.length > bestKey.length) {
        bestKey = k;
        bestValue = aliases[key];
      }
    }
    if (bestKey) {
      return sanitizeSegment(String(bestValue), GLOBAL_PROJECT);
    }
    const lowerBase = base.toLowerCase();
    for (const key of Object.keys(aliases)) {
      if (key.toLowerCase() === lowerBase) {
        return sanitizeSegment(String(aliases[key]), GLOBAL_PROJECT);
      }
    }
  }
  return sanitizeSegment(base, GLOBAL_PROJECT);
}

/* ------------------------------------------------------------------ */
/* cross-platform filesystem robustness                                */
/* ------------------------------------------------------------------ */

/** Synchronous sleep usable on the main thread (no deps, all platforms). */
export function sleepSync(ms) {
  const buf = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(buf, 0, 0, Math.max(1, Math.min(2000, ms)));
}

/** Read UTF-8 text, stripping a BOM; returns null when unreadable. */
export function readTextSafe(file) {
  try {
    return readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return null;
  }
}

/** Rename with retries (Windows antivirus / file locks cause EPERM, EBUSY). */
export function renameWithRetry(from, to, attempts = 6) {
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      renameSync(from, to);
      return true;
    } catch (err) {
      lastError = err;
      if (!["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"].includes(err.code)) break;
      sleepSync(20 * (i + 1));
    }
  }
  // Last resort: replace the destination in two steps. Not atomic, but keeps a
  // locked target from making the write fail outright.
  try {
    rmSync(to, { force: true });
    renameSync(from, to);
    return true;
  } catch {
    rmSync(from, { force: true });
    throw lastError;
  }
}

/** Atomic text write: temp file + fsync + rename, with retries and cleanup. */
export function atomicWriteText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  let fd = null;
  try {
    fd = openSync(tmp, "w");
    writeFileSync(fd, String(text), "utf8");
    try {
      fsyncSync(fd);
    } catch {
      /* fsync is best effort on network shares */
    }
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
  renameWithRetry(tmp, file);
}

/**
 * Best-effort advisory lock (O_EXCL). A stale lock is stolen after `staleMs`.
 * If the lock cannot be acquired in time we still run the callback: memory
 * writes are last-writer-wins anyway, so losing the lock only costs ordering.
 */
export function withStoreLock(lockFile, fn, { timeoutMs = 4000, staleMs = 20000 } = {}) {
  let fd = null;
  const started = Date.now();
  for (;;) {
    try {
      fd = openSync(lockFile, "wx");
      break;
    } catch (err) {
      if (err.code !== "EEXIST") return fn();
      try {
        const st = statSync(lockFile);
        if (Date.now() - st.mtimeMs > staleMs) {
          rmSync(lockFile, { force: true });
          continue;
        }
      } catch {
        /* lock vanished between calls */
      }
      if (Date.now() - started > timeoutMs) return fn();
      sleepSync(25);
    }
  }
  try {
    try {
      writeFileSync(fd, `${process.pid}\n`);
    } catch {
      /* ignore */
    }
    return fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* ignore */
    }
    try {
      unlinkSync(lockFile);
    } catch {
      /* ignore */
    }
  }
}

/** True when `target` stays inside `dir` after resolution (path traversal guard). */
export function isInside(dir, target) {
  const base = resolve(dir).replace(/[\\/]+$/, "");
  const full = resolve(target);
  return full === base || full.startsWith(base + (process.platform === "win32" ? "\\" : "/"));
}

/** Human label for a project key (strips a ZCode-style `-<16hex>` suffix). */
export function projectLabel(project) {
  const s = String(project || "");
  if (s === GLOBAL_PROJECT) return "全局";
  const m = /^(.+?)-[0-9a-fA-F]{16}$/.exec(s);
  return m ? m[1] : s;
}

/** Sidecar state directory (outside the memory vault). */
export function stateDir(home) {
  return join(home, "state", "dsh-smart-memory");
}

export function statePath(home) {
  return join(stateDir(home), STATE_FILE);
}

export function settingsPath(home) {
  return join(stateDir(home), SETTINGS_FILE);
}

export function logPath(home) {
  return join(stateDir(home), LOG_FILE);
}

/**
 * Default credential store: it lives next to the markdown store, i.e.
 * `<storageRoot>/secrets.md`, so one directory setting owns both the memories
 * and the credentials they reference, and the whole store stays plain markdown.
 * Empty `secrets.file` means this path.
 */
export function defaultSecretsFile(home, settings = null) {
  const root = resolveStorageRoot(home, settings && typeof settings === "object" ? settings : { storageRoot: "" });
  return join(root, SECRET_MD_FILE);
}

/** Pre-0.2.2 location (`<DSH_HOME>/state/dsh-smart-memory/secrets.env`), migrate-only. */
export function legacySecretsFile(home) {
  return join(stateDir(home), SECRET_FILE);
}

/** Settings override wins; empty falls back to `<storageRoot>/secrets.env`. */
export function resolveSecretsFile(settings, home = resolveDshHome()) {
  const custom = String(settings?.secrets?.file || "").trim();
  return custom ? expandRoot(custom, home) : defaultSecretsFile(home, settings);
}

/**
 * Move an existing secret env file to the resolved location when it is not
 * there yet (state dir -> storage root). The old file is renamed, never
 * deleted, and the live target wins so edited values are not clobbered.
 */
export function migrateSecretsFile(settings, home = resolveDshHome()) {
  const target = resolveSecretsFile(settings, home);
  if (existsSync(target)) return { file: target, migrated: false };
  /* 同级旧 env（0.2.10 之前默认写在记忆目录）→ secrets.md，旧文件改名保留。 */
  const sibling = join(dirname(target), SECRET_FILE);
  if (resolve(sibling) !== resolve(target) && existsSync(sibling)) {
    try {
      mkdirSync(dirname(target), { recursive: true });
      const backup = `${sibling}.migrated-${Date.now()}`;
      const store = readSecrets(sibling);
      writeSecrets(target, store);
      renameSync(sibling, backup);
      return { file: target, migrated: true, from: sibling };
    } catch (error) {
      return { file: sibling, migrated: false, error: String(error && error.message ? error.message : error) };
    }
  }
  const legacy = legacySecretsFile(home);
  if (!existsSync(legacy) || resolve(legacy) === resolve(target)) return { file: target, migrated: false };
  try {
    mkdirSync(dirname(target), { recursive: true });
    const backup = `${target}.bak-${Date.now()}`;
    if (existsSync(backup)) rmSync(backup, { force: true });
    copyFileSync(legacy, target);
    renameSync(legacy, `${legacy}.migrated-${Date.now()}`);
    return { file: target, migrated: true };
  } catch (error) {
    // Read from the old file instead of losing every registered secret.
    return { file: legacy, migrated: false, error: String(error && error.message ? error.message : error) };
  }
}

/**
 * Self-heal an emptied secret store.
 *
 * A reload that resolves the file to a path where no store exists yet (plugin
 * downgraded, storage directory switched back, migration renamed the file away)
 * leaves an empty store, and the first write then persists as an empty file —
 * every registered credential looks lost. Before accepting an empty store, look
 * for a snapshot next to it (`secrets.env.bak*`, `secrets.env.migrated-*`) or at
 * the legacy state-dir path and restore the richest/latest one.
 */
export function recoverSecretsFromBackups(file, home = resolveDshHome()) {
  let live;
  try {
    live = readSecrets(file);
  } catch {
    live = new Map();
  }
  if (live.size > 0) return { file, recovered: false, keys: live.size };
  const base = basename(file);
  const dir = dirname(file);
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    names = [];
  }
  const altBase = base === SECRET_MD_FILE ? SECRET_FILE : SECRET_MD_FILE;
  const candidates = names
    .filter(
      (name) =>
        name !== base &&
        (name.startsWith(base) || name.startsWith(altBase)) &&
        !name.endsWith(".lock") &&
        !name.endsWith(".tmp"),
    )
    .map((name) => join(dir, name));
  const legacy = legacySecretsFile(home);
  if (resolve(legacy) !== resolve(file) && existsSync(legacy)) candidates.push(legacy);
  let best = null;
  for (const candidate of candidates) {
    let store;
    try {
      store = readSecrets(candidate);
    } catch {
      continue;
    }
    if (!store.size) continue;
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(candidate).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    if (!best || mtimeMs > best.mtimeMs || (mtimeMs === best.mtimeMs && store.size > best.store.size)) {
      best = { from: candidate, store, mtimeMs };
    }
  }
  if (!best) return { file, recovered: false, keys: 0 };
  try {
    writeSecrets(file, best.store, { now: Date.now() });
    return { file, recovered: true, keys: best.store.size, from: best.from };
  } catch (error) {
    return { file, recovered: false, keys: 0, error: String(error && error.message ? error.message : error) };
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deep-merge known settings sections; unknown keys are ignored. */
export function normalizeSettings(raw, home = resolveDshHome()) {
  const out = structuredClone(DEFAULT_SETTINGS);
  const src = isPlainObject(raw) ? raw : {};
  if (typeof src.storageRoot === "string" && src.storageRoot.trim()) {
    out.storageRoot = expandRoot(src.storageRoot, home);
  }
  for (const key of ["index", "recall", "forgetting", "promotion", "tags", "volatile", "topics", "secrets", "ai"]) {
    if (!isPlainObject(src[key])) continue;
    for (const [k, v] of Object.entries(src[key])) {
      if (!(k in out[key])) continue;
      const expected = typeof out[key][k];
      if (expected === "object") {
        if (isPlainObject(v)) out[key][k] = { ...out[key][k], ...v };
      } else if (typeof v === expected || v === null || typeof v === "undefined") {
        if (typeof v === "undefined") continue;
        out[key][k] = v;
      }
    }
  }
  // Guard rails: numeric ranges and array members.
  out.index.maxItemsPerSection = clampInt(out.index.maxItemsPerSection, 4, 200, 24);
  out.index.maxChars = clampInt(out.index.maxChars, 600, 40000, 5600);
  out.recall.topK = clampInt(out.recall.topK, 1, 20, 4);
  out.recall.maxChars = clampInt(out.recall.maxChars, 200, 12000, 1400);
  out.recall.snippetChars = clampInt(out.recall.snippetChars, 60, 2000, 220);
  out.recall.maxQueryChars = clampInt(out.recall.maxQueryChars, 100, 20000, 1500);
  out.forgetting.minIdleDays = clampInt(out.forgetting.minIdleDays, 1, 3650, 180);
  out.forgetting.maxActivePerProject = clampInt(out.forgetting.maxActivePerProject, 20, 5000, 240);
  out.forgetting.maxPerRun = clampInt(out.forgetting.maxPerRun, 1, 50, 5);
  out.forgetting.recallBoost = Math.min(3, Math.max(0, Number(out.forgetting.recallBoost) || 0.5));
  out.forgetting.archiveBelow = Math.min(0.9, Math.max(0.01, Number(out.forgetting.archiveBelow) || 0.12));
  out.forgetting.types = normalizeTypeList(out.forgetting.types, ["reference", "other"]);
  out.forgetting.protectTypes = normalizeTypeList(out.forgetting.protectTypes, ["user", "feedback"]);
  out.promotion.minRecalls = clampInt(out.promotion.minRecalls, 2, 500, 8);
  out.promotion.maxPersistent = clampInt(out.promotion.maxPersistent, 1, 500, 40);
  out.promotion.demoteIdleDays = clampInt(out.promotion.demoteIdleDays, 1, 3650, 90);
  out.promotion.recencyHalfLifeDays = clampInt(out.promotion.recencyHalfLifeDays, 7, 3650, 60);
  out.tags.max = clampInt(out.tags.max, 1, 20, 8);
  out.volatile.extraHalfLifeFactor = Math.min(1, Math.max(0.1, Number(out.volatile.extraHalfLifeFactor) || 0.6));
  out.topics.minSources = clampInt(out.topics.minSources, 2, 20, 3);
  out.topics.maxPerRun = clampInt(out.topics.maxPerRun, 1, 5, 1);
  out.topics.refreshDays = clampInt(out.topics.refreshDays, 1, 365, 14);
  out.topics.skipTagCount = clampInt(out.topics.skipTagCount, 0, 5000, 40);
  out.topics.skipTags = normalizeTags(Array.isArray(out.topics.skipTags) ? out.topics.skipTags : [], 40);
  const subject = isPlainObject(out.topics.subject) ? out.topics.subject : {};
  out.topics.subject = {
    enabled: subject.enabled !== false,
    minSources: clampInt(subject.minSources, 2, 20, 3),
    maxGroups: clampInt(subject.maxGroups, 1, 12, 6),
    maxCards: clampInt(subject.maxCards, 40, 2000, 260),
    refreshDays: clampInt(subject.refreshDays, 1, 730, 30),
    auto: subject.auto === true,
  };
  out.secrets.file = String(out.secrets.file || "").trim();
  out.ai.maxTokens = clampInt(out.ai.maxTokens, 256, 32000, 8000);
  out.ai.temperature = Math.min(2, Math.max(0, Number(out.ai.temperature) || 0.2));
  out.ai.mergeThreshold = Math.min(0.95, Math.max(0.3, Number(out.ai.mergeThreshold) || 0.62));
  out.ai.maxMergesPerRun = clampInt(out.ai.maxMergesPerRun, 1, 20, 2);
  out.ai.dailyLimit = clampInt(out.ai.dailyLimit, 1, 500, 30);
  out.ai.scheduleHours = clampInt(out.ai.scheduleHours, 1, 720, 24);
  out.ai.provider = String(out.ai.provider || "").trim();
  out.ai.model = String(out.ai.model || "").trim();
  return out;
}

function normalizeTypeList(list, fallback) {
  const arr = Array.isArray(list) ? list.filter((t) => MEMORY_TYPES.includes(t)) : [];
  return arr.length ? [...new Set(arr)] : [...fallback];
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Expand `~`, environment-free absolute/relative roots against the DSH home. */
export function expandRoot(input, home = resolveDshHome()) {
  let p = String(input || "").trim();
  if (!p) return "";
  p = p
    .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (m, name) => process.env[name] ?? m)
    .replace(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/, (m, name) => process.env[name] ?? m)
    .replace(/^~(?=$|[\\/])/, homedir());
  if (!isAbsolute(p)) p = resolve(home, p);
  return resolve(p).replace(/[\\/]+$/, "");
}

/** Load settings: defaults < plugin row config < UI-owned settings.json. */
export function loadSettings(home = resolveDshHome(), rowConfig = null) {
  let raw = {};
  const file = settingsPath(home);
  const text = readTextSafe(file);
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (isPlainObject(parsed)) raw = parsed;
    } catch {
      // Keep a copy of the broken file so the user can inspect it, then fall
      // back to defaults instead of failing the whole plugin.
      try {
        renameWithRetry(file, `${file}.corrupt-${Date.now()}`);
      } catch {
        /* ignore */
      }
    }
  }
  const merged = deepMergeSettings(rowConfig, raw);
  return normalizeSettings(merged, home);
}

function deepMergeSettings(base, over) {
  const out = isPlainObject(base) ? structuredClone(base) : {};
  if (!isPlainObject(over)) return out;
  for (const [k, v] of Object.entries(over)) {
    if (isPlainObject(v) && isPlainObject(out[k])) out[k] = deepMergeSettings(out[k], v);
    else out[k] = v;
  }
  return out;
}

/** Patch persisted settings; only provided leaves change. */
export function saveSettings(home, patch) {
  const file = settingsPath(home);
  mkdirSync(dirname(file), { recursive: true });
  return withStoreLock(file + ".lock", () => {
    let current = {};
    const text = readTextSafe(file);
    if (text) {
      try {
        const parsed = JSON.parse(text);
        if (isPlainObject(parsed)) current = parsed;
      } catch {
        /* overwrite corrupt file with the new patch */
      }
    }
    const next = deepMergeSettings(current, patch);
    next.version = 1;
    atomicWriteText(file, JSON.stringify(next, null, 2));
    return normalizeSettings(next, home);
  });
}

export function resolveStorageRoot(home, settings) {
  return expandRoot(settings && settings.storageRoot ? settings.storageRoot : join(home, "memories"), home);
}

export function memoriesRoot(home, settings) {
  return resolveStorageRoot(home, settings);
}

export function projectsRoot(root) {
  return join(root, "projects");
}

export function projectDir(root, project) {
  return join(projectsRoot(root), sanitizeSegment(project, GLOBAL_PROJECT));
}

export function memoryDir(root, project) {
  return join(projectDir(root, project), "memory");
}

export function memoryPath(root, project, name) {
  const dir = memoryDir(root, project);
  const safe = sanitizeSegment(name, "");
  if (!safe) throw new Error("记忆名称不能为空");
  const target = join(dir, safe + ".md");
  if (!isInside(dir, target)) throw new Error("非法的记忆名称：" + name);
  return target;
}

export function archiveRoot(root) {
  return join(root, ARCHIVE_DIR);
}

export function archiveTarget(root, entry) {
  return join(archiveRoot(root), sanitizeSegment(entry.project, GLOBAL_PROJECT), basename(entry.path));
}

/* ------------------------------------------------------------------ */
/* frontmatter                                                         */
/* ------------------------------------------------------------------ */

function unquote(s) {
  const t = String(s).trim();
  if (t.length >= 2 && ((t[0] === '"' && t[t.length - 1] === '"') || (t[0] === "'" && t[t.length - 1] === "'"))) {
    return t.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return t;
}

/** Flat tolerant frontmatter parser (subset of YAML: key: value + metadata). */
export function parseFrontmatter(text) {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(String(text || ""));
  if (!match) return { fields: {}, body: String(text || "") };
  const raw = match[1];
  const body = String(text || "").slice(match[0].length).replace(/^\r?\n/, "").replace(/\r?\n+$/, "");
  const fields = {};
  let currentKey = "";
  for (const line of raw.split(/\r?\n/)) {
    const top = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (top) {
      currentKey = top[1];
      fields[currentKey] = unquote(top[2]);
      continue;
    }
    const sub = /^[ \t]+([A-Za-z0-9_]+):\s*(.*)$/.exec(line);
    if (sub && currentKey === "metadata") fields["metadata." + sub[1]] = unquote(sub[2]);
  }
  return { fields, body };
}

/** YAML-safe scalar: numbers pass through, risky strings get double-quoted. */
export function yamlScalar(value) {
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  const s = String(value ?? "");
  if (s.length === 0) return '""';
  if (
    /^[\p{L}\p{N}_][\p{L}\p{N}_.:\- ]*$/u.test(s) &&
    !s.includes(": ") &&
    !/[#{}[\],&*!|>'"%@`]/.test(s) &&
    !/^\s|\s$/.test(s)
  ) {
    return s;
  }
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ") + '"';
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/** Serialize one memory entry into the on-disk markdown shape. */
export function serializeMemory(entry) {
  const lines = ["---"];
  const fields = [
    ["name", entry.name],
    ["description", entry.description],
    ["type", entry.type],
    ["project", entry.project],
    ["origin", entry.origin || "agent"],
    ["createdAt", num(entry.createdAt) || Date.now()],
    ["updatedAt", num(entry.updatedAt) || Date.now()],
  ];
  if (Array.isArray(entry.tags) && entry.tags.length) fields.push(["tags", entry.tags.join(", ")]);
  if (entry.volatile) fields.push(["volatile", true]);
  if (entry.persistent) fields.push(["persistent", true]);
  if (entry.pinned) fields.push(["pinned", true]);
  if (entry.topic) fields.push(["topic", entry.topic]);
  if (Array.isArray(entry.sources) && entry.sources.length) fields.push(["sources", entry.sources.join(", ")]);
  if (entry.archivedAt) fields.push(["archivedAt", num(entry.archivedAt)]);
  if (entry.archivedReason) fields.push(["archivedReason", entry.archivedReason]);
  if (entry.mergedFrom) fields.push(["mergedFrom", entry.mergedFrom]);
  if (entry.revisionCount) fields.push(["revisionCount", num(entry.revisionCount)]);
  for (const [k, v] of fields) {
    /* Obsidian reads `tags: a, b` as a plain scalar but treats a quoted
     * `"a, b"` as a single literal tag; the comma join must stay unquoted.
     * Individual tags are normalized on write, so strip the few characters
     * that would still be YAML-significant here. */
    if (k === "tags") {
      const safe = String(v)
        .split(",")
        .map((t) => t.trim().replace(/[#[\]{}:]/g, ""))
        .filter(Boolean)
        .join(", ");
      if (safe) lines.push(`tags: ${safe}`);
      continue;
    }
    lines.push(`${k}: ${yamlScalar(v)}`);
  }
  lines.push("---", "", String(entry.body || "").replace(/\r\n/g, "\n").replace(/\s+$/, ""), "");
  return lines.join("\n");
}

/** Parse a `tags: a, b` / `sources: a, b` frontmatter value into a clean list. */
export function parseListField(value, max = 12) {
  if (Array.isArray(value)) return normalizeTags(value, max);
  const raw = String(value || "")
    .replace(/^[\[(]/, "")
    .replace(/[\])]$/, "");
  return normalizeTags(raw.split(/[,，;；|]/), max);
}

/** Same, but for `sources`: keeps `项目/名称` separators and casing. */
export function parseIdList(value, max = 40) {
  if (Array.isArray(value)) return normalizeIdList(value, max);
  const raw = String(value || "")
    .replace(/^[\[(]/, "")
    .replace(/[\])]$/, "");
  return normalizeIdList(raw.split(/[,，;；|]/), max);
}

/**
 * Id list (`项目/名称`) for a topic's `sources`. Not `normalizeTags`: ids carry a
 * `/` separator and real casing, and dropping the slash turns `global/h3-…` into
 * `globalh3-…`, i.e. an unusable link.
 */
export function normalizeIdList(list, max = 40) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const id = String(item || "").trim().replace(/\s+/g, " ");
    if (!id || id.length > 200) continue;
    if (!out.includes(id)) out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/** Lowercase latin, strip `#`, collapse whitespace; CJK tags survive. */
export function normalizeTags(list, max = 12) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const tag = String(item || "")
      .trim()
      .replace(/^#+/, "")
      .toLowerCase()
      .replace(/[\s,，;；]+/g, "-")
      .replace(/[^\p{L}\p{N}_\-.]/gu, "")
      .slice(0, 32);
    if (tag.length < 2) continue;
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

/** Tags as stored, or derived on the fly for memories written by older plugins. */
export function tagsOf(entry, max = 20) {
  if (Array.isArray(entry.tags) && entry.tags.length) return entry.tags;
  return analyzeTags(
    { name: entry.name, description: entry.description, body: entry.current ?? String(entry.body || "") },
    Math.min(max, 12),
  );
}

/* ------------------------------------------------------------------ */
/* body sections: current text vs. revision log                        */
/* ------------------------------------------------------------------ */

export const REVISION_HEADING = "## 修订记录";
const REVISION_SPLIT = /^#{2,3}[ \t]*修订(?:记录|历史)[ \t]*$/m;

/**
 * Split a memory body into the searchable current text and the appended
 * revision log. Retrieval, snippets and prompt injection only ever use
 * `current`, so a long changelog never dilutes relevance.
 */
export function splitBody(body) {
  const text = String(body || "");
  const m = REVISION_SPLIT.exec(text);
  if (!m) return { current: text.trim(), history: "", revisions: 0 };
  const head = text.slice(0, m.index).replace(/\s+$/, "").replace(/(?:^|\n)-{3,}[ \t]*$/, "").trim();
  const history = text.slice(m.index).trim();
  const revisions = (history.match(/^###[ \t]+/gm) || []).length;
  return { current: head, history, revisions };
}

/** Keep the newest revision entries; drop the oldest beyond `maxChars`. */
export function trimHistory(history, maxChars = 12000) {
  const text = String(history || "").trim();
  if (!text) return "";
  const heading = REVISION_HEADING;
  const bodyText = text.replace(REVISION_SPLIT, "").trim();
  const parts = bodyText.split(/^(?=###[ \t]+)/m).filter((p) => p.trim());
  const kept = [];
  let size = 0;
  for (const part of parts) {
    if (size + part.length > maxChars && kept.length > 0) break;
    kept.push(part.trim());
    size += part.length;
  }
  return (heading + "\n\n" + kept.join("\n\n")).trim();
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** Local-time stamp `YYYY-MM-DD HH:mm` for revision headers (respects TZ). */
export function localStamp(when = Date.now()) {
  const d = new Date(when);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** New body = new current text, then a revision log entry with the old text. */
export function composeBody(current, oldCurrent, oldHistory, reason, when = Date.now()) {
  const stamp = localStamp(when);
  const note = String(reason || "").trim().slice(0, 200);
  const entry = `### ${stamp}${note ? " · " + note : ""}\n\n${String(oldCurrent || "").trim()}`;
  const previousLog = String(oldHistory || "").replace(REVISION_SPLIT, "").trim();
  const history = trimHistory(`${REVISION_HEADING}\n\n${entry}${previousLog ? "\n\n" + previousLog : ""}`);
  const head = String(current || "").trim();
  return head + "\n\n---\n\n" + history;
}

/* ------------------------------------------------------------------ */
/* tag & volatility analysis                                           */
/* ------------------------------------------------------------------ */

const TAG_LEXICON = [
  [/(nas|飞牛|fnos|群晖|synology|qbit|qbittorrent|smb|cifs)/iu, "nas"],
  [/(\bpc\b|本机|台式机|windows|win10|win11|显卡|显存|vram|cpu|主板|内存条|c\s*盘|d\s*盘|驱动)/iu, "pc"],
  [/(硬盘|磁盘|固态|ssd|存储空间|空间不足|扩容)/iu, "storage"],
  [/(代理|proxy|mihomo|clash|7890|http_proxy|https_proxy|socks5|直连)/iu, "proxy"],
  [/(maibot|麦麦)/iu, "maibot"],
  [/(\bdsh\b|deepseek\s*harness|cordis|typert|插件|profile)/iu, "dsh"],
  [/(obsidian|笔记库|日常库|vault|md\s*笔记)/iu, "obsidian"],
  [/(quest|oculus|\badb\b|\bvr\b|侧载)/iu, "quest"],
  [/(comfyui|stable\s*diffusion|sdxl|工作流)/iu, "comfyui"],
  [/(llama\.?cpp|llama-server|qwen|gguf|量化|tok\/s|推理)/iu, "llm"],
  [/(docker|容器|compose|镜像|podman)/iu, "docker"],
  [/(端口|防火墙|局域网|ipv6|路由|nginx|反向代理|https?:\/\/)/iu, "network"],
  [/(\bgit\b|github|仓库|commit|branch|分支)/iu, "git"],
  [/(android|\bapk\b|gradle|手机|安卓|termux)/iu, "android"],
  [/(python|powershell|pwsh|node\.?js|脚本|批处理)/iu, "scripting"],
  [/(记忆|memory|召回|归档|遗忘)/iu, "memory"],
];

/**
 * Derive tags for a memory from its name, description, body and any explicit
 * `#tag` markers. Deterministic and cheap; explicit tags always win.
 */
export function analyzeTags(input, max = 8) {
  const explicit = normalizeTags(input.tags, max);
  const text = [input.name, input.description, String(input.body || "").slice(0, 2500)].join("\n");
  const found = [];
  for (const [re, tag] of TAG_LEXICON) if (re.test(text) && !found.includes(tag)) found.push(tag);
  for (const m of text.matchAll(/#([\p{L}\p{N}_\-.]{2,24})/gu)) {
    const tag = normalizeTags([m[1]], max)[0];
    if (tag && !found.includes(tag)) found.push(tag);
  }
  const out = [];
  for (const tag of [...explicit, ...found]) {
    if (!out.includes(tag)) out.push(tag);
    if (out.length >= max) break;
  }
  return out;
}

const VOLATILE_PATTERNS = [
  /\d+(?:\.\d+)?\s*%/,
  /(占用|已用|剩余|可用|还剩|空闲|负载)[^\n]{0,12}\d/,
  /(当前|目前|现在|此刻)[^\n]{0,20}(是|为|约|有|剩|占)/,
  /(运行中|正在运行|在线|离线|已启动|未启动|挂了|连不上)/,
  /端口[^\n]{0,6}\d{2,5}/,
  /(速度|延迟|耗时|tok\/s)[^\n]{0,8}\d/,
];

/** Heuristic: does this memory state a value that will go stale? */
export function detectVolatile({ name = "", description = "", body = "" } = {}) {
  const text = [name, description, String(body).slice(0, 1500)].join("\n");
  return VOLATILE_PATTERNS.some((re) => re.test(text));
}

/* ------------------------------------------------------------------ */
/* promotion: frequently used memories become persistent               */
/* ------------------------------------------------------------------ */

/** Usage score used to compare persistent vs. ordinary memories. */
export function usageScore(entry, state, settings, now = Date.now()) {
  const u = state.usage[usageKey(entry)] || {};
  const recalls = (u.injections || 0) + (u.finds || 0) + (u.gets || 0);
  const last = Math.max(u.lastRecalledAt || 0, entry.updatedAt || 0);
  const days = Math.max(0, (now - last) / 86400000);
  const recency = Math.exp(-days / Math.max(7, settings.promotion.recencyHalfLifeDays));
  return recalls * (0.3 + 0.7 * recency);
}

/**
 * Decide which memories to promote to persistent and which persistent ones to
 * demote. Pinned memories are never demoted; the cap only bounds auto-promoted
 * ones. `demote` wins over `promote` when both are over the cap.
 */
export function evaluatePromotion(entries, state, settings, now = Date.now()) {
  const cfg = settings.promotion;
  if (!cfg.enabled) return { promote: [], demote: [], persistent: entries.filter((e) => !e.archived && e.persistent).length };
  const active = entries.filter((e) => !e.archived);
  const auto = active.filter((e) => e.persistent && !e.pinned);
  const pinned = active.filter((e) => e.pinned);
  const candidates = active
    .filter((e) => !e.persistent && !e.pinned)
    .map((e) => ({ entry: e, score: usageScore(e, state, settings, now), recalls: recallCount(state, e), idleDays: (now - Math.max((state.usage[usageKey(e)] || {}).lastRecalledAt || 0, e.updatedAt)) / 86400000 }))
    .filter((c) => c.recalls >= cfg.minRecalls && c.idleDays <= cfg.demoteIdleDays)
    .sort((a, b) => b.score - a.score);

  const demote = [];
  let room = cfg.maxPersistent - auto.length - pinned.length;
  if (room < 0) {
    const weakest = auto
      .map((e) => ({ entry: e, score: usageScore(e, state, settings, now) }))
      .sort((a, b) => a.score - b.score);
    for (const w of weakest.slice(0, -room)) demote.push(w.entry);
    room = 0;
  }
  const promote = candidates.slice(0, Math.max(0, room)).map((c) => c.entry);
  return { promote, demote, persistent: auto.length + promote.length };
}

/** Tag clusters with enough persistent members but a stale/missing topic. */
export function topicCandidates(entries, settings, now = Date.now()) {
  const cfg = settings.topics;
  if (!cfg.enabled) return [];
  const active = entries.filter((e) => !e.archived && !e.topic);
  const topics = new Map(entries.filter((e) => !e.archived && e.topic).map((e) => [e.topic, e]));
  const skip = new Set((cfg.skipTags || []).map((t) => String(t).toLowerCase()));
  // 泛标签先统计全库出现次数：超过阈值就整体不参与聚合。
  const tagUsage = new Map();
  for (const e of active) for (const tag of tagsOf(e)) tagUsage.set(String(tag).toLowerCase(), (tagUsage.get(String(tag).toLowerCase()) || 0) + 1);
  const tooGeneric = new Set();
  const limit = Number(cfg.skipTagCount) || 0;
  if (limit > 0) for (const [tag, n] of tagUsage) if (n > limit) tooGeneric.add(tag);
  /* 以前这里只收 persistent/pinned 的记忆，于是像 #mac 这种 4 条全是普通条目的
   * 标签永远凑不出候选（本机实测：mac 有 4 条、专题候选 0 个）。现在全部活跃条目
   * 都参与聚类，★/📌 只作为排序优先级：星标多的簇先出专题，普通簇随后补。 */
  const clusters = new Map();
  for (const e of active) {
    for (const tag of tagsOf(e)) {
      const key = String(tag).toLowerCase();
      if (skip.has(key) || tooGeneric.has(key)) continue;
      if (!clusters.has(tag)) clusters.set(tag, []);
      clusters.get(tag).push(e);
    }
  }
  const out = [];
  for (const [tag, list] of clusters) {
    if (list.length < cfg.minSources) continue;
    const existing = topics.get(tag);
    const newest = Math.max(...list.map((e) => e.updatedAt || 0));
    const fresh = existing && existing.updatedAt >= newest - cfg.refreshDays * 86400000;
    if (fresh) continue;
    const strongCount = list.filter((e) => e.persistent || e.pinned).length;
    out.push({
      topic: tag,
      sources: list.map((e) => e.id),
      count: list.length,
      strongCount,
      existing: existing ? existing.id : "",
    });
  }
  return out.sort((a, b) => b.strongCount - a.strongCount || b.count - a.count);
}

/* ------------------------------------------------------------------ */
/* subject clustering (LLM-assisted, cross-project)                    */
/* ------------------------------------------------------------------ */

/** Filesystem/`topic:`-safe key for a free-form subject name. */
export function subjectSlug(subject) {
  const raw = String(subject ?? "")
    .replace(/^专题[-－:]?\s*/u, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .trim();
  const slug = sanitizeSegment(raw, "")
    .replace(/\s+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return slug || "主题";
}

/**
 * Cards handed to the clustering prompt: one compact line per active memory.
 * Topic memories themselves are excluded so a rollup never eats another.
 */
export function buildSubjectCards(entries, options = {}) {
  const maxCards = Math.max(1, Number(options.maxCards) || 260);
  const now = Number(options.now) || Date.now();
  const cards = entries
    .filter((e) => !e.archived && !e.topic)
    .map((e) => ({
      id: e.id,
      project: e.project,
      type: e.type,
      name: e.name,
      description: String(e.description || "").replace(/\s+/g, " ").trim().slice(0, 160),
      tags: tagsOf(e).slice(0, 6).join(","),
      updatedAt: e.updatedAt || 0,
      ageDays: Math.round((now - (e.updatedAt || 0)) / 86400000),
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return { cards: cards.slice(0, maxCards), total: cards.length, truncated: cards.length > maxCards };
}

/**
 * Comparison key for subject names: 「H3-视频生成管线」and「H3视频生成管线」must
 * resolve to the same topic, otherwise every rerun writes a near-duplicate专题.
 */
export function subjectKey(subject) {
  return subjectSlug(subject).replace(/[-_.\s]/g, "").toLowerCase();
}

/**
 * Tag distribution of the active memories, handed to the clustering prompt as a
 * hint for domain-level subjects (`#pc 134、#nas 78…`). Cards alone flatten every
 * domain into one line each, so the model never noticed the big clusters.
 */
export function subjectTagHint(entries, options = {}) {
  const limit = Math.max(1, Number(options.limit) || 24);
  const minCount = Math.max(1, Number(options.minCount) || 3);
  const counts = new Map();
  for (const e of entries) {
    if (e.archived || e.topic) continue;
    for (const tag of tagsOf(e)) counts.set(tag, (counts.get(tag) || 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= minCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([tag, count]) => ({ tag, count }));
}

/**
 * Validate and score the model's grouping reply.
 * `groups` may be `[{subject, level, ids}]` or `{groups: [...]}`, `level` being
 * `domain`(同一台机器/同一套系统/同一爱好领域) or `pipeline`(同一条流程/项目),
 * defaulting to `pipeline` for older replies. Ids must exist in the card set, a
 * memory joins at most one group per level (so it can show up in both a domain
 * and a pipeline rollup), and a group is dropped unless it reaches minSources and
 * is not covered by a fresh topic.
 */
export function selectSubjectGroups(reply, entries, settings, now = Date.now()) {
  const cfg = settings.topics.subject || {};
  const minSources = Math.max(2, Number(cfg.minSources) || 3);
  const maxGroups = Math.max(1, Number(cfg.maxGroups) || 6);
  const refreshDays = Math.max(1, Number(cfg.refreshDays) || 30);
  const list = Array.isArray(reply) ? reply : reply && Array.isArray(reply.groups) ? reply.groups : [];
  const byId = new Map(entries.filter((e) => !e.archived && !e.topic).map((e) => [e.id, e]));
  const topics = new Map(entries.filter((e) => !e.archived && e.topic).map((e) => [subjectKey(e.topic), e]));
  const seenByLevel = { domain: new Set(), pipeline: new Set() };
  const memberships = new Map();
  const claimed = new Set();
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const subject = String(raw.subject || raw.topic || raw.name || "").trim();
    if (subject.length < 2 || subject.length > 60) continue;
    const level = /^(domain|领域)$/i.test(String(raw.level || "")) ? "domain" : "pipeline";
    const slug = subjectSlug(subject);
    const key = subjectKey(subject);
    if (claimed.has(key)) continue; // 同一轮里同名（连字符/空格不同）只留第一条
    const ids = [];
    for (const id of Array.isArray(raw.ids) ? raw.ids : []) {
      const key = String(id || "").trim();
      if (!byId.has(key) || ids.length >= 40) continue;
      if (seenByLevel[level].has(key)) continue; // 同一层里一条记忆只贡献一次
      if ((memberships.get(key) || 0) >= 2) continue; // 最多进两组：领域 + 管线
      ids.push(key);
      seenByLevel[level].add(key);
      memberships.set(key, (memberships.get(key) || 0) + 1);
    }
    if (ids.length < minSources) continue;
    const sources = ids.map((id) => byId.get(id));
    const existing = topics.get(key);
    const newest = Math.max(...sources.map((e) => e.updatedAt || 0));
    const fresh = existing && existing.updatedAt >= newest - refreshDays * 86400000;
    if (fresh) continue;
    claimed.add(key);
    out.push({
      subject,
      slug,
      level,
      sources: ids,
      count: ids.length,
      existing: existing ? existing.id : "",
      projects: [...new Set(sources.map((e) => e.project))],
    });
  }
  // 领域组和管线组各占一半名额，再按规模补满：只有一种粒度时自然退化成按规模排序。
  const sorted = out.sort((a, b) => b.count - a.count);
  const quota = Math.max(1, Math.floor(maxGroups / 2));
  const picked = [];
  const take = (groups, n) => {
    for (const g of groups) {
      if (n <= 0 || picked.length >= maxGroups) return;
      if (picked.includes(g)) continue;
      picked.push(g);
      n -= 1;
    }
  };
  take(sorted.filter((g) => g.level === "domain"), quota);
  take(sorted.filter((g) => g.level === "pipeline"), quota);
  take(sorted, maxGroups);
  return picked.slice(0, maxGroups);
}


/* ------------------------------------------------------------------ */
/* store reads                                                         */
/* ------------------------------------------------------------------ */

function toEntry(project, path, archived) {
  let text = "";
  let st = null;
  try {
    st = statSync(path);
    text = readTextSafe(path);
    if (text === null) return null;
  } catch {
    return null;
  }
  const { fields, body } = parseFrontmatter(text);
  const name = sanitizeSegment(fields.name || basename(path, ".md"), "");
  if (!name) return null;
  const type = MEMORY_TYPES.includes(String(fields.type || "").trim()) ? String(fields.type).trim() : "other";
  const split = splitBody(body);
  return {
    project: sanitizeSegment(fields.project || project, project || GLOBAL_PROJECT),
    name,
    description: String(fields.description || "").trim(),
    type,
    origin: String(fields.origin || "unknown").trim(),
    tags: parseListField(fields.tags, 20),
    volatile: String(fields.volatile || "") === "true",
    persistent: String(fields.persistent || "") === "true",
    topic: String(fields.topic || "").trim(),
    sources: parseIdList(fields.sources, 40),
    revisionCount: num(fields.revisionCount) || split.revisions,
    createdAt: num(fields.createdAt) || st.mtimeMs,
    updatedAt: num(fields.updatedAt) || st.mtimeMs,
    pinned: String(fields.pinned || "") === "true",
    archivedAt: num(fields.archivedAt) || 0,
    archivedReason: String(fields.archivedReason || "").trim(),
    mergedFrom: String(fields.mergedFrom || "").trim(),
    body: String(body || ""),
    current: split.current,
    history: split.history,
    path,
    archived: Boolean(archived),
    mtimeMs: st.mtimeMs,
    id: "",
  };
}

function finalize(entry) {
  if (entry) entry.id = entry.project + "/" + entry.name;
  return entry;
}

/** All memory files (active + optionally archived) with bodies. */
export function loadEntries(root, { includeArchived = true } = {}) {
  const out = [];
  const seen = new Set();
  const push = (entry) => {
    if (!entry) return;
    const key = CASE_INSENSITIVE_FS ? entry.id.toLowerCase() : entry.id;
    if (seen.has(key)) {
      // Same logical name can exist twice after a collision-suffixed restore or
      // archive; keep the newest copy instead of hiding one at random.
      const at = out.findIndex((e) => (CASE_INSENSITIVE_FS ? e.id.toLowerCase() : e.id) === key);
      if (at >= 0 && (entry.updatedAt || 0) > (out[at].updatedAt || 0)) out[at] = entry;
      return;
    }
    seen.add(key);
    out.push(entry);
  };
  const pRoot = projectsRoot(root);
  if (existsSync(pRoot)) {
    let dirs = [];
    try {
      dirs = readdirSync(pRoot, { withFileTypes: true });
    } catch {
      dirs = [];
    }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const mdir = join(pRoot, d.name, "memory");
      if (!existsSync(mdir)) continue;
      let files = [];
      try {
        files = readdirSync(mdir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.isFile() || !f.name.toLowerCase().endsWith(".md") || INDEX_FILES.has(f.name)) continue;
        push(finalize(toEntry(d.name, join(mdir, f.name), false)));
      }
    }
  }
  if (includeArchived) {
    const aRoot = archiveRoot(root);
    if (existsSync(aRoot)) {
      let dirs = [];
      try {
        dirs = readdirSync(aRoot, { withFileTypes: true });
      } catch {
        dirs = [];
      }
      for (const d of dirs) {
        if (!d.isDirectory()) continue;
        const adir = join(aRoot, d.name);
        let files = [];
        try {
          files = readdirSync(adir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const f of files) {
          if (!f.isFile() || !f.name.toLowerCase().endsWith(".md")) continue;
          push(finalize(toEntry(d.name, join(adir, f.name), true)));
        }
      }
    }
  }
  out.sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));
  return out;
}

/** Find one entry by project + name (active first, then archived). */
export function findEntry(entries, project, name) {
  const p = sanitizeSegment(project, GLOBAL_PROJECT);
  const raw = String(name ?? "").trim();
  const variants = new Set([sanitizeSegment(raw, ""), raw, raw.replace(/\s+/g, "-"), raw.replace(/-/g, " ")]);
  const fold = (s) => (CASE_INSENSITIVE_FS ? s.toLowerCase() : s);
  for (const n of variants) {
    if (!n) continue;
    const hit = entries.find((e) => fold(e.project) === fold(p) && fold(e.name) === fold(n) && !e.archived);
    if (hit) return hit;
  }
  for (const n of variants) {
    if (!n) continue;
    const hit = entries.find((e) => fold(e.project) === fold(p) && fold(e.name) === fold(n));
    if (hit) return hit;
  }
  return null;
}

/** Find one entry by composite id `project/name`. */
export function findEntryById(entries, id) {
  const s = String(id || "");
  const slash = s.indexOf("/");
  if (slash < 0) return null;
  return findEntry(entries, s.slice(0, slash), s.slice(slash + 1));
}

/** Distinct project keys with active counts. */
export function listProjects(entries) {
  const map = new Map();
  for (const e of entries) {
    if (e.archived) continue;
    map.set(e.project, (map.get(e.project) || 0) + 1);
  }
  return [...map.entries()].map(([project, count]) => ({ project, label: projectLabel(project), count })).sort((a, b) => b.count - a.count);
}

/* ------------------------------------------------------------------ */
/* writes                                                              */
/* ------------------------------------------------------------------ */

function ensureStore(root) {
  mkdirSync(projectsRoot(root), { recursive: true });
}

/** Create or overwrite one memory file. Same project+name = update (createdAt kept). */
export function writeMemory(root, input) {
  ensureStore(root);
  const project = sanitizeSegment(input.project, GLOBAL_PROJECT);
  const name = sanitizeSegment(input.name, "");
  if (!name) throw new Error("记忆名称不能为空");
  const target = memoryPath(root, project, name);
  const previous = existsSync(target) ? toEntry(project, target, false) : null;
  const now = Date.now();
  const createdAt = num(input.createdAt) || (previous ? previous.createdAt : now);
  let nextCurrent = String(input.body || "").replace(/\r\n/g, "\n").trim();
  let nextDescription = String(input.description ?? (previous ? previous.description : ""));

  // Secrets are pulled out before anything touches the disk, including the old
  // copy that is about to become a revision entry.
  const secretFile = input.secretFile || "";
  const secretStore = secretFile && input.redact !== false ? readSecrets(secretFile) : null;
  const secretKeys = [];
  const redact = (text) => {
    if (!secretStore) return String(text ?? "");
    const r = redactText(text, secretStore, { source: name, project, now });
    secretKeys.push(...r.keys);
    return r.text;
  };
  nextCurrent = redact(nextCurrent);
  nextDescription = redact(nextDescription);
  // Metadata is injected into the system prompt; a `{{...}}` there breaks DSH's
  // template interpolator for every turn, so braces never get written to it.
  nextDescription = promptSafeText(nextDescription);
  let prevCurrent = previous ? redact(previous.current) : "";
  let prevHistory = previous ? redact(previous.history) : "";

  // Correction semantics: the new text replaces the old main body; the old main
  // text is appended as a dated revision entry, never mixed into the live body.
  let body = nextCurrent;
  let revisionCount = previous ? previous.revisionCount || 0 : 0;
  if (previous && prevCurrent.trim() !== nextCurrent) {
    if (input.noRevision === true) {
      body = prevHistory ? `${nextCurrent}\n\n---\n\n${prevHistory}` : nextCurrent;
    } else {
      body = composeBody(nextCurrent, prevCurrent, prevHistory, input.reason || input.origin || "更新", now);
      revisionCount = splitBody(body).revisions;
    }
  } else if (previous) {
    body = prevHistory ? `${prevCurrent}\n\n---\n\n${prevHistory}` : prevCurrent;
  }

  const tags = normalizeTags(
    input.tags && input.tags.length ? input.tags : input.autoTags === false ? [] : analyzeTags({ ...input, body: nextCurrent }, 8),
    20,
  ).map((t) => promptSafeText(t).replace(/#/g, "")).filter(Boolean);
  const volatile =
    typeof input.volatile === "boolean"
      ? input.volatile
      : input.autoVolatile === false
        ? previous
          ? previous.volatile
          : false
        : detectVolatile({ name, description: nextDescription, body: nextCurrent });

  const entry = {
    project,
    name,
    description: nextDescription.replace(/\s+/g, " ").trim().slice(0, 400),
    type: MEMORY_TYPES.includes(input.type) ? input.type : previous ? previous.type : "other",
    origin: String(input.origin || (previous ? previous.origin : "agent")).trim().slice(0, 60),
    tags,
    volatile,
    persistent: typeof input.persistent === "boolean" ? input.persistent : previous ? previous.persistent : false,
    pinned: Boolean(input.pinned ?? (previous ? previous.pinned : false)),
    topic: String(input.topic ?? (previous ? previous.topic : "")).trim(),
    sources: Array.isArray(input.sources) ? normalizeIdList(input.sources, 40) : previous ? previous.sources : [],
    revisionCount,
    createdAt,
    updatedAt: now,
    archivedAt: 0,
    archivedReason: "",
    mergedFrom: String(input.mergedFrom || "").trim().slice(0, 400),
    body,
    path: target,
    archived: false,
    mtimeMs: now,
    id: project + "/" + name,
  };
  mkdirSync(dirname(target), { recursive: true });
  withStoreLock(join(projectDir(root, project), ".lock"), () => {
    atomicWriteText(target, serializeMemory(entry));
    if (secretStore) {
      markUsage(secretStore, loadEntries(root, { includeArchived: true }));
      writeSecrets(secretFile, secretStore);
    }
    try {
      rebuildIndexes(root, project);
    } catch {
      /* index regeneration is best effort; the memory itself is saved */
    }
  });
  return { ...entry, current: splitBody(body).current, history: splitBody(body).history, secretKeys: [...new Set(secretKeys)] };
}

/**
 * Flip frontmatter flags (persistent / pinned / tags) without touching the live
 * body or its revision log, and without bumping `updatedAt` (usage metadata is
 * not new knowledge).
 */
export function updateMemoryFlags(root, entry, patch = {}) {
  if (!entry) return null;
  const next = {
    ...entry,
    tags: patch.tags ? normalizeTags(patch.tags, 20) : entry.tags,
    persistent: typeof patch.persistent === "boolean" ? patch.persistent : entry.persistent,
    pinned: typeof patch.pinned === "boolean" ? patch.pinned : entry.pinned,
    volatile: typeof patch.volatile === "boolean" ? patch.volatile : entry.volatile,
  };
  withStoreLock(join(projectDir(root, entry.project), ".lock"), () => {
    atomicWriteText(entry.path, serializeMemory(next));
    try {
      rebuildIndexes(root, entry.project);
    } catch {
      /* ignore */
    }
  });
  return next;
}

/**
 * Sweep the whole store: every detected credential is replaced by a reference
 * and folded into the env file. History is preserved but never receives the raw
 * value (it is redacted too).
 */
export function scanStoreSecrets(root, secretFile, { max = 500 } = {}) {
  const result = { scanned: 0, redacted: 0, keys: [], memories: [] };
  if (!secretFile || !existsSync(secretFile) && !existsSync(projectsRoot(root))) return result;
  const keys = new Set();
  for (const entry of loadEntries(root)) {
    if (result.scanned >= max) break;
    result.scanned += 1;
    if (!detectSecrets(`${entry.current}\n${entry.description}`).length) continue;
    const written = writeMemory(root, {
      project: entry.project,
      name: entry.name,
      description: entry.description,
      type: entry.type,
      origin: entry.origin,
      tags: entry.tags && entry.tags.length ? entry.tags : undefined,
      volatile: entry.volatile,
      persistent: entry.persistent,
      pinned: entry.pinned,
      topic: entry.topic,
      sources: entry.sources,
      createdAt: entry.createdAt,
      body: entry.current,
      noRevision: true,
      secretFile,
      autoTags: !(entry.tags && entry.tags.length),
      autoVolatile: false,
    });
    result.redacted += 1;
    result.memories.push(`${entry.project}/${entry.name}`);
    for (const key of written.secretKeys || []) keys.add(key);
  }
  if (result.redacted > 0) {
    const store = readSecrets(secretFile);
    markUsage(store, loadEntries(root, { includeArchived: true }));
    writeSecrets(secretFile, store);
  }
  result.keys = [...keys];
  return result;
}

/** Masked overview of the secret store plus which memories reference each key. */
export function secretsOverview(root, secretFile) {
  const store = readSecrets(secretFile);
  markUsage(store, loadEntries(root, { includeArchived: true }));
  const entries = [...store.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((s) => ({ key: s.key, masked: maskValue(s.value), note: s.note, refs: [...s.used] }));
  return {
    file: secretFile,
    count: entries.length,
    unused: entries.filter((e) => e.refs.length === 0).length,
    entries,
  };
}

/** Delete one memory file permanently (Settings UI only; agents archive instead). */
export function deleteMemoryFile(root, entry) {
  if (!entry || !existsSync(entry.path)) return false;
  withStoreLock(join(projectDir(root, entry.project), ".lock"), () => {
    rmSync(entry.path, { force: true });
    try {
      rebuildIndexes(root, entry.project);
    } catch {
      /* ignore */
    }
  });
  return true;
}

/** Move one memory out of the active store. Reversible, never deletes. */
export function archiveEntry(root, entry, reason = "manual", when = Date.now()) {
  if (!entry || entry.archived) return null;
  const target = archiveTarget(root, entry);
  mkdirSync(dirname(target), { recursive: true });
  let finalPath = target;
  if (existsSync(finalPath)) {
    const stamp = new Date(when).toISOString().replace(/[:.]/g, "-");
    finalPath = target.replace(/\.md$/, "." + stamp + ".md");
  }
  const frozen = { ...entry, archivedAt: when, archivedReason: reason };
  withStoreLock(join(projectDir(root, entry.project), ".lock"), () => {
    atomicWriteText(finalPath, serializeMemory(frozen));
    rmSync(entry.path, { force: true });
    try {
      rebuildIndexes(root, entry.project);
    } catch {
      /* ignore */
    }
  });
  return finalPath;
}

/** Move one archived memory back into the active store. */
export function restoreEntry(root, entry, when = Date.now()) {
  if (!entry || !entry.archived) return null;
  const target = memoryPath(root, entry.project, entry.name);
  mkdirSync(dirname(target), { recursive: true });
  const lock = join(projectDir(root, entry.project), ".lock");
  let finalPath = target;
  withStoreLock(lock, () => {
    if (existsSync(target)) {
      const existing = toEntry(entry.project, target, false);
      if (existing) {
        const backup = join(archiveRoot(root), sanitizeSegment(entry.project, GLOBAL_PROJECT), basename(target).replace(/\.md$/, `.replaced-${when}.md`));
        mkdirSync(dirname(backup), { recursive: true });
        atomicWriteText(backup, serializeMemory({ ...existing, archivedAt: when, archivedReason: "replaced-by-restore" }));
      }
      rmSync(target, { force: true });
    }
    const revived = { ...entry, archivedAt: 0, archivedReason: "", updatedAt: when };
    atomicWriteText(target, serializeMemory(revived));
    rmSync(entry.path, { force: true });
    try {
      rebuildIndexes(root, entry.project);
    } catch {
      /* ignore */
    }
  });
  return finalPath;
}

/* ------------------------------------------------------------------ */
/* indexes                                                             */
/* ------------------------------------------------------------------ */

/**
 * Neutralise template-looking text before it reaches a prompt.
 *
 * The Host injects memory names / descriptions into `systemPrompt.section()`
 * and the recall reminder. DSH's prompt interpolator only accepts lowercase
 * `{{variable}}` references and throws `malformed prompt variable reference` for
 * anything else — one memory whose description carries `{{secret:KEY}}` then
 * breaks every turn's assembly, not just one message. Rewrite braces to square
 * brackets so stored text can never look like a template.
 */
export function promptSafeText(value) {
  const text = String(value == null ? "" : value);
  if (!text.includes("{") && !text.includes("}")) return text;
  return text
    .replace(/\{\{([^{}]*)\}\}/g, (match, inner) => {
      const clean = String(inner).replace(/\s+/g, " ").trim();
      return clean ? `[${clean}]` : "";
    })
    .replace(/[{}]/g, "");
}

function entryLine(entry, maxDesc = 200) {  const desc = entry.description.replace(/\s+/g, " ").trim();
  const text = desc.length > maxDesc ? desc.slice(0, maxDesc) + "…" : desc;
  const marks = [entry.pinned ? "📌" : entry.persistent ? "★" : "", entry.volatile ? "〔时效·需实测〕" : ""].filter(Boolean).join(" ");
  const tagList = tagsOf(entry);
  const tags = tagList.length ? " " + tagList.map((t) => "#" + t).join(" ") : "";
  return `- [${entry.type}] ${entry.name}${marks ? " " + marks : ""}${tags}${text ? " — " + text : ""}`;
}

/** Regenerate `<project>/MEMORY.md` and `memory_summary.md`. */
export function rebuildIndexes(root, project) {
  const p = sanitizeSegment(project, GLOBAL_PROJECT);
  const dir = projectDir(root, p);
  if (!existsSync(dir)) return;
  const entries = loadEntries(root, { includeArchived: false }).filter((e) => e.project === p);
  entries.sort(
    (a, b) =>
      (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
      (b.persistent ? 1 : 0) - (a.persistent ? 1 : 0) ||
      (b.updatedAt || 0) - (a.updatedAt || 0),
  );
  const typeCount = {};
  const tagCount = new Map();
  for (const e of entries) {
    typeCount[e.type] = (typeCount[e.type] || 0) + 1;
    for (const tag of tagsOf(e)) tagCount.set(tag, (tagCount.get(tag) || 0) + 1);
  }
  const typeText = Object.entries(typeCount).map(([t, c]) => `${t} ${c}`).join(" · ") || "空";
  const tagLine = [...tagCount.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([t, c]) => `#${t}(${c})`)
    .join(" · ");
  const persistentCount = entries.filter((e) => e.persistent || e.pinned).length;
  const volatileCount = entries.filter((e) => e.volatile).length;
  const body = [
    `# 记忆索引（${projectLabel(p)}）`,
    "",
    `> 由 dsh-smart-memory 自动生成：共 ${entries.length} 条（${typeText}）；持久化 ${persistentCount} 条；时效性 ${volatileCount} 条。`,
    `> 正文在 \`memory/<名称>.md\`，这里只是索引，请勿手工编辑。最后更新：${new Date().toISOString()}`,
    "",
    "## 标签",
    "",
    tagLine || "（暂无标签）",
    "",
    "## 记忆",
    "",
    ...entries.map((e) => entryLine(e)),
    "",
  ].join("\n");
  atomicWriteText(join(dir, INDEX_FILE), body);
  const summary = [
    `# ${projectLabel(p)} 记忆摘要`,
    "",
    `共 ${entries.length} 条：${typeText}。持久化 ${persistentCount} 条，时效性 ${volatileCount} 条。`,
    "",
    ...entries.slice(0, 60).map((e) => entryLine(e, 120)),
    "",
  ].join("\n");
  atomicWriteText(join(dir, SUMMARY_FILE), summary);
}

/* ------------------------------------------------------------------ */
/* usage sidecar                                                       */
/* ------------------------------------------------------------------ */

export function loadState(home = resolveDshHome()) {
  const p = statePath(home);
  const empty = { version: 2, usage: {}, curation: { lastRunAt: 0, lastMergeAt: 0, mergesToday: 0, mergeDay: "", history: [] } };
  if (!existsSync(p)) return empty;
  try {
    const raw = JSON.parse(readTextSafe(p) || "{}");
    if (!raw || typeof raw !== "object") return empty;
    return {
      version: 2,
      usage: isPlainObject(raw.usage) ? raw.usage : {},
      curation: { ...empty.curation, ...(isPlainObject(raw.curation) ? raw.curation : {}) },
    };
  } catch {
    return empty;
  }
}

export function saveState(home, state) {
  const p = statePath(home);
  try {
    atomicWriteText(p, JSON.stringify(state, null, 2));
  } catch {
    /* usage accounting is best-effort */
  }
}

export function usageKey(entry) {
  return entry.project + "/" + entry.name;
}

/** Record one successful recall and strengthen the memory's half-life. */
export function recordRecall(state, entry, kind = "find", settings = DEFAULT_SETTINGS, now = Date.now()) {
  const key = usageKey(entry);
  const cur = state.usage[key] || {};
  const u = {
    injections: cur.injections || 0,
    finds: cur.finds || 0,
    gets: cur.gets || 0,
    lastRecalledAt: cur.lastRecalledAt || 0,
    lastInjectedAt: cur.lastInjectedAt || 0,
    lastFoundAt: cur.lastFoundAt || 0,
    stability: Number(cur.stability) || 0,
  };
  const base =
    baseHalfLife(entry, settings) *
    (entry.pinned ? 4 : entry.persistent ? 2 : 1) *
    (entry.volatile && settings.volatile.enabled ? settings.volatile.extraHalfLifeFactor : 1);
  if (!u.stability) u.stability = base;
  u.lastRecalledAt = now;
  if (kind === "injection") {
    u.injections += 1;
    u.lastInjectedAt = now;
  } else if (kind === "get") {
    u.gets += 1;
  } else {
    u.finds += 1;
    u.lastFoundAt = now;
  }
  const boost = Math.max(0, Number(settings.forgetting.recallBoost) || 0.5);
  const factor = kind === "get" ? 1 + boost * 1.6 : kind === "injection" ? 1 + boost : 1 + boost * 0.7;
  u.stability = Math.min(3650, Math.round(u.stability * factor));
  state.usage[key] = u;
  return state;
}

/** Number of times a memory was recalled (all kinds). */
export function recallCount(state, entry) {
  const u = state.usage[usageKey(entry)] || {};
  return (u.injections || 0) + (u.finds || 0) + (u.gets || 0);
}

function baseHalfLife(entry, settings) {
  const table = settings.forgetting.halfLifeDays || {};
  const value = Number(table[entry.type]);
  return value > 0 ? value : 120;
}

/** Effective half-life in days after the spacing effect, persistence and volatility. */
export function effectiveHalfLife(entry, state, settings) {
  const u = state.usage[usageKey(entry)] || {};
  let base = baseHalfLife(entry, settings);
  if (entry.pinned) base *= 4;
  else if (entry.persistent) base *= 2;
  if (entry.volatile && settings.volatile.enabled) base *= settings.volatile.extraHalfLifeFactor;
  return Math.max(1, Math.max(base, Number(u.stability) || 0));
}

/** Last time a memory proved useful (recall), else its last update. */
export function lastTouch(entry, state) {
  const u = state.usage[usageKey(entry)] || {};
  return Math.max(entry.updatedAt || 0, u.lastRecalledAt || 0, u.lastInjectedAt || 0, u.lastFoundAt || 0);
}

/** Ebbinghaus retrievability: 1 today, 0.5 one half-life later. */
export function retrievability(entry, state, settings, now = Date.now()) {
  const idleDays = Math.max(0, (now - lastTouch(entry, state)) / 86400000);
  const halfLife = effectiveHalfLife(entry, state, settings);
  return Math.pow(0.5, idleDays / halfLife);
}

/** Importance prior used by ranking and decay. */
export function importanceOf(entry, state) {
  const priors = TYPE_IMPORTANCE[entry.type] || 1;
  const uses = Math.min(20, recallCount(state, entry));
  const boost = entry.pinned ? 2 : entry.persistent ? 1.5 : 1;
  return priors * boost * (entry.topic ? 1.3 : 1) * (entry.volatile ? 0.9 : 1) * (1 + 0.04 * uses);
}

/** Combined decay score: retrievability × importance. */
export function decayScore(entry, state, settings, now = Date.now()) {
  return retrievability(entry, state, settings, now) * importanceOf(entry, state);
}

/** Future projection for the Settings page sparkline. */
export function decayCurve(entry, state, settings, { points = 24, horizonDays = 0, now = Date.now() } = {}) {
  const halfLife = effectiveHalfLife(entry, state, settings);
  const horizon = horizonDays > 0 ? horizonDays : Math.max(30, Math.round(halfLife * 2));
  const out = [];
  for (let i = 0; i <= points; i += 1) {
    const day = Math.round((horizon * i) / points);
    out.push({ day, r: Math.pow(0.5, day / halfLife) });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* tokenizer & search                                                  */
/* ------------------------------------------------------------------ */

const STOP = new Set(
  (
    "the and for with that this from have has not are was were you your can will when what how why which there their then than into about just also but all any some one two use used using get got make made now new old see look like want need should could would may might must its it is of to in on at by or an as be do if so no up out off over under again more most very too only own same such both each few other because please help my me we our us"
  ).split(" "),
);

const ZH_STOP_CHARS = new Set(
  "的了是在我你他她它们这那有和与就也都而及或个吗呢吧啊要会能把被从对到给让请更还很太最不没个些啥怎样时候上下帮".split(""),
);

/** Relative informativeness of one query token (1 = solid term, <1 = noise). */
export function tokenQuality(token) {
  const t = String(token || "");
  if (t.length <= 1) return 1;
  if (!/^[\p{Script=Han}]+$/u.test(t)) return 1;
  for (const ch of t) if (ZH_STOP_CHARS.has(ch)) return 0.35;
  return 1;
}

/** CJK bigrams + latin words. Returns a Set of tokens. */
export function tokenize(text) {
  const s = String(text || "").toLowerCase().normalize("NFKC");
  const out = new Set();
  for (const m of s.matchAll(/[\p{Script=Han}]+/gu)) {
    const run = m[0];
    if (run.length === 1) {
      if (!ZH_STOP_CHARS.has(run)) out.add(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const pair = run.slice(i, i + 2);
      if (ZH_STOP_CHARS.has(pair[0]) && ZH_STOP_CHARS.has(pair[1])) continue;
      out.add(pair);
    }
    if (run.length <= 6) {
      let allStop = true;
      for (const ch of run) {
        if (!ZH_STOP_CHARS.has(ch)) {
          allStop = false;
          break;
        }
      }
      if (!allStop) out.add(run);
    }
  }
  for (const m of s.matchAll(/[a-z0-9][a-z0-9_.\-]*/g)) {
    const w = m[0].replace(/[.\-]+$/, "");
    if (w.length >= 2 && !STOP.has(w)) out.add(w);
  }
  return out;
}

const FIELD_WEIGHT = { name: 1.6, desc: 1.3, tags: 1.2, body: 1.0 };

function tokensOf(entry, field) {
  const cacheKey = "_tok_" + field;
  if (entry[cacheKey]) return entry[cacheKey];
  const memoKey = entry.path + "|" + field + "|" + entry.mtimeMs;
  const memo = tokensOf.memo;
  if (memo.has(memoKey)) {
    Object.defineProperty(entry, cacheKey, { value: memo.get(memoKey), enumerable: false, configurable: true });
    return memo.get(memoKey);
  }
  const raw =
    field === "name"
      ? entry.name
      : field === "desc"
        ? entry.description
        : field === "tags"
          ? tagsOf(entry).join(" ")
          : String(entry.current ?? splitBody(entry.body).current).slice(0, 4000);
  const set = tokenize(raw);
  if (memo.size > 4000) memo.clear();
  memo.set(memoKey, set);
  Object.defineProperty(entry, cacheKey, { value: set, enumerable: false, configurable: true });
  return set;
}
tokensOf.memo = new Map();

/**
 * Rank memories against a free-text query.
 * @returns {{entry:object, score:number, relevance:number, retrievability:number}[]}
 */
export function search(entries, query, opts = {}) {
  const {
    limit = 4,
    minScore = 0.25,
    minRelevance = 0.5,
    project = "",
    now = Date.now(),
    includeArchived = false,
    /**
     * 检索分档（用户口径）：持久/置顶记忆优先 → 普通活跃记忆 → 归档记忆。
     * preferPersistent 打开时按档位重排（档内仍按得分），档位不足时低档自然补齐。
     */
    preferPersistent = false,
    /** 归档兜底：活跃记忆一条都不中、且用户提到“以前/很久”时才回头搜归档。 */
    archivedFallback = false,
    recencyHalfLifeDays = 180,
    state = null,
    settings = DEFAULT_SETTINGS,
  } = opts;
  const q = tokenize(query);
  if (q.size === 0) return [];

  const rankPool = (withArchived) => {
    const pool = entries.filter((e) => withArchived || !e.archived);
    if (pool.length === 0) return [];

    const N = pool.length;
    const df = new Map();
    for (const e of pool) {
      const seen = new Set();
      for (const field of ["name", "desc", "tags", "body"]) {
        for (const t of tokensOf(e, field)) if (q.has(t) && !seen.has(t)) seen.add(t);
      }
      for (const t of seen) df.set(t, (df.get(t) || 0) + 1);
    }

    const qList = [...q].filter((t) => df.has(t));
    if (qList.length === 0) return [];
    const idf = new Map(
      qList.map((t) => {
        const raw = Math.log(1 + N / (1 + (df.get(t) || 0)));
        return [t, raw * tokenQuality(t)];
      }),
    );
    const ranked = qList.map((t) => ({ t, v: idf.get(t) })).sort((a, b) => b.v - a.v);
    const strongTokens = new Set(ranked.slice(0, Math.min(3, ranked.length)).map((r) => r.t));
    const denom = FIELD_WEIGHT.name * ranked.slice(0, 3).reduce((s, r) => s + r.v, 0);
    const phrase = String(query || "").toLowerCase().normalize("NFKC").trim();

    const out = [];
    for (const e of pool) {
      let got = 0;
      let strong = false;
      for (const t of qList) {
        let w = 0;
        if (tokensOf(e, "name").has(t)) w = FIELD_WEIGHT.name;
        else if (tokensOf(e, "desc").has(t)) w = FIELD_WEIGHT.desc;
        else if (tokensOf(e, "tags").has(t)) w = FIELD_WEIGHT.tags;
        else if (tokensOf(e, "body").has(t)) w = FIELD_WEIGHT.body;
        if (w > 0) {
          got += idf.get(t) * w;
          if (strongTokens.has(t)) strong = true;
        }
      }
      if (got <= 0 || !strong) continue;
      let relevance = denom > 0 ? got / denom : 0;
      if (phrase.length >= 3 && phrase.length <= 40 && (e.name + " " + e.description).toLowerCase().includes(phrase)) {
        relevance = Math.min(1.5, relevance + 0.35);
      }
      relevance = Math.min(1, relevance);
      if (relevance < minRelevance) continue;

      const ageDays = Math.max(0, (now - (e.updatedAt || now)) / 86400000);
      const recency = 0.55 + 0.45 * Math.exp(-ageDays / recencyHalfLifeDays);
      const importance = TYPE_IMPORTANCE[e.type] || 1;
      const projectBonus = e.project === project ? 1.18 : e.project === GLOBAL_PROJECT ? 1.05 : 1.0;
      const archivedPenalty = e.archived ? 0.7 : 1.0;
      const uses = state ? recallCount(state, e) : 0;
      const usageFactor = 1 + 0.06 * Math.log(1 + uses);
      const r = state ? retrievability(e, state, settings, now) : 0.9;
      const score = Math.pow(relevance, 1.5) * recency * importance * usageFactor * (0.9 + 0.1 * r) * projectBonus * archivedPenalty;

      if (score < minScore) continue;
      out.push({ entry: e, score, relevance, retrievability: r });
    }
    out.sort((a, b) => b.score - a.score || b.relevance - a.relevance);
    return out;
  };

  let hits = rankPool(includeArchived);
  if (hits.length === 0 && archivedFallback && !includeArchived) hits = rankPool(true);
  if (preferPersistent && hits.length > 1) {
    const tierOf = (h) => (h.entry.archived ? 2 : h.entry.persistent || h.entry.pinned ? 0 : 1);
    hits = hits.slice().sort((a, b) => tierOf(a) - tierOf(b) || b.score - a.score || b.relevance - a.relevance);
  }
  return hits.slice(0, Math.max(1, limit));
}

/**
 * Does the query hint that the answer may live in archived (forgotten) history?
 * Only used to enable the archived fallback tier — never to replace live hits.
 */
export function archivedIntent(query) {
  const text = String(query || "").toLowerCase();
  if (!text.trim()) return false;
  return /归档|存档|已归档|以前|之前(?:提到|说过|记过|的)?|很久|好久|早年|早先|曾经|历史上|旧的|老早|过期了|想不起|早前/u.test(text);
}

/** Compact one-line excerpt for prompt injection (live text only, no revision log). */
export function snippet(entry, max = 240) {
  const desc = entry.description.replace(/\s+/g, " ").trim();
  let text = desc;
  if (text.length < 40) {
    const body = String(entry.current ?? splitBody(entry.body).current)
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    text = (desc ? desc + " " : "") + body;
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max) + "…" : text;
}

/* ------------------------------------------------------------------ */
/* prompt index                                                        */
/* ------------------------------------------------------------------ */

function indexRank(entry, state, settings, now) {
  const r = retrievability(entry, state, settings, now);
  const importance = importanceOf(entry, state);
  const ageDays = Math.max(0, (now - (entry.updatedAt || now)) / 86400000);
  const freshness = 1 + 0.25 * Math.exp(-ageDays / 90);
  const persistentBonus = entry.persistent ? 40 : 0;
  return (entry.pinned ? 100 : persistentBonus) + importance * (0.4 + 0.6 * r) * freshness;
}

/**
 * Build the system-prompt memory index for one project.
 * Pinned memories first, then ranked by importance × retrievability, capped by
 * item count and character budget. Returns "" when index injection is off.
 */
export function buildIndexPrompt(entries, settings, state, project, now = Date.now()) {
  const cfg = settings.index;
  if (!cfg.enabled) return "";
  const active = entries.filter((e) => !e.archived);
  const global = active.filter((e) => e.project === GLOBAL_PROJECT);
  const local = project && project !== GLOBAL_PROJECT ? active.filter((e) => e.project === project) : [];
  if (global.length === 0 && local.length === 0) return "";

  const lines = [
    "## 持久记忆索引",
    "",
    "下面是长期记忆索引的**节选**（只列当轮排名靠前的一小部分，其余未列出）。索引只给名称、标签与摘要；正文用 `memory_get` 按名称读取，需要检索时用 `memory_find`（搜正文/名称/标签，可用多个空格分隔的关键词、可跨项目）。",
    "首刀规则：任务涉及以前做过的配置、凭据、设备、网络或项目时，先 `memory_find` 再动手，不要凭摘要臆测细节。",
    "标记说明：📌=用户置顶，★=常用记忆（持久化、永不自动遗忘），〔时效·需实测〕=含会过期的数字或状态，引用前必须重新实测确认，不得直接复述旧值。",
    "",
  ];
  let used = lines.join("\n").length;
  let omitted = 0;

  const section = (label, list) => {
    if (!list.length) return;
    const ranked = [...list].sort((a, b) => indexRank(b, state, settings, now) - indexRank(a, state, settings, now));
    const selected = ranked.slice(0, cfg.maxItemsPerSection);
    /* 被条数上限挡掉的条目也必须计入 omitted，否则 prompt 里只剩一个
     * 看着像完整的列表（历史 bug：slice 后才判字符预算，omitted 恒为 0）。 */
    omitted += ranked.length - selected.length;
    const block = [];
    let blockChars = 0;
    for (const e of selected) {
      const line = promptSafeText(entryLine(e, 180));
      if (used + blockChars + line.length + 1 > cfg.maxChars) {
        omitted += 1;
        continue;
      }
      block.push(line);
      blockChars += line.length + 1;
    }
    if (block.length === 0) return;
    const title =
      block.length < list.length ? `### ${label}（显示 ${block.length} / 共 ${list.length}）` : `### ${label}（${list.length}）`;
    lines.push(title, "", ...block, "");
    used += title.length + 2 + blockChars + 1;
  };

  section("全局记忆", global);
  if (cfg.includeGlobal || project !== GLOBAL_PROJECT) {
    if (project && project !== GLOBAL_PROJECT && local.length) section(`当前项目：${projectLabel(project)}`, local);
  }

  const archived = entries.filter((e) => e.archived).length;
  const scope = `全局 ${global.length} 条${local.length ? ` + 当前项目 ${local.length} 条` : ""}`;
  const notes = [
    `共 ${active.length} 条活跃记忆${archived ? `，${archived} 条已归档（` + "memory_find include_archived=true 可查" + "）" : ""}；本索引只覆盖 ${scope}，其它项目的条目要用 memory_find 跨项目检索。`,
  ];
  if (omitted > 0) notes.push(`索引只显示了当轮排名靠前的部分，另有 ${omitted} 条未列出，需要时用 memory_find 检索。`);
  lines.push(...notes, "");
  // Last line of defence: nothing that reaches prompt assembly may look like a
  // template reference, no matter which field it came from.
  return promptSafeText(lines.join("\n"));
}

/* ------------------------------------------------------------------ */
/* curation                                                            */
/* ------------------------------------------------------------------ */

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function containment(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter += 1;
  return inter / Math.min(a.size, b.size);
}

/** Similarity profiles reused by duplicate detection and merge candidates. */
function similarityProfiles(list) {
  return list.map((e) => ({
    entry: e,
    desc: tokenize(e.name + " " + e.description),
    body: tokenize(e.body.slice(0, 1500)),
  }));
}

function similarity(a, b) {
  const head = Math.max(jaccard(a.desc, b.desc), containment(a.desc, b.desc));
  const stub = Math.min(a.body.size, b.body.size) < 12;
  return stub ? head : 0.55 * head + 0.45 * jaccard(a.body, b.body);
}

/** Candidate merge pairs above the AI threshold, strongest first. */
export function mergeCandidates(entries, settings, { project = "", threshold = 0, limit = 40, includeProtected = true } = {}) {
  const cfg = settings.ai;
  const min = threshold > 0 ? threshold : cfg.mergeThreshold;
  const protectedTypes = new Set(settings.forgetting.protectTypes || []);
  const active = entries.filter(
    (e) => !e.archived && (includeProtected || !protectedTypes.has(e.type) && !e.pinned) && (!project || e.project === project),
  );
  const pairs = [];
  const pool = [...active].sort((a, b) => a.project.localeCompare(b.project) || a.name.localeCompare(b.name));
  const profiles = similarityProfiles(pool);
  for (let i = 0; i < profiles.length; i += 1) {
    for (let j = i + 1; j < profiles.length; j += 1) {
      if (profiles[i].entry.project !== profiles[j].entry.project && profiles[i].entry.project !== GLOBAL_PROJECT && profiles[j].entry.project !== GLOBAL_PROJECT) continue;
      const sim = similarity(profiles[i], profiles[j]);
      if (sim < min) continue;
      pairs.push({
        a: { id: profiles[i].entry.id, name: profiles[i].entry.name, type: profiles[i].entry.type, project: profiles[i].entry.project, description: profiles[i].entry.description },
        b: { id: profiles[j].entry.id, name: profiles[j].entry.name, type: profiles[j].entry.type, project: profiles[j].entry.project, description: profiles[j].entry.description },
        similarity: Math.round(sim * 100) / 100,
      });
    }
  }
  pairs.sort((a, b) => b.similarity - a.similarity);
  return pairs.slice(0, limit);
}

/**
 * Deterministic hygiene report: near-duplicates, forgetting candidates,
 * promotion/demotion candidates, topic clusters, oversized bodies and
 * per-project overflow. No LLM call, no mutation.
 */
export function curateReport(entries, state, settings, opts = {}) {
  const now = opts.now || Date.now();
  const active = entries.filter((e) => !e.archived);
  const protectedTypes = new Set(settings.forgetting.protectTypes || []);
  const byProject = new Map();
  for (const e of active) {
    if (!byProject.has(e.project)) byProject.set(e.project, []);
    byProject.get(e.project).push(e);
  }

  const duplicates = mergeCandidates(entries, settings, { threshold: 0.5, limit: 30, includeProtected: true });

  const forgetting = [];
  for (const e of active) {
    const s = state.usage[usageKey(e)] || {};
    const idleDays = (now - lastTouch(e, state)) / 86400000;
    const r = retrievability(e, state, settings, now);
    const eligible =
      settings.forgetting.enabled &&
      settings.forgetting.types.includes(e.type) &&
      !protectedTypes.has(e.type) &&
      !e.pinned &&
      !e.persistent &&
      idleDays >= settings.forgetting.minIdleDays &&
      (r < settings.forgetting.archiveBelow || (byProject.get(e.project) || []).length > settings.forgetting.maxActivePerProject);
    forgetting.push({
      project: e.project,
      name: e.name,
      type: e.type,
      idleDays: Math.round(idleDays),
      retrievability: Math.round(r * 100) / 100,
      halfLifeDays: Math.round(effectiveHalfLife(e, state, settings)),
      recalls: (s.injections || 0) + (s.finds || 0) + (s.gets || 0),
      pinned: e.pinned,
      persistent: e.persistent,
      volatile: e.volatile,
      eligible,
    });
  }
  forgetting.sort((a, b) => a.retrievability - b.retrievability);

  const promotion = evaluatePromotion(entries, state, settings, now);

  const oversized = active
    .filter((e) => e.body.length > 3000)
    .map((e) => ({ project: e.project, name: e.name, chars: e.body.length }))
    .sort((a, b) => b.chars - a.chars)
    .slice(0, 20);

  const overflow = [...byProject.entries()]
    .filter(([, list]) => list.length > settings.forgetting.maxActivePerProject)
    .map(([project, list]) => ({ project, count: list.length, cap: settings.forgetting.maxActivePerProject, excess: list.length - settings.forgetting.maxActivePerProject }));

  const archived = entries.filter((e) => e.archived);

  return {
    counts: {
      active: active.length,
      archived: archived.length,
      projects: byProject.size,
      duplicates: duplicates.length,
      forgetting: forgetting.filter((f) => f.eligible).length,
      oversized: oversized.length,
      overflowProjects: overflow.length,
      persistent: active.filter((e) => e.persistent || e.pinned).length,
      volatile: active.filter((e) => e.volatile).length,
      topics: active.filter((e) => e.topic).length,
      promotable: promotion.promote.length,
      demotable: promotion.demote.length,
    },
    perProject: [...byProject.entries()]
      .map(([project, list]) => ({ project, label: projectLabel(project), count: list.length }))
      .sort((a, b) => b.count - a.count),
    duplicates,
    forgetting: forgetting.slice(0, 40),
    promotion: {
      promote: promotion.promote.map((e) => ({ id: e.id, name: e.name, recalls: recallCount(state, e) })),
      demote: promotion.demote.map((e) => ({ id: e.id, name: e.name, recalls: recallCount(state, e) })),
      cap: settings.promotion.maxPersistent,
    },
    topics: topicCandidates(entries, settings, now).slice(0, 20),
    oversized,
    overflow,
    storageChars: active.reduce((sum, e) => sum + e.current.length + e.description.length + e.name.length, 0),
  };
}

/** Project-wide index rebuilt for every project (used after bulk imports). */
export function rebuildAllIndexes(root) {
  const projects = new Set(
    loadEntries(root, { includeArchived: false }).map((e) => e.project),
  );
  for (const p of projects) rebuildIndexes(root, p);
}

/* ------------------------------------------------------------------ */
/* Tool definition fallback                                            */
/* ------------------------------------------------------------------ */

/**
 * Compile one author-facing value spec into plain JSON Schema.
 *
 * Mirrors the subset of `@deepseek-ai/dsh-tools`' compiler that this plugin
 * actually writes: `type` / `description` / `enum` / `const` / `items` /
 * `properties` / `additionalProperties` / `oneOf`, with author-only
 * `required: true` on a property hoisted to the parent's `required` array.
 */
function compileValueSpec(spec) {
  const schema = {};
  if (!spec || typeof spec !== "object") return schema;
  if (Array.isArray(spec.oneOf)) schema.oneOf = spec.oneOf.map((s) => compileValueSpec(s));
  if (typeof spec.type === "string" && spec.type !== "json") schema.type = spec.type;
  if (typeof spec.description === "string" && spec.description) schema.description = spec.description;
  if (Array.isArray(spec.enum)) schema.enum = [...spec.enum];
  if (Object.hasOwn(spec, "const")) schema.const = spec.const;
  if (spec.properties && typeof spec.properties === "object") {
    const map = compilePropertyMap(spec.properties);
    schema.properties = map.properties;
    if (map.required.length) schema.required = map.required;
  }
  if (spec.items) schema.items = compileValueSpec(spec.items);
  if (Object.hasOwn(spec, "additionalProperties")) schema.additionalProperties = spec.additionalProperties;
  return schema;
}

/** Compile one implicit property map, collecting per-property requiredness. */
function compilePropertyMap(map) {
  const properties = {};
  const required = [];
  for (const [key, spec] of Object.entries(map && typeof map === "object" ? map : {})) {
    if (spec && typeof spec === "object" && spec.required === true) required.push(key);
    properties[key] = compileValueSpec(spec);
  }
  return { properties, required };
}

/** Path-qualified argument violations for the fallback tool wrapper. */
function validateAgainstParameters(parameters, args) {
  const violations = [];
  const value = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  for (const [key, spec] of Object.entries(parameters.properties || {})) {
    const given = value[key];
    const missing = given === undefined || given === null || given === "";
    if ((parameters.required || []).includes(key) && missing) {
      violations.push(`${key} is required`);
      continue;
    }
    if (missing) continue;
    const type = spec.type;
    const ok =
      type === undefined ||
      (type === "string" && typeof given === "string") ||
      (type === "boolean" && typeof given === "boolean") ||
      (type === "number" && typeof given === "number") ||
      (type === "integer" && Number.isInteger(given)) ||
      (type === "array" && Array.isArray(given)) ||
      (type === "object" && typeof given === "object" && !Array.isArray(given));
    if (!ok) violations.push(`${key} must be ${type}`);
    else if (Array.isArray(spec.enum) && !spec.enum.includes(given)) violations.push(`${key} must be one of: ${spec.enum.join(", ")}`);
  }
  return violations;
}

/**
 * Local stand-in for `defineTool` from `@deepseek-ai/dsh-tools`.
 *
 * The host package lives in dsh's own node_modules graph; a plugin installed by
 * link (e.g. `~/.dsh/plugins/<name>`) cannot always resolve it, which used to
 * abort tool registration entirely. This keeps the six memory tools working
 * with the same wire shape (JSON Schema parameters, `{ text }` output), at the
 * cost of the host's richer argument-error types.
 */
export function fallbackDefineTool(options) {
  const { properties, required } = compilePropertyMap(options.parameters || {});
  const parameters = { type: "object", properties, ...(required.length ? { required } : {}) };
  const outputSchema = compileValueSpec(options.output && options.output.schema);
  const render = options.output && options.output.render;
  const execute = options.execute;
  return {
    name: options.name,
    description: options.description,
    parameters,
    output: {
      schema: outputSchema,
      ...(typeof render === "function" ? { render: (args, value) => render(args, value) } : {}),
    },
    ...(options.deferLoading === true ? { deferLoading: true } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(typeof options.isConcurrencySafe === "function" ? { isConcurrencySafe: options.isConcurrencySafe } : {}),
    async execute(args, exec) {
      const violations = validateAgainstParameters(parameters, args);
      if (violations.length) throw new Error(`invalid arguments: ${violations.join("; ")}`);
      return execute(args, exec);
    },
  };
}

/* ------------------------------------------------------------------ */
/* LLM helpers                                                         */
/* ------------------------------------------------------------------ */

/** Extract the first JSON object from an LLM reply (fences tolerated). */
export function extractJson(text) {
  const s = String(text || "").trim();
  if (!s) return null;
  const candidates = [];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/gi;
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
      /* try the next slice */
    }
  }
  return null;
}

export const __test__ = { jaccard, containment, similarityProfiles, similarity, tokensOf, indexRank };
