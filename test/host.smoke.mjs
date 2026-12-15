/**
 * Host smoke test: boots SmartMemoryService against a throwaway home + store,
 * with the DSH runtime packages replaced by local stubs (see test/hooks.mjs).
 *
 * This catches wiring bugs that syntax checks cannot: tool registration,
 * prompt section registration, Remote payload shapes, secret redaction and the
 * agent/pre-step injection.
 *
 *   node test/host.smoke.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "dsm-host-"));
process.env.DSH_HOME = join(dir, "home");

register("./hooks.mjs", import.meta.url);

const { Service } = await import("@deepseek-ai/cordis");
const { SmartMemoryService } = await import("../index.js");

const tools = new Map();
const commands = new Map();
const sections = [];
const listeners = new Map();
const cleanups = [];

const ctx = {
  get(name) {
    if (name === "systemPrompt") return { section: (section) => sections.push(section) };
    if (name === "tools") {
      return { register: (definition) => tools.set(definition.name, definition), get: (toolName) => tools.get(toolName) };
    }
    if (name === "commands") {
      return {
        register: (definition) => {
          commands.set(definition.name, definition);
          return () => commands.delete(definition.name);
        },
      };
    }
    if (name === "agentDefaultModel") return { currentSelection: () => ({ provider: "test-provider", model: "test-model" }) };
    if (name === "llm") return {};
    return undefined;
  },
  on(name, handler) {
    const list = listeners.get(name) || [];
    list.push(handler);
    listeners.set(name, list);
  },
  effect(fn) {
    cleanups.push(fn());
  },
};

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    process.stdout.write(`  ok  ${name}\n`);
  } catch (error) {
    failures.push({ name, error });
    process.stdout.write(`FAIL  ${name}\n      ${error && error.message ? error.message : error}\n`);
  }
}

/** Unwrap the `{ ok, value }` / `{ ok, error }` envelope used by every Remote. */
function value(res) {
  assert.ok(res && typeof res === "object", "Remote returned nothing");
  assert.equal(res.ok, true, JSON.stringify(res.error || res));
  return res.value;
}
function errorOf(res) {
  assert.equal(res.ok, false, "expected a failure envelope");
  return res.error;
}

const service = new SmartMemoryService(ctx, { storageRoot: join(dir, "store") });
service[Service.init]();
await new Promise((resolve) => setTimeout(resolve, 100)); // tool registration is async (dynamic import)

const id = (name) => `demo/${name}`;
const exec = { agent: { session: { header: { cwd: "D:\\work\\demo" } } } };

await check("init registers prompt section, pre-step listener, 6 tools and a disposer", () => {
  assert.equal(sections.length, 1);
  assert.equal(sections[0].name, "dsh-smart-memory");
  assert.equal(sections[0].order, 90);
  assert.equal(typeof sections[0].text, "function");
  assert.ok(listeners.get("agent/pre-step") && listeners.get("agent/pre-step").length === 1);
  assert.equal(cleanups.length, 2, "维护定时器 + 命令反注册");
  assert.equal(typeof cleanups[0], "function");
  assert.equal(typeof cleanups[1], "function");
  assert.deepEqual([...tools.keys()].sort(), [
    "memory_curate",
    "memory_find",
    "memory_get",
    "memory_list",
    "memory_save",
    "memory_secret",
  ]);
});

await check("slash commands register and answer without a model", async () => {
  assert.deepEqual([...commands.keys()].sort(), ["memory-report", "memory-topic", "memory-topics"]);
  assert.match(commands.get("memory-topic").description, /专题/);

  const listed = await commands.get("memory-topics").handler({ agent: {}, rawInput: "" });
  assert.equal(listed.kind, "success", listed.text);
  assert.match(listed.text, /还没有专题/);

  const run = await commands.get("memory-topic").handler({ agent: {}, rawInput: "" });

  assert.equal(run.kind, "success");
  assert.match(run.text, /跳过/, "空库时归集应当直接说明跳过原因");

  const report = await commands.get("memory-report").handler({ agent: {}, rawInput: "" });
  assert.equal(report.kind, "success", report.text);
  assert.match(report.text, /记忆库/);
});

await check("overview reports paths, defaults, counts and AI route", async () => {
  const d = value(await service.overview());
  assert.equal(d.storageRoot, join(dir, "store"));
  assert.equal(d.home, join(dir, "home"));
  assert.equal(d.settings.recall.topK, 4);
  assert.equal(d.defaults.recall.topK, 4);
  assert.ok(existsSync(join(dir, "store", "projects")), "store bootstrapped");
  assert.equal(d.counts.active, 0);
  assert.deepEqual(d.counts.byType, {}, "byType only lists populated types");
  assert.equal(d.ai.enabled, true);
  assert.deepEqual(d.ai.route, { provider: "test-provider", model: "test-model" });
  assert.equal(d.tools.registered, 6);
  assert.deepEqual(d.tools.skipped, []);
  assert.equal(d.tools.error, "");
  assert.equal(d.secrets.file, join(dir, "store", "secrets.md"), "secret env file follows the memory directory");
});

await check("create / list / get / search / recallTest round-trip", async () => {
  const item = value(
    await service.create({
      name: "NAS 部署",
      description: "NAS 上用 Docker 跑 SearXNG",
      type: "project",
      project: "demo",
      body: "结论：Docker compose 起 SearXNG，端口 8081。",
      tags: "nas,searxng",
    }),
  ).item;
  assert.equal(item.id, id("NAS 部署"));
  assert.deepEqual(item.tags, ["nas", "searxng"]);

  const listed = value(await service.list({ project: "demo" }));
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].name, "NAS 部署");
  assert.equal(listed.stats.archived, 0);
  assert.equal(listed.items[0].body, undefined, "list payload stays slim");

  const got = value(await service.get({ id: id("NAS 部署") }));
  assert.match(got.item.body, /SearXNG/);
  assert.ok(Array.isArray(got.curve) && got.curve.length > 1);

  const found = value(await service.search({ query: "SearXNG 端口", project: "demo" }));
  assert.equal(found.total, 1, JSON.stringify(found));
  assert.ok(found.hits[0].score > 0);

  const recall = value(await service.recallTest({ query: "NAS 怎么部署", project: "demo" }));
  assert.equal(recall.hits.length, 1);
  assert.match(recall.hits[0].snippet, /SearXNG/);
  assert.ok(recall.hits[0].retrievability > 0.9, "fresh memory is fully retrievable");
});

await check("prompt index renders for a workspace cwd and stays empty without one", () => {
  const text = sections[0].text({ agent: { session: { header: { cwd: "D:\\work\\demo" } } } });
  assert.match(text, /持久记忆索引/);
  assert.match(text, /NAS 部署/);
  assert.match(text, /#nas/);
  assert.equal(sections[0].text({ agent: { session: { header: { cwd: "" } } } }), "");
  assert.equal(sections[0].text({}), "");
});

await check("update records a revision while get returns only the current body", async () => {
  value(await service.update({ id: id("NAS 部署"), body: "结论：改用 8082 端口。", reason: "端口冲突" }));
  const got = value(await service.get({ id: id("NAS 部署") }));
  assert.equal(got.item.body, "结论：改用 8082 端口。", "body carries the current text only");
  assert.match(got.item.history, /## 修订记录/);
  assert.match(got.item.history, /8081/, "old text moved into the revision log");
  assert.match(got.item.fullBody, /8082/);
  assert.match(got.item.fullBody, /8081/);
  assert.equal(got.item.revisionCount, 1);
  assert.equal(got.item.hasHistory, true);
  const file = readFileSync(join(dir, "store", "projects", "demo", "memory", "NAS 部署.md"), "utf8");
  assert.match(file, /## 修订记录/);
  assert.match(file, /端口冲突/);
});

await check("memory_save tool resolves the project from the session cwd", async () => {
  const tool = tools.get("memory_save");
  const saved = await tool.execute(
    { name: "工具写入", description: "通过工具保存", type: "reference", body: "工具链路正常。" },
    exec,
  );
  assert.match(saved.text, /已保存|已更新/);
  const listed = value(await service.list({ project: "demo" }));
  assert.ok(listed.items.some((i) => i.name === "工具写入"), JSON.stringify(listed.items.map((i) => i.name)));
});

await check("memory_save 的 device 参数自动补端前缀与 dev 标签", async () => {
  const tool = tools.get("memory_save");
  const saved = await tool.execute(
    { name: "maibot-部署", description: "NAS 上的机器人", type: "reference", body: "跑在 NAS。", project: "demo", device: "nas" },
    exec,
  );
  assert.match(saved.text, /NAS-maibot-部署/);
  const listed = value(await service.list({ project: "demo" }));
  const hit = listed.items.find((i) => i.name === "NAS-maibot-部署");
  assert.ok(hit, JSON.stringify(listed.items.map((i) => i.name)));
  assert.ok((hit.tags || []).includes("dev-nas"), JSON.stringify(hit.tags));
  // 已带端前缀时不再重复加
  const again = await tool.execute(
    { name: "WIN-teac-asio", description: "音频", type: "reference", body: "x", project: "demo", device: "win" },
    exec,
  );
  assert.match(again.text, /WIN-teac-asio/);
  assert.doesNotMatch(again.text, /WIN-WIN-/);
});

await check("archive / restore / deleteMemory behave transitively", async () => {
  const archived = value(await service.archive({ id: id("工具写入") }));
  assert.equal(archived.archived, 1);
  const listed = value(await service.list({ project: "demo", includeArchived: true }));
  assert.equal(listed.stats.archived, 1);
  const restored = value(await service.restore({ id: id("工具写入") }));
  assert.equal(restored.restored, 1);
  value(await service.deleteMemory({ id: id("工具写入") }));
  assert.equal(errorOf(await service.get({ id: id("工具写入") })).code, "not-found");
});

await check("settings round-trip merges partial sections and reset restores defaults", async () => {
  const saved = value(await service.setSettings({ recall: { topK: 7 }, storageRoot: join(dir, "store") }));
  assert.equal(saved.settings.recall.topK, 7);
  assert.equal(saved.settings.recall.enabled, true, "untouched leaves survive");
  const read = value(await service.getSettings());
  assert.equal(read.settings.recall.topK, 7);
  const reset = value(await service.resetSettings({}));
  assert.equal(reset.settings.recall.topK, 4);
});

await check("secrets redact on write, list masked, reveal on demand", async () => {
  const token = "ghp_ABCDEFGHIJKLMNOPQRSTUV0123456789";
  const created = value(
    await service.create({
      name: "带秘钥",
      description: "token 示例",
      type: "reference",
      project: "demo",
      body: `token: ${token}`,
    }),
  );
  assert.ok(!created.item.body.includes(token), "plaintext never stored");
  assert.ok(created.item.secretKeys.length === 1, JSON.stringify(created.item.secretKeys));

  const secrets = value(await service.secrets());
  assert.equal(secrets.entries.length, 1);
  const key = secrets.entries[0].key;
  assert.ok(!secrets.entries[0].masked.includes(token));
  assert.equal(secrets.entries[0].refs.length, 1);

  const revealed = value(await service.revealSecret({ key }));
  assert.equal(revealed.key, key);
  assert.equal(revealed.value, token);

  const raw = readFileSync(secrets.file, "utf8");
  assert.match(raw, /# 凭据库|dsh-smart-memory secrets/);
  assert.match(raw, new RegExp(`${key}=`));
});

await check("secrets env follows a storage directory change", async () => {
  const before = value(await service.secrets()).file;
  assert.equal(before, join(dir, "store", "secrets.md"));
  assert.ok(existsSync(before), "secrets file already written");
  const nextRoot = join(dir, "store2");
  const res = value(await service.setSettings({ storageRoot: nextRoot }));
  assert.equal(res.root, nextRoot);
  const after = value(await service.secrets()).file;
  assert.equal(after, join(nextRoot, "secrets.md"), "新目录接管秘钥表");
  assert.ok(existsSync(after), "秘钥表跟着搬过去了");
  assert.ok(!existsSync(before), "旧文件改名保留");
  const gi = join(nextRoot, ".gitignore");
  assert.ok(existsSync(gi) && readFileSync(gi, "utf8").includes("secrets.md"), "新目录带 .gitignore");
  // Put the store back so the remaining cases see the original memories.
  const back = value(await service.setSettings({ storageRoot: join(dir, "store") }));
  assert.equal(back.root, join(dir, "store"));
  assert.equal(value(await service.secrets()).file, join(dir, "store", "secrets.md"));
});

await check("secrets env also follows a custom secrets.file path", async () => {
  const base = join(dir, "store", "secrets.md");
  assert.equal(value(await service.secrets()).file, base);
  const custom = join(dir, "creds", "own.env");
  const res = value(await service.setSettings({ secrets: { file: custom } }));
  assert.equal(value(await service.secrets()).file, custom, "自定义路径生效");
  assert.ok(existsSync(custom), "秘钥表搬到自定义路径");
  assert.ok(!existsSync(base), "旧文件改名保留");
  // 再指回记忆目录：自定义那份跟着搬回来，键不丢
  const back = value(await service.setSettings({ secrets: { file: "" } }));
  assert.equal(value(await service.secrets()).file, base);
  assert.ok(existsSync(base), "回到记忆目录");
  const keys = value(await service.secrets()).entries.map((e) => e.key);
  assert.ok(keys.length >= 1, "搬来搬去没丢键：" + keys.join(","));
  assert.ok(res && back, "两次设置都成功");
});

await check("report and topics answer on a populated store", async () => {
  const rep = value(await service.report({ project: "demo" }));
  assert.match(rep.text, /记忆/);
  assert.ok(rep.report && typeof rep.report === "object");
  const topics = value(await service.topics({}));
  assert.ok(Array.isArray(topics.candidates));
  assert.ok(Array.isArray(topics.existing));
});

await check("list scope filter and subject rollup degrade gracefully", async () => {
  const made = value(
    await service.create({ name: "专题-演示", description: "汇总演示", type: "reference", project: "demo", body: "汇总正文", topic: "演示", persistent: true }),
  );
  assert.ok(Array.isArray(made.item.sources), "toItem exposes sources for the viewer");

  const persist = value(await service.list({ scope: "persistent", limit: 50 }));
  assert.ok(persist.items.length >= 1);
  assert.ok(persist.items.every((it) => it.persistent || it.pinned), "scope=persistent keeps only ★/📌");

  const topicOnly = value(await service.list({ scope: "topic", limit: 50 }));
  assert.ok(topicOnly.items.length >= 1);
  assert.ok(topicOnly.items.every((it) => Boolean(it.topic)));

  const state = value(await service.subjectTopics({}));
  assert.ok(Array.isArray(state.existing));
  assert.equal(typeof state.cards.total, "number");
  assert.equal(typeof state.settings.subject.maxGroups, "number");

  // 冒烟环境没有 llm 服务：开 AI 后归集也必须返回错误字段而不是抛异常。
  value(await service.create({ name: "硬件-甲", description: "RTX 4060 Ti 16G", type: "reference", project: "demo", body: "显存 16G。" }));
  value(await service.create({ name: "硬件-乙", description: "内存 DDR5 64G", type: "reference", project: "demo", body: "两条 32G。" }));
  value(await service.create({ name: "硬件-丙", description: "电源 750W 金牌", type: "reference", project: "demo", body: "够用。" }));
  value(await service.setSettings({ ai: { enabled: true } }));
  const run = value(await service.subjectTopics({ run: true }));
  assert.ok(Array.isArray(run.groups));
  assert.ok(run.errors.length > 0, "missing llm is reported in errors[]: " + JSON.stringify(run.skipped || ""));
  assert.match(run.errors.join(" "), /llm|模型/);
  value(await service.setSettings({ ai: { enabled: false } }));
});

await check("pre-step injects a <memory-recall> message and records usage", async () => {
  const handler = listeners.get("agent/pre-step")[0];
  const decision = { kind: "proceed", messages: [] };
  const result = await handler(
    {
      messages: [{ source: { kind: "user" }, content: [{ type: "text", text: "NAS 上 SearXNG 用哪个端口" }] }],
      agent: { session: { header: { cwd: "D:\\work\\demo" } } },
    },
    async () => decision,
  );
  assert.notEqual(result, decision, "decision replaced with an injected message");
  assert.equal(result.messages.length, 1);
  assert.match(result.messages[0].content[0].text, /^<memory-recall>/);
  assert.match(result.messages[0].content[0].text, /NAS 部署/);
  assert.equal(result.messages[0].source.kind, "memory-recall");
});

await check("a rejecting pre-step decision is left untouched", async () => {
  const handler = listeners.get("agent/pre-step")[0];
  const decision = { kind: "reject" };
  const result = await handler({ messages: [], agent: null }, async () => decision);
  assert.equal(result, decision);
});

await check("log remote returns lines and secret scan is idempotent", async () => {
  const logged = value(await service.log({ limit: 10 }));
  assert.ok(Array.isArray(logged.lines));
  const scan = value(await service.scanSecrets({}));
  assert.equal(scan.redacted, 0);
});

await check("typert manifest satisfies the loader contract", async () => {
  // The real typert-loader rejects a service without a `types` array, which
  // silently costs the plugin its whole remote surface (and its tools).
  const manifest = (await import("../typert.host.js")).default;
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(manifest.package, pkg.name);
  assert.equal(manifest.face, "host");
  assert.ok(Array.isArray(manifest.schemas));
  assert.ok(Array.isArray(manifest.invocations));
  assert.equal(manifest.invocations.length, 28);
  const service = manifest.model.services[0];
  assert.equal(service.key, "smartMemory");
  assert.ok(Array.isArray(service.tags));
  assert.ok(Array.isArray(service.types), "service.types must be an array");
  assert.ok(service.types.length > 0, "declare at least ResultEnvelope / MemoryItem");
  for (const type of service.types) {
    assert.equal(typeof type.name, "string");
    assert.ok(type.declaration.length > 0);
  }
  for (const invocation of manifest.invocations) {
    assert.equal(invocation.result.mode, "strict");
    assert.equal(typeof invocation.parameters[0].codec.create, "function");
  }
  const exported = new Set(service.members.map((m) => m.name));
  for (const name of ["overview", "search", "recallTest", "setSettings", "revealSecret"]) assert.ok(exported.has(name), name);

  // Browser-side RemoteNamespaceService defines these on its prototype, and the
  // client api refuses any method that shadows them ("conflicts with its
  // namespace service"). It only bites in a real browser, so pin it here.
  const reserved = new Set([
    "ctx", "empty", "invokeRemote", "methods", "name", "namespace",
    "has", "install", "installDirect", "installScoped", "remove",
  ]);
  for (const name of exported) assert.ok(!reserved.has(name), `remote method "${name}" collides with the client namespace service`);
});

await check("unknown ids fail with a code instead of throwing", async () => {
  assert.equal(errorOf(await service.get({ id: "demo/不存在" })).code, "not-found");
  assert.equal(errorOf(await service.create({ description: "没有名字" })).code, "invalid-name");
  assert.equal(errorOf(await service.archive({})).code, "invalid-request");
});

for (const cleanup of cleanups) {
  try {
    cleanup();
  } catch {
    /* ignore */
  }
}
try {
  rmSync(dir, { recursive: true, force: true });
} catch {
  /* windows may still hold a handle */
}

process.stdout.write(`\n${passed} passed, ${failures.length} failed\n`);
if (failures.length) {
  for (const f of failures) process.stdout.write(`\n${f.name}\n${f.error && f.error.stack ? f.error.stack : f.error}\n`);
  process.exit(1);
}

