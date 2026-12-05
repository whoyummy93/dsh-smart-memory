# 仓库约定（给 AI / 人类协作者）

## 这是什么

`dsh-smart-memory` 是一个 DSH bundle：Host 侧服务 + 6 个工具 + 29 个 Remote + 一个设置页。
记忆本体是 Markdown，插件只负责读写、检索、遗忘、整理与脱敏。

## 目录职责

| 文件 | 职责 | 注意 |
| --- | --- | --- |
| `memory-core.mjs` | 存储、检索、遗忘、晋升、专题、标签、设置 IO | **零依赖**，不要 import `@deepseek-ai/*` |
| `secrets.mjs` | 秘钥检测/脱敏/env 读写 | 只被 core 与 host 调用 |
| `index.js` | 服务、工具、Remote、定时维护 | 内部日志器叫 `writeLog`，别写 `log`（会和 Remote 的 `log` 撞名） |
| `client.js` | 设置页 | 只能用 `React.createElement`，不能 JSX；组件必须在 bundle 顶层声明一次 |
| `typert.host.js` | Remote 清单 | **生成文件，勿手改**；每个 service 必须有 `types` 数组（缺了真机 typert-loader 直接拒载） |
| `tools/gen-typert.mjs` | 清单生成器 | 改 Remote 后 `node tools/gen-typert.mjs` |
| `test/host.smoke.mjs` | Host 冒烟 | 用 `test/stubs/*` 替换 @deepseek-ai 运行时包，真启一次服务 |

## 改动流程

1. 改完代码先跑 `npm run check`（全部入口 `node --check`）。
2. 跑 `npm test`：35 个核心用例 + 17 个 Host 冒烟用例，全部使用临时目录，不会碰真实记忆库。
3. 动了 Remote 方法名/参数 → `node tools/gen-typert.mjs`，再确认 `client.js` 的 `METHODS` 表与清单一致；`npm test` 会校验清单契约（package/face/schemas/types/invocations）。
4. 跨平台改动要在 Windows 上至少验证一次路径/锁/rename 分支。

## 硬规则

- 记忆正文的**当前段**才参与检索与注入；修订记录永不参与。
- 归档是移动，不是删除；恢复要能覆盖同名冲突（现存条目先归档为 `replaced-by-restore`）。
- 秘钥只以 `{{secret:KEY}}` 出现在正文；`secrets.env` 永不提交（`.gitignore` 已排除）。
- Remote 方法名不得与浏览器侧命名空间服务重名：`ctx` / `empty` / `invokeRemote` / `methods` / `name` / `namespace` / `has` / `install` / `installDirect` / `installScoped` / `remove`。撞了在真浏览器里抛 `client api: method "smartMemory/x" conflicts with its namespace service`（headless 测不出来；`npm test` 已加保留字断言）。
- 所有写入走 `atomicWriteText` + `withStoreLock`，不要直接 `writeFileSync` 目标文件。
- 目录/文件名一律过 `sanitizeSegment`；不要手拼路径分隔符。
- 设置读取顺序：UI 设置 > 插件行 config > 默认值。
- UI 文案用中文；新增设置项必须同时改 `DEFAULT_SETTINGS`、`normalizeSettings`、设置页三处。
- 定时任务里的 AI 调用必须包在 try/catch 里，失败只写 `curation.log`。

## 用这个插件自己的记忆

在本仓库开发时，记忆写入 `project: dsh-smart-memory`；不要把一次性进度写进记忆。
测试与调试产生的临时文件放系统临时目录，不要落在仓库里。

