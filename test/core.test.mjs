/**
 * Core behaviour tests — no DSH runtime involved.
 *
 * Every case builds a throwaway store under the OS temp dir, so running this
 * suite never touches a real memory library. Covers the store format, the
 * correction/revision invariant, tag + volatility analysis, retrieval and
 * index prompts, the forgetting curve, promotion, topic clustering, secret
 * redaction and the cross-platform filesystem guards.
 *
 *   node test/core.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, utimesSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, sep, dirname } from "node:path";

import {
  writeMemory, updateMemoryFlags, loadEntries, archiveEntry, restoreEntry, deleteMemoryFile,
  findEntry, findEntryById, listProjects, memoryPath, memoryDir, projectsRoot, archiveRoot,
  buildIndexPrompt, search, snippet, archivedIntent, buildSubjectCards, subjectKey, subjectTagHint, selectSubjectGroups, subjectSlug,
  evaluatePromotion, topicCandidates, mergeCandidates, curateReport, decayCurve, retrievability,
  effectiveHalfLife, recordRecall, recallCount, usageKey, lastTouch,
  analyzeTags, detectVolatile, tagsOf, normalizeTags, parseFrontmatter, serializeMemory,
  splitBody, composeBody, trimHistory, REVISION_HEADING,
  sanitizeSegment, expandRoot, resolveStorageRoot, normalizeSettings, DEFAULT_SETTINGS,
  loadSettings, saveSettings, settingsPath, atomicWriteText, readTextSafe, withStoreLock, isInside,
  renameWithRetry, sleepSync, projectLabel, projectKeyFromPath, loadProjectAliases, localStamp, GLOBAL_PROJECT, MEMORY_TYPES,
  scanStoreSecrets, secretsOverview, __test__ as coreTest,
  defaultSecretsFile, resolveSecretsFile, legacySecretsFile, migrateSecretsFile, recoverSecretsFromBackups,
  promptSafeText, fallbackDefineTool,
} from "../memory-core.mjs";
import {
  detectSecrets, redactText, readSecrets, writeSecrets, upsertSecret, secretRefs,
  revealText, markUsage, maskValue, secretKey, SECRET_FILE, SECRET_MD_FILE,
} from "../secrets.mjs";

let pass = 0;
const failures = [];

async function test(name, fn) {
  const dir = mkdtempSync(join(tmpdir(), "dsm-test-"));
  try {
    await fn(dir);
    pass += 1;
    process.stdout.write(`  ok  ${name}\n`);
  } catch (error) {
    failures.push({ name, error });
    process.stdout.write(`FAIL  ${name}\n      ${error && error.message ? error.message : error}\n`);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* windows may still hold a handle briefly */
    }
  }
}

const base = (over = {}) => ({
  project: "demo",
  name: "测试条目",
  description: "一句话说明",
  type: "reference",
  body: "结论：先这样。",
  ...over,
});

const settings = () => structuredClone(DEFAULT_SETTINGS);
const emptyState = () => ({ version: 1, usage: {}, curation: { mergesToday: 0, day: "", calls: 0 }, ai: { calls: 0, day: "" } });

/* ------------------------------------------------------------------ */

await test("write → read roundtrip keeps frontmatter and rebuilds indexes", (dir) => {
  const root = join(dir, "store");
  const entry = writeMemory(root, base({ tags: ["NAS", "备份"], pinned: true }));
  const file = memoryPath(root, "demo", "测试条目");
  assert.ok(existsSync(file), "memory file exists");
  const text = readFileSync(file, "utf8");
  assert.match(text, /^---\n/, "frontmatter starts the file");
  /* Obsidian 把 `tags: "a, b"` 当成一个整串标签，逗号连接必须保持裸标量。 */
  assert.match(text, /tags: nas, 备份/);
  assert.doesNotMatch(text, /tags: "/);
  const parsed = parseFrontmatter(text);
  assert.equal(parsed.fields.name, "测试条目");
  assert.ok(existsSync(join(root, "projects", "demo", "MEMORY.md")), "project index generated");
  assert.ok(existsSync(join(root, "projects", "demo", "memory_summary.md")), "summary generated");
  const reloaded = loadEntries(root);
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].project, "demo");
  assert.deepEqual(tagsOf(reloaded[0]).sort(), ["nas", "备份"].sort());
  assert.equal(reloaded[0].pinned, true);
  assert.equal(entry.current, "结论：先这样。");
});

await test("auto tags are filled when none are supplied", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "Qwen 显存调优", body: "把 KV cache 量化成 q4_0，显存占用从 15.6 GB 降下来。", tags: [] }));
  const [entry] = loadEntries(root);
  assert.ok(tagsOf(entry).length > 0, `expected tags, got ${JSON.stringify(tagsOf(entry))}`);
  const manual = analyzeTags({ name: "Docker 备份脚本", description: "rsync 到 NAS", body: "" }, 6);
  assert.ok(manual.includes("docker") || manual.includes("备份") || manual.some((t) => /docker|备份/i.test(t)), `manual tags ${manual}`);
  assert.deepEqual(normalizeTags(["NAS", "nas", "备份", "备份"]), ["nas", "备份"]);
});

await test("volatility: numeric state is flagged, explicit flag wins", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "显存现状", body: "当前 GPU 占用率 82%，tok/s 33。" }));
  writeMemory(root, base({ name: "固定事实", body: "端口 18042 长期不变。", volatile: false }));
  const entries = loadEntries(root);
  const vol = findEntry(entries, "demo", "显存现状");
  const fixed = findEntry(entries, "demo", "固定事实");
  assert.equal(vol.volatile, true);
  assert.equal(fixed.volatile, false);
  assert.equal(detectVolatile({ body: "没有任何数字的一句话。" }), false);
});

await test("correction replaces the body and appends a dated revision entry", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "结论", body: "旧的结论：用甲方案。" }));
  const state = emptyState();
  const cfg = settings();
  const oldHits = search(loadEntries(root), "旧的结论：用甲方案", { state, settings: cfg, minScore: 0.05, minRelevance: 0.8 });
  assert.ok(oldHits.length > 0, "old text was searchable before the correction");

  const next = writeMemory(root, base({ name: "结论", body: "新的结论：用乙方案，甲有坑。", reason: "实测后修正" }));
  assert.equal(next.current, "新的结论：用乙方案，甲有坑。");
  assert.equal(next.revisionCount, 1);
  assert.match(next.history, /## 修订记录/);
  assert.match(next.history, /旧的结论：用甲方案。/);
  assert.match(next.history, /实测后修正/);
  assert.match(next.history, /^### \d{4}-\d{2}-\d{2} \d{2}:\d{2}/m, "revision stamp is local time");

  const entries = loadEntries(root);
  const after = search(entries, "旧的结论：用甲方案", { state, settings: cfg, minScore: 0.05, minRelevance: 1 });
  assert.equal(after.length, 0, "revision log must not be searchable");
  const fresh = search(entries, "乙方案", { state, settings: cfg, minScore: 0.05, minRelevance: 0.3 });
  assert.ok(fresh.length > 0, "new text is searchable");
  assert.ok(!snippet(findEntry(entries, "demo", "结论"), 999).includes("## 修订记录"), "snippet skips history");
});

await test("archive is reversible and never loses the file", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base());
  let entry = findEntry(loadEntries(root), "demo", "测试条目");
  archiveEntry(root, entry, "test");
  assert.ok(!existsSync(memoryPath(root, "demo", "测试条目")), "active file moved");
  const archived = loadEntries(root).filter((e) => e.archived);
  assert.equal(archived.length, 1);
  assert.match(archived[0].archivedReason, /test/);
  assert.ok(existsSync(join(archiveRoot(root))), "archive dir exists");
  restoreEntry(root, archived[0]);
  const restored = loadEntries(root).filter((e) => !e.archived);
  assert.equal(restored.length, 1);
  assert.equal(restored[0].name, "测试条目");
});

await test("search scopes by project and always includes global memories", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ project: "p1", name: "P1 事实", body: "项目一的部署说明。" }));
  writeMemory(root, base({ project: "p2", name: "P2 事实", body: "项目二的部署说明。" }));
  writeMemory(root, base({ project: GLOBAL_PROJECT, name: "全局事实", body: "全局部署说明。" }));
  const entries = loadEntries(root);
  const state = emptyState();
  const cfg = settings();
  const p1 = search(entries, "部署说明", { project: "p1", state, settings: cfg, minScore: 0.05, minRelevance: 0.3, limit: 10 });
  const ids = p1.map((h) => h.entry.id);
  assert.equal(ids[0], "p1/P1 事实", "same-project hit ranks first");
  assert.ok(ids.includes("global/全局事实"));
  assert.ok(ids.includes("p2/P2 事实"), "cross-project recall is allowed by default");
  const index = buildIndexPrompt(entries, cfg, state, "p1");
  assert.match(index, /P1 事实/);
  assert.match(index, /全局事实/);
  assert.doesNotMatch(index, /P2 事实/);
});

await test("index prompt carries persistence, volatility and tag badges", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ project: GLOBAL_PROJECT, name: "置顶记忆", description: "永远记得", pinned: true, tags: ["规律"] }));
  writeMemory(root, base({ project: GLOBAL_PROJECT, name: "持久记忆", description: "常用", persistent: true, tags: ["NAS"] }));
  writeMemory(root, base({ project: GLOBAL_PROJECT, name: "时效记忆", description: "会过期", body: "当前速度 33 tok/s。" }));
  const cfg = settings();
  cfg.index.showTags = true;
  const index = buildIndexPrompt(loadEntries(root), cfg, emptyState(), "p1");
  assert.match(index, /📌/);
  assert.match(index, /★/);
  assert.match(index, /〔时效/);
  assert.match(index, /#nas/);
  assert.match(index, /#规律/);
});

await test("forgetting curve decays, and persistence/volatility reshape the half-life", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "普通", body: "普通参考。" }));
  writeMemory(root, base({ name: "持久", body: "持久参考。", persistent: true }));
  writeMemory(root, base({ name: "时效", body: "当前 33 tok/s。", volatile: true }));
  const cfg = settings();
  const state = emptyState();
  const entries = loadEntries(root);
  const now = Date.now();
  const plain = findEntry(entries, "demo", "普通");
  const persistent = findEntry(entries, "demo", "持久");
  const volatile = findEntry(entries, "demo", "时效");
  assert.ok(effectiveHalfLife(persistent, state, cfg) > effectiveHalfLife(plain, state, cfg));
  assert.ok(effectiveHalfLife(volatile, state, cfg) < effectiveHalfLife(plain, state, cfg));
  const later = now + 120 * 86400000;
  assert.ok(retrievability(plain, state, cfg, later) < retrievability(plain, state, cfg, now));
  const curve = decayCurve(plain, state, cfg, { points: 6 });
  assert.ok(curve.length >= 6);
  assert.ok(curve[0].r >= curve[curve.length - 1].r);
  assert.equal(lastTouch(plain, state), plain.updatedAt);
});

await test("usage promotes to persistent, capped by maxPersistent", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "常查", body: "经常被问到的参考。" }));
  writeMemory(root, base({ name: "偶尔", body: "偶尔查一次。" }));
  const entries = loadEntries(root);
  const cfg = settings();
  cfg.promotion.maxPersistent = 1;
  const state = emptyState();
  const hot = findEntry(entries, "demo", "常查");
  const warm = findEntry(entries, "demo", "偶尔");
  for (let i = 0; i < 12; i += 1) recordRecall(state, hot, "find", cfg);
  for (let i = 0; i < 9; i += 1) recordRecall(state, warm, "find", cfg);
  assert.ok(recallCount(state, hot) >= 12);
  assert.ok(usageKey(hot) === "demo/常查");
  const plan = evaluatePromotion(entries, state, cfg);
  assert.equal(plan.promote.length, 1, "cap allows exactly one promotion");
  assert.equal(plan.promote[0].name, "常查", "the most used memory wins");
});

await test("pinned memories are never demoted even over the cap", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "置顶", body: "被置顶。", pinned: true }));
  writeMemory(root, base({ name: "自动升级", body: "升级过的。", persistent: true }));
  const cfg = settings();
  cfg.promotion.maxPersistent = 1;
  const plan = evaluatePromotion(loadEntries(root), emptyState(), cfg);
  assert.ok(!plan.demote.some((e) => e.name === "置顶"));
  assert.ok(plan.demote.some((e) => e.name === "自动升级"));
});

await test("topics cluster every memory that shares a tag, star-tagged first", (dir) => {
  const root = join(dir, "store");
  for (const [i, name] of ["A 结论", "B 结论", "C 结论"].entries()) {
    writeMemory(root, base({ name, body: `NAS 备份相关结论 ${i}。`, persistent: true, tags: ["NAS"] }));
  }
  writeMemory(root, base({ name: "普通条目", body: "只是参考。", tags: ["NAS"] }));
  const cands = topicCandidates(loadEntries(root), settings());
  assert.equal(cands.length, 1);
  assert.equal(cands[0].topic.toLowerCase(), "nas");
  assert.equal(cands[0].count, 4, "普通条目也进来源，否则 macOS 这类没有星标的标签永远出不了专题");
  assert.equal(cands[0].strongCount, 3);
});

await test("a tag with no persistent memory still becomes a topic candidate", (dir) => {
  const root = join(dir, "store");
  for (const name of ["WiFi 握手失败", "反向 SSH 打通", "鼠须管繁体"]) {
    writeMemory(root, base({ name, body: `${name} 的结论。`, tags: ["mac"] }));
  }
  writeMemory(root, base({ name: "路由器刷机", body: "刷 OpenWrt。", tags: ["router"] }));
  const cands = topicCandidates(loadEntries(root), settings());
  assert.equal(cands.length, 1, JSON.stringify(cands.map((c) => c.topic)));
  assert.equal(cands[0].topic, "mac");
  assert.equal(cands[0].count, 3);
  assert.equal(cands[0].strongCount, 0);
});

await test("curate report finds duplicates and mergeCandidates proposes pairs", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "部署结论", body: "NAS 上用 Docker 跑 SearXNG，端口 8081，代理走 7890。" }));
  writeMemory(root, base({ name: "部署结论-副本", body: "NAS 上用 Docker 跑 SearXNG，端口 8081，代理走 7890，已验证。" }));
  const entries = loadEntries(root);
  const rep = curateReport(entries, emptyState(), settings(), {});
  assert.ok(rep.counts.duplicates >= 1, "duplicate detected");
  const pairs = mergeCandidates(entries, settings(), { limit: 5 });
  assert.ok(pairs.length >= 1);
  assert.ok(pairs[0].similarity > 0.6);
});

await test("secrets are redacted on write, deduped by value and revealable", (dir) => {
  const root = join(dir, "store");
  const secretFile = join(dir, "state", SECRET_FILE);
  const token = "ghp_ABCDEFGHIJKLMNOPQRSTUVWX0123456789";
  writeMemory(root, base({ name: "带秘钥的记忆", body: `GitHub token 是 \`${token}\`，只在本机用。`, secretFile }));
  const [entry] = loadEntries(root);
  assert.ok(!entry.body.includes(token), "plaintext token must not be stored");
  const refs = secretRefs(entry.body);
  assert.equal(refs.length, 1);
  const store = readSecrets(secretFile);
  assert.equal(store.get(refs[0]).value, token);
  const env = readFileSync(secretFile, "utf8");
  assert.match(env, /引用 1 处|未被引用/);
  assert.match(env, new RegExp(refs[0]));
  assert.equal(revealText(entry.body, store), `GitHub token 是 \`${token}\`，只在本机用。`);

  // Same value in another memory reuses the same key instead of duplicating it.
  writeMemory(root, base({ project: "p2", name: "同一秘钥", body: `Again: ${token}`, secretFile }));
  const store2 = readSecrets(secretFile);
  assert.equal(store2.size, store.size, "no duplicate entry for an identical value");
  const ov = secretsOverview(root, secretFile);
  assert.equal(ov.entries.length, store.size);
  assert.ok(ov.entries[0].refs.length >= 2, "usage refs counted across projects");
  assert.ok(ov.entries[0].masked.length > 0 && !ov.entries[0].masked.includes(token));
});

await test("secret note round-trips without stacking usage suffixes", (dir) => {
  const file = join(dir, "state", SECRET_FILE);
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(file, "# NAS wb-proxy API key · 引用 2 处 · 未被引用 · 引用 3 处\nWB_KEY_ABCD=value-1\n", "utf8");
  assert.equal(readSecrets(file).get("WB_KEY_ABCD").note, "NAS wb-proxy API key");
  for (let i = 0; i < 3; i += 1) writeSecrets(file, readSecrets(file));
  const text = readFileSync(file, "utf8");
  assert.equal(readSecrets(file).get("WB_KEY_ABCD").note, "NAS wb-proxy API key");
  assert.equal(text.match(/未被引用/g).length, 1, "usage suffix must not accumulate");
  assert.equal(text.match(/引用 \d+ 处/g), null);
});

await test("hand-written lower-case keys survive a round-trip and stay referencable", (dir) => {
  const file = join(dir, "state", SECRET_FILE);
  mkdirSync(join(dir, "state"), { recursive: true });
  writeFileSync(file, "# UI 手填的 key\nwb_proxy_api_key=abcdef1234567890x\n", "utf8");
  const store = readSecrets(file);
  assert.equal(store.size, 1, "a hand-written key must not be dropped");
  assert.equal(store.get("wb_proxy_api_key").value, "abcdef1234567890x");
  // The reference must round-trip instead of being re-read as `secret: <value>`.
  const body = 'token: `{{secret:wb_proxy_api_key}}`';
  assert.deepEqual(secretRefs(body), ["wb_proxy_api_key"]);
  assert.equal(detectSecrets(body).length, 0, "an existing placeholder is not a new secret");
  assert.equal(redactText(body, store).text, body);
  // A populated file is never wiped by an empty store.
  writeSecrets(file, new Map());
  assert.equal(readSecrets(file).size, 1, "empty store must not delete live keys");
});

await test("Chinese prose after 密码/口令 is not treated as a credential", (dir) => {
  const prose = "密码：**无需**（公钥认证），口令：**只有本机才解除限制**";
  assert.equal(detectSecrets(prose).length, 0);
  const real = redactText("NAS 密码：SuperSecret123456", new Map());
  assert.equal(real.keys.length, 1);
  assert.ok(!real.text.includes("SuperSecret123456"));
});

await test("scanStoreSecrets redacts existing files and keeps tags/flags", (dir) => {
  const root = join(dir, "store");
  const secretFile = join(dir, "state", SECRET_FILE);
  const file = memoryPath(root, "demo", "旧记忆");
  mkdirSync(join(root, "projects", "demo", "memory"), { recursive: true });
  writeFileSync(
    file,
    [
      "---",
      "name: 旧记忆",
      "description: 存量条目",
      "type: reference",
      "project: demo",
      "origin: user",
      "createdAt: 1700000000000",
      "updatedAt: 1700000000000",
      "tags: [NAS, 备份]",
      "volatile: false",
      "pinned: true",
      "---",
      "",
      "key: sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456",
      "",
    ].join("\n"),
    "utf8",
  );
  const res = scanStoreSecrets(root, secretFile);
  assert.equal(res.scanned, 1);
  assert.equal(res.redacted, 1);
  assert.equal(res.keys.length, 1);
  const after = loadEntries(root);
  assert.equal(after.length, 1);
  assert.ok(!after[0].body.includes("sk-ABC"), "secret removed from body");
  assert.equal(after[0].pinned, true, "flags survive the rewrite");
  assert.deepEqual(tagsOf(after[0]).sort(), ["nas", "备份"].sort());
  const again = scanStoreSecrets(root, secretFile);
  assert.equal(again.redacted, 0, "second scan is a no-op");
});

await test("detectSecrets understands tokens, keys and placeholders", () => {
  const found = detectSecrets("token: ghp_ABCDEFGHIJKLMNOPQRSTUVWX0123456789\npassword=hunter2hunter2");
  assert.ok(found.length >= 1);
  assert.equal(found[0].value.startsWith("ghp_"), true);
  const store = new Map();
  const first = redactText("a ghp_ABCDEFGHIJKLMNOPQRSTUVWX0123456789 b", store);
  const second = redactText(first.text, store);
  assert.equal(second.keys.length, 0, "already-redacted text is left alone");
  assert.equal(secretRefs(second.text).length, 1);
  assert.ok(maskValue("ghp_ABCDEFGHIJKLMNOPQRSTUVWX0123456789").includes("…") || maskValue("abcdefghij").includes("…"));
  const keyA = secretKey({ value: "same-value", kind: "token", source: "x" });
  const keyB = secretKey({ value: "same-value", kind: "token", source: "y" });
  assert.equal(keyA.slice(-8), keyB.slice(-8), "hash suffix is content-derived");
  assert.match(keyA, /^SM_TOKEN_/);
  assert.equal(keyA, keyA.toUpperCase());
});

await test("secret env file is human readable and usage is tracked", (dir) => {
  const file = join(dir, "secrets.env");
  const store = new Map();
  upsertSecret(store, { value: "sk-firstvalue0123456789", kind: "token", source: "a.md", project: "p", note: "first" });
  upsertSecret(store, { value: "sk-secondvalue0123456789", kind: "token", source: "b.md", project: "p", note: "second" });
  writeSecrets(file, store);
  const text = readFileSync(file, "utf8");
  assert.match(text, /^# /m, "file starts with a comment header");
  assert.match(text, /first/);
  markUsage(store, [{ project: "p", name: "a", body: `x {{secret:${[...store.keys()][0]}}}`, history: "", description: "" }]);
  writeSecrets(file, store);
  const reloaded = readSecrets(file);
  assert.equal(reloaded.size, 2);
  assert.ok(reloaded.get([...store.keys()][0]).note.includes("first"), "human note survives a roundtrip");
});

await test("secret env file follows the configured memory directory", (dir) => {
  const root = join(dir, "vault");
  const fakeHome = join(dir, "home");
  const settings = normalizeSettings({ storageRoot: root }, fakeHome);
  assert.equal(defaultSecretsFile(fakeHome, settings), join(root, SECRET_MD_FILE), "默认落在记忆目录（md 形态）");
  assert.equal(resolveSecretsFile(settings, fakeHome), join(root, SECRET_MD_FILE));
  assert.equal(resolveSecretsFile(normalizeSettings({}, fakeHome), fakeHome), join(fakeHome, "memories", SECRET_MD_FILE));
  const custom = normalizeSettings({ storageRoot: root, secrets: { file: join(dir, "creds", "own.env") } }, fakeHome);
  assert.equal(resolveSecretsFile(custom, fakeHome), join(dir, "creds", "own.env"), "显式路径优先");

  const legacy = legacySecretsFile(fakeHome);
  mkdirSync(dirname(legacy), { recursive: true });
  writeFileSync(legacy, "KEY=one\n");
  const moved = migrateSecretsFile(settings, fakeHome);
  assert.equal(moved.migrated, true);
  assert.equal(readFileSync(moved.file, "utf8"), "KEY=one\n");
  assert.equal(existsSync(legacy), false, "旧文件被改名保留，不是删除");

  writeFileSync(moved.file, "KEY=two\n");
  writeFileSync(legacy, "KEY=stale\n");
  const again = migrateSecretsFile(settings, fakeHome);
  assert.equal(again.migrated, false, "目标已存在时不覆盖活文件");
  assert.equal(readFileSync(again.file, "utf8"), "KEY=two\n");
});

await test("an emptied secret env file is restored from its snapshots", (dir) => {
  const root = join(dir, "vault");
  const fakeHome = join(dir, "home");
  const settings = normalizeSettings({ storageRoot: root }, fakeHome);
  mkdirSync(root, { recursive: true });
  const live = join(root, SECRET_FILE);
  const bak = `${live}.bak-1700000000000`;
  writeFileSync(bak, "# snapshot\nALPHA=one\nBETA=two\n");
  writeFileSync(live, "# dsh-smart-memory secrets\n");

  const healed = recoverSecretsFromBackups(live, fakeHome);
  assert.equal(healed.recovered, true, "空库应从快照恢复");
  assert.equal(healed.keys, 2);
  assert.equal(healed.from, bak);
  assert.match(readFileSync(live, "utf8"), /ALPHA=one/);
  assert.equal(readSecrets(live).size, 2);

  const again = recoverSecretsFromBackups(live, fakeHome);
  assert.equal(again.recovered, false, "有内容时不动活文件");
  assert.equal(again.keys, 2);

  // 新目录里既没有活文件也没有快照时，回退到旧 state 目录那份。
  const fresh = join(dir, "vault2", SECRET_FILE);
  const legacy = legacySecretsFile(fakeHome);
  mkdirSync(dirname(legacy), { recursive: true });
  writeFileSync(legacy, "GAMMA=three\n");
  mkdirSync(dirname(fresh), { recursive: true });
  const fromLegacy = recoverSecretsFromBackups(fresh, fakeHome);
  assert.equal(fromLegacy.recovered, true);
  assert.equal(fromLegacy.keys, 1);
  assert.match(readFileSync(fresh, "utf8"), /GAMMA=three/);
});

await test("prompt text never carries template braces", (dir) => {
  // DSH 的提示词插值器只认小写 {{变量}}；正文/描述里出现 {{secret:KEY}} 这类
  // 写法会让整轮装配抛 malformed prompt variable reference，所以注入前必须改写。
  assert.equal(promptSafeText("值已脱敏为 {{secret:ID_CARD_WHOYUMMY}}"), "值已脱敏为 [secret:ID_CARD_WHOYUMMY]");
  assert.equal(promptSafeText("裸 {} 也去掉"), "裸  也去掉");
  assert.equal(promptSafeText("没有花括号就不变"), "没有花括号就不变");
  const root = join(dir, "vault");
  const secretFile = join(root, "secrets.env");
  writeMemory(root, {
    name: "身份证",
    description: "本人证件 {{secret:ID_CARD_WHOYUMMY}}",
    type: "user",
    project: "global",
    body: "号码 430702199309031035",
    secretFile,
  });
  const saved = readFileSync(join(root, "projects", "global", "memory", "身份证.md"), "utf8");
  const descLine = saved.split("\n").find((l) => l.startsWith("description:")) || "";
  assert.ok(!descLine.includes("{{"), "落盘描述不带模板语法：" + descLine);
  assert.ok(descLine.includes("[secret:ID_CARD_WHOYUMMY]"), descLine);
  assert.ok(!saved.includes("430702199309031035"), "正文里的证件号被换成占位符");
  const store = readSecrets(secretFile);
  assert.equal(store.size, 1, "证件号落盘成秘钥");
  const prompt = buildIndexPrompt(loadEntries(root), normalizeSettings({ storageRoot: root }, dir), { usage: {} }, "global");
  assert.ok(prompt.includes("[secret:ID_CARD_WHOYUMMY]"), "索引里改写成方括号");
  assert.ok(!prompt.includes("{{"), "索引整体不含 {{");
});

await test("an 18-digit ID number is registered as an idcard secret", (dir) => {
  const hits = detectSecrets("我的身份证号是430702199309031035，别外传");
  const idHits = hits.filter((h) => h.kind === "idcard");
  assert.equal(idHits.length, 1, JSON.stringify(hits));
  assert.equal(idHits[0].value, "430702199309031035");
  assert.equal(detectSecrets("订单号 123456789012345678").filter((h) => h.kind === "idcard").length, 0, "校验位不对的不算");
  const root = join(dir, "vault");
  const secretFile = join(root, "secrets.env");
  writeMemory(root, {
    name: "证件号",
    description: "本人证件号",
    type: "user",
    project: "global",
    body: "号码 430702199309031035",
    secretFile,
  });
  const entry = loadEntries(root)[0];
  assert.match(entry.current, /\{\{secret:[A-Za-z0-9_]+\}\}/, "正文替换成占位符");
  const keys = [...readSecrets(secretFile).keys()];
  assert.equal(keys.length, 1);
  assert.match(keys[0], /IDCARD/, keys[0]);
});

await test("path helpers are cross-platform and reject reserved names", (dir) => {  assert.equal(sanitizeSegment("a/b:c"), "a-b-c");
  assert.match(sanitizeSegment("CON"), /^CON[-_]$/);
  assert.match(sanitizeSegment("nul"), /^nul[-_]$/);
  assert.equal(sanitizeSegment("  "), "", "blank input has no fallback here");
  assert.equal(sanitizeSegment("点. "), "点");
  const long = sanitizeSegment("x".repeat(200));
  assert.ok(long.length <= 80);
  assert.ok(!long.includes(sep), "no separators in a segment");
  assert.equal(sanitizeSegment("e\u0301").normalize("NFC").length, 1, "NFC normalisation");
  const home = homedir();
  assert.equal(expandRoot("~/mem"), join(home, "mem"));
  const varDir = join(dir, "v");
  process.env.DSM_TEST_VAR = varDir;
  assert.equal(expandRoot("%DSM_TEST_VAR%/x"), join(varDir, "x"));
  assert.equal(expandRoot("$DSM_TEST_VAR/x"), join(varDir, "x"));
  assert.ok(isInside(join(home, "a"), join(home, "a", "b", "c")));
  assert.ok(!isInside(join(home, "a"), join(home, "b")));
  assert.equal(projectLabel("global"), "全局");
  assert.ok(projectKeyFromPath(join(home, "notes", "库")).includes("库"));
});

await test("project aliases keep one domain across machines and path spellings", (dir) => {
  const root = join(dir, "store");
  mkdirSync(root, { recursive: true });
  writeFileSync(
    join(root, "project-aliases.json"),
    JSON.stringify({
      aliases: {
        "D:\\Project": "home-pc",
        "/home/lenovo/项目": "dsh",
        "/Users/fun/projects": "writing",
      },
    }),
    "utf8",
  );
  const aliases = loadProjectAliases(root);
  assert.equal(projectKeyFromPath("D:\\Project", aliases), "home-pc");
  assert.equal(projectKeyFromPath("d:\\project\\sub", aliases), "home-pc", "full-path match folds case");
  assert.equal(projectKeyFromPath("/home/lenovo/项目/gen", aliases), "dsh", "subdirectory keeps its root domain");
  assert.equal(projectKeyFromPath("/Users/fun/projects", aliases), "writing");
  assert.equal(projectKeyFromPath("/tmp/elsewhere", aliases), "elsewhere", "unmapped path falls back to basename");
  assert.equal(projectKeyFromPath("", aliases), "global");
  assert.deepEqual(loadProjectAliases(join(dir, "missing")), {}, "missing table is not an error");
});

await test("settings persist, deep-merge sections and quarantine corrupt files", (dir) => {
  const home = join(dir, "home");
  const first = saveSettings(home, { storageRoot: join(dir, "vault"), recall: { topK: 6 } });
  assert.equal(first.recall.topK, 6);
  assert.equal(first.recall.enabled, true, "unspecified leaves keep defaults");
  assert.equal(first.storageRoot, join(dir, "vault"));
  assert.equal(resolveStorageRoot(home, first), join(dir, "vault"));

  const second = saveSettings(home, { recall: { enabled: false } });
  assert.equal(second.recall.topK, 6, "previous values survive a partial patch");
  assert.equal(second.recall.enabled, false);

  const file = settingsPath(home);
  writeFileSync(file, "{ not json", "utf8");
  const recovered = loadSettings(home);
  assert.deepEqual(recovered.recall.topK, DEFAULT_SETTINGS.recall.topK, "falls back to defaults");
  const quarantined = readdirSync(join(file, "..")).filter((n) => n.includes(".corrupt-"));
  assert.ok(quarantined.length >= 1, "broken file kept for inspection");

  const normalized = normalizeSettings({ storageRoot: "~", forgetting: { maxPerRun: 0 } }, home);
  assert.equal(normalized.forgetting.maxPerRun, 1, "invalid numbers clamped to the lower bound");
  assert.equal(normalized.storageRoot, homedir());
});

await test("atomic writes create directories, replace files and tolerate BOM/locks", (dir) => {
  const target = join(dir, "a", "b", "c", "file.txt");
  atomicWriteText(target, "hello");
  assert.equal(readTextSafe(target), "hello");
  atomicWriteText(target, "hello 2");
  assert.equal(readFileSync(target, "utf8"), "hello 2");
  writeFileSync(target, "\uFEFFwith bom", "utf8");
  assert.equal(readTextSafe(target), "with bom", "BOM stripped");

  const lock = join(dir, "x.lock");
  mkdirSync(join(dir), { recursive: true });
  writeFileSync(lock, "stale", "utf8");
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  let ran = false;
  withStoreLock(lock, () => {
    ran = true;
  }, { staleMs: 1000, timeoutMs: 500 });
  assert.equal(ran, true, "stale lock reclaimed");
  assert.equal(existsSync(lock), false, "lock released");

  atomicWriteText(join(dir, "rename-a"), "one");
  renameWithRetry(join(dir, "rename-a"), join(dir, "rename-b"));
  assert.equal(readTextSafe(join(dir, "rename-b")), "one");
  sleepSync(1);
});

await test("revision helpers keep the live body separate from history", () => {
  const body = composeBody("新正文", "旧正文", "", "理由", Date.UTC(2026, 0, 2, 3, 4));
  const split = splitBody(body);
  assert.equal(split.current, "新正文");
  assert.match(split.history, new RegExp("## 修订记录"));
  assert.match(split.history, /旧正文/);
  assert.equal(split.revisions, 1);
  const trimmed = trimHistory("x".repeat(20000), 500);
  assert.ok(trimmed.length <= 20000 + 20, "oversized single part is kept intact");
  const many = trimHistory("## 修订记录\n\n" + Array.from({ length: 60 }, (_, i) => `### 2026-01-01 00:0${i % 10} · r\n\n${"y".repeat(200)}`).join("\n\n"), 1200);
  assert.ok(many.length <= 1600, "small parts are trimmed to the budget");
  assert.equal(REVISION_HEADING, "## 修订记录");
});

await test("updateMemoryFlags changes flags without touching the body", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "标记", body: "正文保持不变。" }));
  const entry = findEntry(loadEntries(root), "demo", "标记");
  updateMemoryFlags(root, entry, { persistent: true, tags: ["甲组", "乙组"] });
  const after = findEntry(loadEntries(root), "demo", "标记");
  assert.equal(after.persistent, true);
  assert.deepEqual(tagsOf(after).sort(), ["乙组", "甲组"].sort());
  assert.equal(after.current, "正文保持不变。");
  assert.equal(after.revisionCount, 0, "flag flips never create revisions");
});

await test("serializeMemory round-trips quotes, newlines and unicode", () => {
  const text = serializeMemory({
    project: "demo", name: "带: 冒号", description: '引号 "x" 与\n换行',
    type: "other", origin: "user", createdAt: 1, updatedAt: 2, body: "正文\n第二行",
    tags: ["a b", "中文"], pinned: false, persistent: true, volatile: true,
    revisionCount: 0, topic: "测试", sources: [], archivedAt: 0, archivedReason: "", mergedFrom: "",
    history: "", current: "正文\n第二行", id: "demo/带: 冒号", path: "",
  });
  const parsed = parseFrontmatter(text);
  assert.equal(parsed.fields.name, "带: 冒号");
  assert.equal(parsed.fields.persistent, "true");
  assert.ok(parsed.body.includes("第二行"));
});

await test("delete removes only the requested memory and rebuilds its index", (dir) => {
  const root = join(dir, "store");
  writeMemory(root, base({ name: "要删的" }));
  writeMemory(root, base({ name: "要留的" }));
  const entries = loadEntries(root);
  const target = findEntry(entries, "demo", "要删的");
  deleteMemoryFile(root, target);
  const left = loadEntries(root).map((e) => e.name);
  assert.deepEqual(left, ["要留的"]);
  const idx = readFileSync(join(root, "projects", "demo", "MEMORY.md"), "utf8");
  assert.doesNotMatch(idx, /要删的/);
  assert.equal(findEntryById(loadEntries(root), "demo/要删的"), null);
});

await test("snippets and list projects behave on an empty store", (dir) => {
  const root = join(dir, "store");
  mkdirSync(projectsRoot(root), { recursive: true });
  assert.deepEqual(loadEntries(root), []);
  assert.deepEqual(listProjects(loadEntries(root)), []);
  const state = emptyState();
  assert.deepEqual(search([], "anything", { state, settings: settings() }), []);
  assert.equal(buildIndexPrompt([], settings(), state, "p1"), "");
  assert.equal(snippet({ name: "x", description: "", current: "", body: "" }), "");
});

await test("similarity helpers are stable on CJK text", () => {
  const a = "NAS 上用 Docker 跑 SearXNG，端口 8081";
  const b = "NAS 上用 Docker 跑 SearXNG，端口 8081，已修好";
  const profiles = coreTest.similarityProfiles([
    { name: "a", description: a, body: a },
    { name: "b", description: b, body: b },
    { name: "c", description: "完全不同的一句话关于 GPU 显存", body: "显存跑满" },
  ]);
  const sim = coreTest.similarity(profiles[0], profiles[1]);
  assert.ok(sim > 0.6 && sim <= 1);
  assert.ok(coreTest.similarity(profiles[0], profiles[2]) < 0.3);
  assert.equal(coreTest.jaccard(new Set(["a", "b", "c"]), new Set(["a", "b", "c"])), 1);
});

await test("search tiers: persistent first, archived only as a fallback", (dir) => {
  const root = join(dir, "store");
  const state = emptyState();
  const cfg = settings();
  writeMemory(root, base({ name: "本机硬件-普通版", description: "本机 PC 硬件配置：4060 Ti", tags: ["硬件"] }));
  writeMemory(root, base({ name: "本机硬件-持久版", description: "本机 PC 硬件配置：4060 Ti", tags: ["硬件"], persistent: true }));
  const live = loadEntries(root);
  const hits = search(live, "本机 PC 硬件配置", { state, settings: cfg, preferPersistent: true, limit: 2 });
  assert.equal(hits.length, 2, "both hits returned");
  assert.equal(hits[0].entry.persistent, true, "persistent tier is ranked first");

  // 归档条目默认不出现，带“以前”线索且活跃档为空时才兜底。
  const cold = writeMemory(root, base({ name: "很久以前的本机配置", description: "老机器的内存条是 DDR3" }));
  archiveEntry(root, cold, "测试归档");
  const afterArchive = loadEntries(root);
  const quiet = search(afterArchive, "DDR3 内存条", { state, settings: cfg, preferPersistent: true });
  assert.equal(quiet.length, 0, "archived entry stays hidden without opt-in");
  const fallback = search(afterArchive, "DDR3 内存条 以前", { state, settings: cfg, preferPersistent: true, archivedFallback: true });
  assert.equal(fallback.length, 1, "archived fallback finds the cold entry");
  assert.equal(fallback[0].entry.archived, true);
});

await test("archivedIntent only fires on archive/time cues", () => {
  assert.equal(archivedIntent("查一下已归档的记忆"), true);
  assert.equal(archivedIntent("这个事很久以前提过"), true);
  assert.equal(archivedIntent("本机 PC 硬件配置"), false);
  assert.equal(archivedIntent(""), false);
});

await test("topicCandidates skips generic tags and honours skipTags", (dir) => {
  const root = join(dir, "store");
  const cfg = settings();
  cfg.topics.skipTagCount = 3; // 出现超过 3 次的标签算泛标签
  for (let i = 0; i < 4; i += 1) {
    writeMemory(root, base({ name: `泛标签-${i}`, description: `第 ${i} 条`, tags: ["pc"], persistent: true }));
  }
  writeMemory(root, base({ name: "显卡-1", description: "4060 Ti", tags: ["显卡"], persistent: true }));
  writeMemory(root, base({ name: "显卡-2", description: "4060 Ti 驱动", tags: ["显卡"], persistent: true }));
  writeMemory(root, base({ name: "显卡-3", description: "4060 Ti 温度", tags: ["显卡"], persistent: true }));
  const entries = loadEntries(root);
  const cands = topicCandidates(entries, cfg);
  assert.deepEqual(cands.map((c) => c.topic), ["显卡"], "generic tag pc dropped, 显卡 kept");

  cfg.topics.skipTags = ["显卡"];
  assert.equal(topicCandidates(entries, cfg).length, 0, "explicit skipTags wins");
});

await test("subject clustering helpers group, dedupe and validate", (dir) => {
  const root = join(dir, "store");
  const cfg = settings();
  const a = writeMemory(root, base({ name: "硬件-1", description: "4060 Ti 16G", project: "Project" }));
  const b = writeMemory(root, base({ name: "硬件-2", description: "内存 64G", project: "global" }));
  const c = writeMemory(root, base({ name: "硬件-3", description: "电源 750W", project: "Project" }));
  const d = writeMemory(root, base({ name: "无关", description: "Quest3 侧载" }));
  const entries = loadEntries(root);

  const pack = buildSubjectCards(entries, { maxCards: 2 });
  assert.equal(pack.cards.length, 2);
  assert.equal(pack.total, 4);
  assert.equal(pack.truncated, true);

  const groups = selectSubjectGroups(
    { groups: [
      { subject: "本机硬件配置", ids: [a.id, b.id, c.id, "不存在/条目", a.id] },
      { subject: "两条太少", ids: [d.id, a.id] },
    ] },
    entries,
    cfg,
  );
  assert.equal(groups.length, 1, "only the valid 3+ group survives");
  assert.equal(groups[0].slug, "本机硬件配置");
  assert.equal(groups[0].count, 3);
  assert.deepEqual(groups[0].projects.sort(), ["Project", "global"]);
  assert.equal(groups[0].existing, "");

  // 主题名 → 可当文件名的 slug
  assert.equal(subjectSlug("专题-本机硬件配置"), "本机硬件配置");
  assert.equal(subjectSlug("   "), "主题");
  assert.ok(!/[\\/:*?"<>|]/.test(subjectSlug("A/B:C*D?E")));
});

await test("subject groups keep domain and pipeline levels apart", (dir) => {
  const root = join(dir, "store");
  const cfg = settings();
  const made = ["显卡", "内存", "驱动", "H3管线", "H3参数", "H3验收"].map((n, i) =>
    writeMemory(root, base({ name: n, description: `d${i}`, project: i % 2 ? "Project" : "global", tags: ["PC", "管线"] })),
  );
  const entries = loadEntries(root);
  const [a, b, c, d, e, f] = made;

  const hint = subjectTagHint(entries, { minCount: 2 });
  assert.deepEqual(hint.map((x) => x.tag).sort(), ["pc", "管线"], "tag hint counts active memories");
  assert.equal(subjectTagHint(entries, { minCount: 99 }).length, 0);

  const groups = selectSubjectGroups(
    { groups: [
      { subject: "本机 PC 硬件", level: "domain", ids: [a.id, b.id, c.id] },
      { subject: "H3 视频生成管线", level: "pipeline", ids: [a.id, d.id, e.id, f.id] },
      { subject: "又一个领域组", level: "domain", ids: [a.id, b.id] },
    ] },
    entries,
    cfg,
  );
  assert.equal(groups.length, 2, "同一条记忆可同时进领域组和管线组，同层不重复");
  assert.deepEqual(groups.map((g) => g.level).sort(), ["domain", "pipeline"]);
  assert.equal(groups.find((g) => g.level === "pipeline").count, 4);

  const tight = { topics: { ...cfg.topics, subject: { ...cfg.topics.subject, maxGroups: 1 } } };
  const one = selectSubjectGroups({ groups: [{ subject: "本机硬件", level: "domain", ids: [a.id, b.id, c.id] }] }, entries, tight);
  assert.equal(one.length, 1, "maxGroups still caps the result");
});

await test("topic sources keep the project/name ids intact", (dir) => {
  const root = join(dir, "store");
  const entry = writeMemory(
    root,
    base({ name: "专题-某主题", topic: "某主题", tags: ["专题"], sources: ["Project/某条目", "global/别的条目", "Project/某条目"] }),
  );
  assert.deepEqual(entry.sources, ["Project/某条目", "global/别的条目"], "斜杠与大小写都要留住，重复要去掉");
  const reloaded = loadEntries(root).find((e) => e.id === entry.id);
  assert.deepEqual(reloaded.sources, ["Project/某条目", "global/别的条目"]);
});

await test("subject names spelled differently resolve to one topic", (dir) => {
  const root = join(dir, "store");
  const cfg = settings();
  assert.equal(subjectKey("H3-视频生成管线"), subjectKey("专题-H3视频生成管线"));
  assert.equal(subjectKey("Qwen4 本地部署调优"), subjectKey("Qwen4-本地部署调优"));

  const made = [1, 2, 3].map((i) => writeMemory(root, base({ name: `H3-卡点-${i}`, description: `d${i}` })));
  writeMemory(root, base({ name: "专题-H3视频生成管线", topic: "H3视频生成管线", tags: ["专题"], body: "旧汇总" }));
  const entries = loadEntries(root);
  const groups = selectSubjectGroups(
    { groups: [
      { subject: "H3-视频生成管线", level: "pipeline", ids: made.map((m) => m.id) },
      { subject: "H3视频生成管线", level: "pipeline", ids: made.map((m) => m.id) },
    ] },
    entries,
    cfg,
  );
  assert.equal(groups.length, 0, "同名的已有专题与两种拼写都不再新建");
});

/* ------------------------------------------------------------------ */

await test("fallbackDefineTool compiles the author spec the way the host does", async () => {
  const tool = fallbackDefineTool({
    name: "demo_tool",
    description: "演示",
    parameters: {
      name: { type: "string", required: true, description: "名字" },
      type: { type: "string", required: true, enum: ["a", "b"] },
      count: { type: "number", description: "可选数字" },
      tags: { type: "array", items: { type: "string" } },
      deep: { type: "object", properties: { inner: { type: "boolean", required: true } } },
    },
    output: {
      schema: { type: "object", additionalProperties: false, properties: { text: { type: "string", required: true } } },
      render: (_args, value) => value.text,
    },
    isConcurrencySafe: () => true,
    timeoutMs: 5000,
    execute: async (args) => ({ text: `ok ${args.name}` }),
  });

  assert.equal(tool.name, "demo_tool");
  assert.equal(tool.parameters.type, "object");
  assert.deepEqual([...tool.parameters.required].sort(), ["name", "type"], "required 提升到父级");
  assert.equal(tool.parameters.properties.name.required, undefined, "属性上不再保留 required");
  assert.deepEqual(tool.parameters.properties.type.enum, ["a", "b"]);
  assert.equal(tool.parameters.properties.count.type, "number");
  assert.equal(tool.parameters.properties.tags.items.type, "string");
  assert.deepEqual(tool.parameters.properties.deep.required, ["inner"], "嵌套对象也要提升");
  assert.equal(tool.output.schema.additionalProperties, false);
  assert.deepEqual(tool.output.schema.required, ["text"]);
  assert.equal(tool.timeoutMs, 5000);
  assert.equal(tool.isConcurrencySafe(), true);

  await assert.rejects(() => tool.execute({ type: "a" }, {}), /name is required/);
  await assert.rejects(() => tool.execute({ name: "x", type: "c" }, {}), /type must be one of/);
  await assert.rejects(() => tool.execute({ name: "x", type: "a", count: "5" }, {}), /count must be number/);
  assert.deepEqual(await tool.execute({ name: "x", type: "a" }, {}), { text: "ok x" });
  assert.equal(tool.output.render({}, { text: "渲染" }), "渲染");
});

/* ------------------------------------------------------------------ */

process.stdout.write(`\n${pass} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) {
    process.stdout.write(`\n${f.name}\n${f.error && f.error.stack ? f.error.stack : f.error}\n`);
  }
  process.exit(1);
}
