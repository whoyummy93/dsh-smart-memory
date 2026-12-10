/**
 * 回归测试：提示词索引的节选标注 + memory_get/memory_curate 的 project/name 容错。
 * 这三处修的是同一类事故——索引看着完整、名字带前缀就查不到，最终导致召回落空。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "dsm-verify-"));
process.env.DSH_HOME = join(dir, "home");
register("./hooks.mjs", import.meta.url);

const { Service } = await import("@deepseek-ai/cordis");
const { SmartMemoryService } = await import("../index.js");

const tools = new Map();
const sections = [];
const listeners = new Map();
const ctx = {
  get(name) {
    if (name === "systemPrompt") return { section: (s) => sections.push(s) };
    if (name === "tools") return { register: (d) => tools.set(d.name, d), get: (n) => tools.get(n) };
    if (name === "commands") return { register: () => () => {} };
    if (name === "agentDefaultModel") return { currentSelection: () => ({ provider: "p", model: "m" }) };
    return undefined;
  },
  on(name, h) {
    listeners.set(name, [...(listeners.get(name) || []), h]);
  },
  effect(fn) { fn(); },
};

const service = new SmartMemoryService(ctx, { storageRoot: join(dir, "store") });
service[Service.init]();
await new Promise((r) => setTimeout(r, 150));

const exec = { agent: { session: { header: { cwd: "D:\\work\\demo" } } } };
let pass = 0;
const ok = (n) => { pass += 1; console.log("  ok  " + n); };

// 1) 造 50 条 global 记忆（多于条数上限），验证索引节选提示
const TOTAL = 50;
for (let i = 1; i <= TOTAL; i += 1) {
  await service.create({
    name: "批量记忆 " + String(i).padStart(2, "0"),
    description: "压力测试条目 " + i,
    type: "reference",
    project: "global",
    body: "正文 " + i,
    tags: "bulk",
  });
}
const idx = sections[0].text({ agent: { session: { header: { cwd: "D:\\work\\demo" } } } });
assert.match(idx, /持久记忆索引/);
assert.match(idx, new RegExp(`显示 (\\d+) / 共 ${TOTAL}`), "标题要暴露节选比例\n" + idx.slice(0, 400));
assert.match(idx, /另有 \d+ 条未列出/, "必须告诉模型还有多少条没列出");
const shown = idx.match(/显示 (\d+) \/ 共/)[1];
assert.ok(Number(shown) < TOTAL, "超出上限时不能假装全列，实际 " + shown);
assert.ok(!idx.includes("因篇幅省略"), "旧 bug 的措辞不应再出现");
ok(`索引标题显示 显示 ${shown} / 共 ${TOTAL}，并说明还有未列出条目`);

// 2) memory_get 接受 find/list 输出的 project/name 前缀
const getTool = tools.get("memory_get");
const a = await getTool.execute({ name: "global/批量记忆 01" }, exec);
assert.match(a.text, /批量记忆 01/, "带 global/ 前缀应能命中，实际：" + a.text.slice(0, 120));
const b = await getTool.execute({ name: "global/批量记忆 02", project: "global" }, exec);
assert.match(b.text, /批量记忆 02/, "显式 project + 重复前缀应能命中");
const c = await getTool.execute({ name: "批量记忆 03" }, exec);
assert.match(c.text, /批量记忆 03/, "裸名继续可用");
const d = await getTool.execute({ name: "不存在的/记忆" }, exec);
assert.match(d.text, /没有找到记忆「不存在的\/记忆」/, "真正找不到时要保留原始输入");
ok("memory_get 兼容 global/xxx、裸名，未知名字报错仍回显原文");

// 3) memory_find 空命中时给出降噪建议
const findTool = tools.get("memory_find");
const miss = await findTool.execute({ query: "翻译暂不可用 已显示原文" }, exec);
assert.match(miss.text, /没有匹配/);
assert.match(miss.text, /memory_list|去掉报错原文/, "空命中要给出可执行退路，实际：" + miss.text);
ok("memory_find 空命中返回降噪与 memory_list 建议");

// 4) memory_curate archive 接受 project/name 复合 id
const curate = tools.get("memory_curate");
const arch = await curate.execute({ action: "archive", names: `global/批量记忆 ${TOTAL}` }, exec);
assert.match(arch.text, /已归档 1 条/, "复合 id 应能归档，实际：" + arch.text);
ok("memory_curate archive 接受 project/name 复合 id");

// 5) 索引在归档后不应再列出该条
const idx2 = sections[0].text({ agent: { session: { header: { cwd: "D:\\work\\demo" } } } });
assert.match(idx2, new RegExp(`共 ${TOTAL - 1} 条活跃记忆，1 条已归档`));
assert.doesNotMatch(idx2, new RegExp(`批量记忆 ${TOTAL}\\b`), "归档后不应再出现在索引里");

console.log("\n" + pass + " checks passed");
rmSync(dir, { recursive: true, force: true });
