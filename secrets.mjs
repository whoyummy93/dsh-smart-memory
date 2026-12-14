/**
 * Secret handling for dsh-smart-memory.
 *
 * Memories are plain markdown that may be synced to a notebook vault, so a
 * credential must never survive in a memory body. When a secret is detected the
 * text is replaced by `{{secret:KEY}}` and the value is upserted into a single
 * human-readable `.env` file. The KEY is the unique primary key: the same value
 * always maps to the same key, and the same key is referenced from every memory
 * that used it.
 *
 * File shape (plain text, editable by hand):
 *
 *   # dsh-smart-memory secrets · 自动生成，可手工编辑
 *   # 引用写法：{{secret:SM_TOKEN_GITHUB_1A2B3C4D}}
 *
 *   # [token] 来源：日常库/github-cli · 首次 2026-12-06 · 引用 2 处
 *   SM_TOKEN_GITHUB_1A2B3C4D=ghp_xxx
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const SECRET_REF_PREFIX = "{{secret:";
export const SECRET_REF_RE = /\{\{secret:([A-Za-z0-9_.\-]{1,120})\}\}/g;
/**
 * Same placeholder, but deliberately lax: it only has to cover the whole
 * `{{secret:...}}` span so `detectSecrets` can protect it. Keys are user
 * editable in the env file, so they may be lower-case, dotted or dashed —
 * SECRET_REF_RE used to accept `[A-Z0-9_]` only, which let the `secret:` inside
 * a lower-case placeholder be re-read as a `secret: <value>` assignment.
 */
export const SECRET_REF_LOOSE_RE = /\{\{secret:[^}\r\n]{1,200}\}\}/g;
export const SECRET_FILE = "secrets.env";
/**
 * Markdown-first credential store. `secrets.md` wraps the same `KEY=VALUE`
 * lines in a fenced block so the whole memory directory stays plain markdown
 * (one folder, no database, no env file) and still reads fine in Obsidian.
 */
export const SECRET_MD_FILE = "secrets.md";

/**
 * Pull the env payload out of a markdown store; plain `.env` files pass through.
 * Reads every fenced block so a hand-added second block is not silently ignored.
 */
function envPayload(text, file) {
  const raw = String(text || "");
  if (!/\.md$/i.test(String(file || ""))) return raw;
  const blocks = [...raw.matchAll(/```[a-zA-Z]*[ \t]*\r?\n([\s\S]*?)```/g)].map((m) => m[1]);
  return blocks.length ? blocks.join("\n") : raw;
}

export const SECRET_KINDS = ["token", "apikey", "password", "privkey", "bearer", "jwt", "authurl", "secret", "idcard"];

function sha8(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 8).toUpperCase();
}

/** Normalize a secret kind to the short uppercase token used in keys. */
export function kindToken(kind) {
  const map = { token: "TOKEN", apikey: "APIKEY", password: "PASSWORD", privkey: "PRIVKEY", bearer: "BEARER", jwt: "JWT", authurl: "AUTHURL", secret: "SECRET", idcard: "IDCARD" };
  return map[String(kind || "secret").toLowerCase()] || "SECRET";
}

/** ASCII slug from a memory name, so the key stays human readable. */
function slugOf(source = "") {
  const ascii = String(source)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 18);
  return ascii || "MEM";
}

/** CJK ideographs + CJK/fullwidth punctuation: a captured value with any of these is prose, not a credential. */
const CJK_RE = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Stable unique primary key for a secret value. */
export function secretKey({ value, kind = "secret", source = "" }) {
  return `SM_${kindToken(kind)}_${slugOf(source)}_${sha8(value)}`;
}

const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK = ["1", "0", "X", "9", "8", "7", "6", "5", "4", "3", "2"];

/**
 * China resident ID (GB 11643-1999): 17 digits + check character. Validated by
 * checksum and a plausible birth date so an arbitrary 18-digit number in prose
 * is not mistaken for an identity document.
 */
export function isCnIdCard(value) {
  const s = String(value || "").toUpperCase();
  if (!/^\d{17}[\dX]$/.test(s)) return false;
  const year = Number(s.slice(6, 10));
  const month = Number(s.slice(10, 12));
  const day = Number(s.slice(12, 14));
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(s[i]) * ID_WEIGHTS[i];
  return ID_CHECK[sum % 11] === s[17];
}

const PATTERNS = [
  { kind: "privkey", re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
  { kind: "token", re: /\b(?:gh[pousr]_[A-Za-z0-9]{16,255}|github_pat_[A-Za-z0-9_]{20,255}|xox[abpsr]-[A-Za-z0-9-]{10,255}|sk-[A-Za-z0-9_-]{16,255}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,60}|hf_[A-Za-z0-9]{20,255}|npm_[A-Za-z0-9]{20,255}|glpat-[A-Za-z0-9_-]{16,255})\b/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { kind: "bearer", re: /\b(?:Bearer|bearer)\s+([A-Za-z0-9\-._~+/]{16,}={0,2})/g },
  { kind: "authurl", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]{1,64}:([^\s/@]{6,128})@/gi },
  { kind: "idcard", re: /(?<![\dXx])(\d{17}[\dXx])(?![\dXx])/g },
  { kind: "password", re: /(?:\b(?:password|passwd|pwd|passphrase)\b|\b(?:api[_-]?key|apikey|secret|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret)\b|密码|口令|密钥)\s*[:=：]\s*["'`]?([^\s"'`,;]{8,180})["'`]?/gi },
];

/**
 * Find secrets in text. Overlapping matches are resolved by taking the longest
 * (a password inside a private-key block is not reported twice).
 */
export function detectSecrets(text) {
  const src = String(text || "");
  // Existing `{{secret:KEY}}` references must never be re-detected: the text
  // right after `secret:` looks exactly like an assignment value, which would
  // otherwise nest placeholders inside placeholders on every rewrite.
  const refs = [...src.matchAll(SECRET_REF_LOOSE_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const hits = [];
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of src.matchAll(re)) {
      const value = kind === "token" || kind === "jwt" || kind === "privkey" ? m[0] : m[1] || m[0];
      if (!value || value.length < 8 || value.includes(SECRET_REF_PREFIX)) continue;
      // Prose after 「密码：」「口令：」 is not a credential. The assignment
      // patterns capture `[^\s"'`,;]{8,180}`, which happily ate whole Chinese
      // sentences and replaced them with a placeholder on the next rewrite.
      if (CJK_RE.test(value)) continue;
      if (kind === "idcard" && !isCnIdCard(value)) continue;      const start = m.index + Math.max(0, m[0].indexOf(value));
      const hit = { kind, value: String(value).trim(), start, end: start + value.length };
      if (refs.some((r) => hit.start < r.end && r.start < hit.end)) continue;
      hits.push(hit);
    }
  }
  hits.sort((a, b) => b.value.length - a.value.length);
  const chosen = [];
  for (const h of hits) {
    if (chosen.some((c) => h.start < c.end && c.start < h.end)) continue;
    chosen.push(h);
  }
  return chosen.sort((a, b) => a.start - b.start);
}

/* ------------------------------------------------------------------ */
/* the .env store                                                      */
/* ------------------------------------------------------------------ */

/**
 * Drop the usage suffix `writeSecrets` appends (`· 引用 N 处` / `· 未被引用`).
 * Without this, every round-trip would treat the previous suffix as part of the
 * human note and stack another one on top of it.
 */
export function stripUsageNote(note) {
  let out = String(note || "");
  for (;;) {
    const next = out.replace(/\s*·\s*(?:引用\s*\d+\s*处|未被引用)\s*$/, "");
    if (next === out) return out.trim();
    out = next;
  }
}

/**
 * Read the env file into an ordered map. Values are kept verbatim; comments are
 * preserved only as the annotation of the following key so that a hand-edited
 * file round-trips without losing its notes.
 */
export function readSecrets(file) {
  const out = new Map();
  if (!file || !existsSync(file)) return out;
  let text = "";
  try {
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return out;
  }
  let pending = [];
  for (const line of envPayload(text, file).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) {
      pending = [];
      continue;
    }
    if (trimmed.startsWith("#")) {
      pending.push(trimmed.replace(/^#\s?/, ""));
      continue;
    }
    const idx = trimmed.indexOf("=");
    if (idx <= 0) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
    // Keys are hand-editable in this file, so accept mixed case / dots / dashes.
    // The old `[A-Z0-9_]` filter silently dropped any hand-written key (and the
    // whole line was then lost on the next writeSecrets round-trip).
    if (!/^[A-Za-z0-9_.\-]{1,120}$/.test(key)) continue;
    out.set(key, { key, value, note: stripUsageNote(pending.join(" · ")), used: new Set() });
    pending = [];
  }
  return out;
}

/** Upsert one secret; identical values share one key and one line. */
export function upsertSecret(store, { value, kind = "secret", source = "", project = "", now = Date.now(), note = "" }) {
  const clean = String(value || "").trim();
  if (!clean) return null;
  const custom = String(note || "").trim().slice(0, 120);
  for (const entry of store.values()) {
    if (entry.value === clean) {
      // A human-supplied note wins over the generated provenance line, so the
      // UI can rename a key without rotating its value.
      if (custom && entry.note !== custom) entry.note = custom;
      return entry.key;
    }
  }
  let key = secretKey({ value: clean, kind, source });
  let n = 2;
  while (store.has(key)) {
    key = `${secretKey({ value: clean, kind, source })}_${n}`;
    n += 1;
    if (n > 9) break;
  }
  store.set(key, {
    key,
    value: clean,
    note: custom || `[${kind}] 来源：${project ? project + "/" : ""}${source || "未知"} · 首次 ${new Date(now).toISOString().slice(0, 10)}`,
    used: new Set(),
  });
  return key;
}

/** Replace every detected secret in `text` with a `{{secret:KEY}}` reference. */
export function redactText(text, store, { source = "", project = "", now = Date.now() } = {}) {
  const src = String(text ?? "");
  const hits = detectSecrets(src);
  if (!hits.length) return { text: src, keys: [] };
  let out = "";
  let cursor = 0;
  const keys = [];
  for (const hit of hits) {
    const key = upsertSecret(store, { value: hit.value, kind: hit.kind, source, project, now });
    out += src.slice(cursor, hit.start) + SECRET_REF_PREFIX + key + "}}";
    cursor = hit.end;
    keys.push(key);
  }
  out += src.slice(cursor);
  return { text: out, keys: [...new Set(keys)] };
}

/** Write the env file atomically with Windows-friendly retries. */
function writeEnvFile(file, text, attempts = 5) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  writeFileSync(tmp, text, "utf8");
  for (let i = 0; i < attempts; i += 1) {
    try {
      renameSync(tmp, file);
      return;
    } catch (err) {
      if (!["EPERM", "EBUSY", "EACCES"].includes(err.code) || i === attempts - 1) {
        try {
          rmSync(file, { force: true });
          renameSync(tmp, file);
          return;
        } catch {
          rmSync(tmp, { force: true });
          return;
        }
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (i + 1));
    }
  }
}

/** Count `KEY=…` lines, including ones the parser rejects (they still deserve to survive). */
function rawKeyLines(file) {
  try {
    return envPayload(readFileSync(file, "utf8"), file)
      .split(/\r?\n/)
      .filter((line) => /^[^#\s][^=]*=/.test(line.trim())).length;
  } catch {
    return 0;
  }
}

/** Serialize back to a human-readable, alphabetical env file. */
export function writeSecrets(file, store) {
  if (!file) return;
  const lines = [
    "# dsh-smart-memory secrets",
    "# 自动生成，可手工编辑；每行 KEY=VALUE，KEY 即唯一主键。",
    "# 记忆正文里只保留引用：{{secret:KEY}}；改值只改这里。",
    `# 更新时间：${new Date().toISOString()}`,
    "",
  ];
  const entries = [...store.values()].sort((a, b) => a.key.localeCompare(b.key));
  // Never rewrite a populated env file from an empty in-memory store: a stale or
  // racing reader would otherwise delete every other key it failed to parse.
  if (!entries.length && rawKeyLines(file) > 0) return;
  for (const entry of entries) {
    const used = entry.used instanceof Set ? entry.used.size : 0;
    const note = [stripUsageNote(entry.note), used ? `引用 ${used} 处` : "未被引用"].filter(Boolean).join(" · ");
    if (note) lines.push(`# ${note}`);
    const safe = /[\s#"']/.test(entry.value) ? JSON.stringify(entry.value) : entry.value;
    lines.push(`${entry.key}=${safe}`, "");
  }
  const body = lines.join("\n");
  const out = /\.md$/i.test(String(file))
    ? [
        "# 凭据库（secrets.md）",
        "",
        "> 记忆正文只保留 `{{secret:KEY}}` 引用，真值只出现在下面的代码块里。",
        "> 可手工编辑；每行 `KEY=VALUE`，KEY 即唯一主键，同一值共用一个 KEY。",
        "",
        "```env",
        body.replace(/\n+$/, ""),
        "```",
        "",
      ].join("\n")
    : body;
  writeEnvFile(file, out);
}

/** Collect `{{secret:KEY}}` references from one memory body. */
export function secretRefs(text) {
  const keys = [];
  for (const m of String(text || "").matchAll(SECRET_REF_RE)) keys.push(m[1]);
  return [...new Set(keys)];
}

/** Mark which keys are referenced right now; unused ones stay but are annotated. */
export function markUsage(store, entries) {
  for (const entry of store.values()) entry.used = new Set();
  for (const e of entries) {
    for (const key of secretRefs(`${e.body || ""}\n${e.description || ""}`)) {
      if (store.has(key)) store.get(key).used.add(e.id || `${e.project}/${e.name}`);
    }
  }
  return store;
}

/** Replace `{{secret:KEY}}` back with the real value (explicit reveal only). */
export function revealText(text, store) {
  return String(text || "").replace(SECRET_REF_RE, (m, key) => (store.has(key) ? store.get(key).value : m));
}

/** Mask a value for display: keep a short prefix/suffix only. */
export function maskValue(value) {
  const v = String(value || "");
  if (v.length <= 8) return "••••";
  return `${v.slice(0, 4)}…${v.slice(-4)}（${v.length} 字符）`;
}
