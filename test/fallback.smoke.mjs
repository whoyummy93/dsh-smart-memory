/**
 * Fallback smoke test — the NAS/link-install scenario.
 *
 * `@deepseek-ai/dsh-tools` lives in DSH's own node_modules graph. A plugin
 * installed by link (e.g. `~/.dsh/plugins/dsh-smart-memory`) may not resolve
 * it, and before 0.2.9 that aborted tool registration entirely. This run stubs
 * only `cordis` + `dsh-typert-protocol` (leaving dsh-tools / dsh-llm genuinely
 * unresolvable) and asserts the six memory tools still register through the
 * built-in `fallbackDefineTool`.
 *
 *   node test/fallback.smoke.mjs
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "dsm-fallback-"));
process.env.DSH_HOME = join(dir, "home");

register("./hooks-fallback.mjs", import.meta.url);

const { Service } = await import("@deepseek-ai/cordis");
const { SmartMemoryService } = await import("../index.js");

const tools = new Map();
const sections = [];
const cleanups = [];

const ctx = {
  get(name) {
    if (name === "systemPrompt") return { section: (section) => sections.push(section) };
    if (name === "tools") {
      return { register: (definition) => tools.set(definition.name, definition), get: (toolName) => tools.get(toolName) };
    }
    if (name === "commands") return { register: () => () => {} };
    if (name === "agentDefaultModel") return { currentSelection: () => ({ provider: "test-provider", model: "test-model" }) };
    if (name === "llm") return {};
    return undefined;
  },
  on() {},
  effect(fn) {
    cleanups.push(fn());
  },
};

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    fn();
    passed += 1;
    process.stdout.write(`  ok  ${name}\n`);
  } catch (error) {
    failures.push({ name, error });
    process.stdout.write(`FAIL  ${name}\n      ${error && error.message ? error.message : error}\n`);
  }
}

const store = join(dir, "store");
const service = new SmartMemoryService(ctx, { storageRoot: store });
service[Service.init]();
await new Promise((resolve) => setTimeout(resolve, 200));

const logText = (() => {
  // writeLog() targets <DSH_HOME>/state/<plugin>/curation.log, not the store root.
  const candidates = [join(dir, "home", "state", "dsh-smart-memory", "curation.log")];
  for (const file of candidates) if (existsSync(file)) return readFileSync(file, "utf8");
  return "";
})();

check("dsh-tools 真的解析不到时，日志记录了兜底", () => {
  assert.match(logText, /dsh-tools 不可解析，改用内置 defineTool 兜底/);
  assert.match(logText, /tools registered \(builtin defineTool fallback\)/);
});

check("6 个记忆工具仍然注册成功", () => {
  assert.deepEqual(
    [...tools.keys()].sort(),
    ["memory_curate", "memory_find", "memory_get", "memory_list", "memory_save", "memory_secret"],
  );
  assert.equal(service._toolState.registered, 6);
  assert.equal(service._toolState.error, "");
});

check("参数被编译成 JSON Schema（不再是作者 spec）", () => {
  const save = tools.get("memory_save");
  assert.equal(save.parameters.type, "object");
  assert.ok(Array.isArray(save.parameters.required));
  assert.deepEqual([...save.parameters.required].sort(), ["body", "description", "name", "type"]);
  assert.equal(save.parameters.properties.name.type, "string");
  assert.equal(save.parameters.properties.name.required, undefined, "required 必须从属性挪到父级数组");
  const type = save.parameters.properties.type;
  assert.ok(Array.isArray(type.enum) && type.enum.includes("feedback"));
});

check("数组参数的 items 也被转换", () => {
  const curate = tools.get("memory_curate");
  const sources = curate.parameters.properties.sources;
  assert.equal(sources.type, "array");
  assert.equal(sources.items.type, "string");
});

check("输出 schema 同样按 JSON Schema 编译", () => {
  const save = tools.get("memory_save");
  assert.equal(save.output.schema.type, "object");
  assert.equal(save.output.schema.additionalProperties, false);
  assert.deepEqual(save.output.schema.required, ["text"]);
  assert.equal(save.output.schema.properties.text.type, "string");
});

check("兜底版仍校验必填与枚举", async () => {
  const save = tools.get("memory_save");
  await assert.rejects(() => save.execute({ description: "d", body: "b", type: "reference" }, {}), /name is required/);
  await assert.rejects(
    () => save.execute({ name: "x", description: "d", body: "b", type: "nope" }, {}),
    /type must be one of/,
  );
});

check("兜底版能真的写进库里", async () => {
  const save = tools.get("memory_save");
  const res = await save.execute(
    { name: "fallback-smoke", description: "冒烟", type: "reference", body: "正文", project: "global" },
    { agent: { session: { header: { cwd: join(dir, "work") } } } },
  );
  assert.match(String(res.text), /已保存记忆 global\/fallback-smoke/);
});

if (failures.length) {
  process.stdout.write(`\n${failures.length} failed, ${passed} passed\n`);
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}
process.stdout.write(`\n${passed} passed, 0 failed\n`);
rmSync(dir, { recursive: true, force: true });
