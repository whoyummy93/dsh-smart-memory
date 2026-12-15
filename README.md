# dsh-smart-memory

[![npm version](https://img.shields.io/npm/v/dsh-smart-memory.svg)](https://www.npmjs.com/package/dsh-smart-memory)
[![license](https://img.shields.io/npm/l/dsh-smart-memory.svg)](LICENSE)

给 [DeepSeek Harness](https://github.com/deepseek-ai) 用的长期记忆插件：记忆就是一堆普通的 Markdown 文件，模型自己写、自己改、自己整理，插件负责检索、遗忘和脱敏。

```powershell
plugin_manager action=install_bundle target=dsh-smart-memory
```

## 它解决什么问题

DSH 自带会话，但没有跨会话的长期记忆。会话一多，同样的坑要重新踩一遍。
`dsh-smart-memory` 把「值得记住的事」落成 Markdown，并在需要的时候自动找回来：

| 需求 | 实现 |
| --- | --- |
| 跨会话记忆 | 每条记忆 = 一个 `.md`，YAML frontmatter + 正文，落在可配置目录 |
| 自动召回 | 每轮对话前按你的话检索，命中则以 `<memory-recall>` 摘要注入，不打断流程 |
| 自动整理 | 定时/手动用 LLM 合并重复条目；同主题记忆自动合成「专题」（★/📌 优先，普通条目补位） |
| 遗忘曲线 | 艾宾浩斯式衰减，冷记忆进 `archive/`，随时可恢复，永不删除 |
| 记忆修正 | 新结论替换正文，旧正文进「修订记录」，检索只认正文 |
| 标签 | 写入时自动分析并补 tag，frontmatter 与索引都会带上 |
| 时效性 | 会过期的数字/状态（占用率、速度、端口、版本）自动打〔时效·需实测〕标记 |
| 常用升级 | 被反复召回的记忆自动升为「持久」，带容量上限和 LRU 降级 |
| 秘钥脱敏 | 正文只留 `{{secret:KEY}}`，真值进人类可读的 `secrets.md`，KEY 是唯一主键 |
| 完整 UI | 设置页 7 个标签：记忆库 / 检索测试 / 整理 / 专题 / 秘钥 / 设置 / 总览 |
| 多平台 | Windows / macOS / Linux 都能跑，路径、编码、文件锁、保留字全部处理过 |

## 安装

本插件是 **bundle**（带 `cordis.patch.yml`），两条路任选一条。

### 方式一：从 npm 安装

```powershell
# 在 DSH 里（或在任意 dsh 会话中让 agent 执行）
plugin_manager action=install_bundle target=dsh-smart-memory
```

### 方式二：本地目录安装（改代码时用）

```powershell
plugin_manager action=install_bundle target=<仓库绝对路径>
```

安装完在 `profiles/<profile>/cordis.yml` 里能看到 `smart-memory` 这一行。

**live profile（desktop / web）不用重启**：插件管理器对 bundle 的启停会即时重组 loader，新行在当前进程里直接加载；只有设置页（客户端半）需要刷新页面才出现。前提是 `engines.dsh` 覆盖当前运行时版本，否则清单里会标 `incompatible-version`、`rows: []`，装不上。

### 方式三：手工摆放

```powershell
$dst = "$env:DSH_HOME\profiles\desktop\node_modules\dsh-smart-memory"
Copy-Item -Recurse -Force <仓库绝对路径> $dst
```

然后在 profile 的 `cordis.yml` 增加：

```yaml
- id: smart-memory
  name: dsh-smart-memory
```

### 依赖解析（link / 松散目录安装必看）

Host 半要用两个 **DSH 自带的包**：`@deepseek-ai/dsh-tools`（工具定义与参数校验）和 `@deepseek-ai/dsh-llm`（召回注入的消息构造）。它们只存在于 DSH 自己的 node_modules 图里，所以：

- 装进 `profiles/<profile>/node_modules/`（方式一/二/三）→ 向上能找到 `<DSH_HOME>/profiles/node_modules/@deepseek-ai/*`，正常解析；
- 用 `link:` 松散目录（例如 `~/.dsh/plugins/dsh-smart-memory`）→ 上级没有任何 node_modules 认识这两个包，裸 import 解析失败。

0.2.9 起做了两层兜底：先按 dsh 入口（`process.argv[1]` 的真实路径）重建 require 去解析宿主包（全局 npm 装的 dsh 也能命中）；仍然拿不到时改用内置 `fallbackDefineTool`，六个工具照常注册（日志会写 `tools registered (builtin defineTool fallback)`，参数校验略简化）。`dsh-llm` 拿不到时只有「自动召回注入」降级为跳过，其余功能不受影响。日志在 `<DSH_HOME>/state/dsh-smart-memory/curation.log`。

### 首次配置

1. 打开 DSH → 设置 → **记忆库**（order 35）。
2. 「设置 → 存储」里确认存储根目录：
   - 默认 `~/.dsh/memories`
   - 想和 Obsidian 共用就选到笔记库里的某个目录（例如 `<你的库>/6素材/AI记忆`，再让 `~/.dsh/memories` 指过去）
3. 点「保存」，再点「重建索引」。

运行时状态（设置、用量、日志）**不放在**记忆目录里，而是 `<DSH_HOME>/state/dsh-smart-memory/`，避免被 Obsidian 同步到手机；唯一例外是秘钥表 `secrets.md`，它默认跟着记忆目录走（`<storageRoot>/secrets.md`），插件会顺带在该目录写一条 `.gitignore` 规则，保证凭据不会被提交或同步。

## 多端：一台机器一个工作区名，但记忆要落在同一个域

同一件事在多台机器上做时，工作区绝对路径不同（`/home/me/项目`、`D:\Project`、`/Users/me/projects`），
按 basename 推导会得到三个项目键，记忆被切碎。解决办法是给记忆库放一张**别名表**：

`<storageRoot>/记忆约定.md`（md 优先；老的 `project-aliases.json` 仍兼容读取）

```markdown
| 路径 | 域 |
| --- | --- |
| D:\Project | home-pc |
| /home/lenovo/项目 | dsh |
| /Users/me/projects | writing |
```

也支持列表写法：`- /home/lenovo/项目 => dsh`。

- 键可以写**完整路径前缀**（子目录会继承父目录的域）或**裸目录名**；匹配大小写不敏感（Windows / macOS 折叠大小写）。
- 会话省略 `project` 参数时，插件先查这张表，再退回 basename 推导。
- 文件不存在或格式坏了不报错，只是回到旧行为；缓存 5 秒，改完不用重启。
- `memory_save` 新增 `device` 参数（`win` / `linux` / `mac` / `nas` / `android`）：
  只在一台机器成立的结论传上它，插件会给名称补端前缀（`NAS-` / `WIN-` / `MAC-` /
  `LINUX-` / `ANDROID-`）并追加 `dev-<device>` 标签。命名统一成 `<端>-<主题>`，
  例如 `NAS-maibot`、`WIN-teac-asio`；跨端通用的用 `ALL-`（如 `ALL-四端路径对照`），
  专题保持 `专题-` 前缀。

标签写入也改了：`tags: a, b` 保持裸标量，不再整体加引号——否则 Obsidian 会把 `"a, b"` 当成
一个标签，标签视图和检索都会坏掉。

## 工具

插件注册 6 个模型工具：

| 工具 | 作用 |
| --- | --- |
| `memory_save` | 新建或修正一条记忆（同名即更新；正文变化会把旧正文记入修订记录） |
| `memory_get` | 按名称取全文（默认不返回秘钥明文） |
| `memory_list` | 按项目/类型/归档状态列目录 |
| `memory_find` | 关键词检索（正文、多关键词、跨项目），返回打分与摘要；结果按档位排序：★持久/📌置顶 → 普通活跃 → 归档（仅活跃全不中且问句带“以前/很久”时才兜底） |
| `memory_curate` | 整理：重复/冷/超长报告，归档、恢复、合并、晋升、`topic` 标签专题、`subject` 语义按主题归集、`topic_custom` 手动指定题名+来源建专题 |
| `memory_secret` | 秘钥的 list / get / set / scan / prune（get 才返回明文） |

写入时的关键参数：

```jsonc
{
  "name": "NAS-AI搜索部署",          // 唯一名（同项目内）
  "description": "一句话索引描述",
  "type": "project",                  // user / feedback / reference / project / other
  "project": "notes",                 // 省略则用当前工作目录推导
  "body": "结论先行，再写证据……",
  "tags": ["nas", "searxng"],         // 省略则自动分析
  "volatile": true,                   // 省略则按数字/状态自动判断
  "reason": "实测后修正"               // 修正时写进修订记录
}
```

## 斜杠命令

不想等模型决定、也不想翻设置页时，直接用斜杠命令（Host 侧注册，输入框里就能补全）：

| 命令 | 作用 | 花 AI 调用 |
| --- | --- | --- |
| `/memory-topic` | 立刻跑一轮语义归集（领域级 + 管线级），返回这次的专题与来源条数 | 是（1 次分组 + 每组 1 次摘要） |
| `/memory-topics` | 列出当前所有专题及来源条数，按更新时间排序 | 否 |
| `/memory-report` | 记忆库体检：重复候选 / 遗忘候选 / 超长条目 / 超量项目 | 否 |

`/memory-topic` 就是「专题」页那个手动按钮的命令行版本：同样受 `topics.subject.*` 设置与 `ai.dailyLimit` 约束，
跑的时候 `ai.busy` 会挡住并发的整理调用。

## 手动建专题（`topic_custom`）

三条自动路径都有门槛，想「我点名要哪个专题」时用这条：

- `topic`（标签聚类）要求同一标签下 **≥3 条持久/置顶**记忆，否则整条被跳过；
- `subject`（语义归集）要求模型自己聚出 **≥3 条**的组，卡片不够就成不了组；
- `topic_custom` **没有门槛**：给题名 + 来源名，立刻汇总。

```jsonc
{ "action": "topic_custom",
  "title": "Mac 硬件与环境",            // ≤40 字，落在 专题-<title>
  "sources": ["Project/Mac-硬件与环境-实测-2026-12", "Project/Mac-SSH直连通道-paramiko"],
  "hint": "重点保留 SSH 口令来源与磁盘余量",  // 可选
  "deep": 8 }                          // 前 N 条喂正文原文，其余只给摘要，省 token
```

- `sources` 留空 = 全库最近更新的 `deep` 条；来源 id 用 `项目/名称`，与 `memory_find` 返回的一致。
- 写出的专题与自动路径同构：`topic`/`sources`/`persistent: true`，原条目全部保留。
- 同一个 `title` 再跑一次会**更新**已有专题，不会产生第二条。
- 设置页「专题」标签下也有表单等价入口（`topicCustom` Remote）。

> 为什么需要它：自动专题的候选判定写在 `topicCandidates()` 里，`if (!strong) continue` —— 只要条目不是持久/置顶就不会被聚类看见。
> 临时置顶凑数再取消，就是这个门槛逼出来的绕路。

## 设置页

七个标签，全部走 Typert Remote，改动即时落盘：

- **记忆库**：项目分组、类型筛选、档位筛选（★持久/📌置顶 · 专题 · 普通）、搜索、置顶/持久/归档标记、编辑正文、查看遗忘曲线；专题记忆可直接点开它的来源条目
- **检索测试**：输入一句话看会召回什么（分数、相关度、可提取度、摘要）
- **整理**：重复对、合并建议、LLM 合并、一键归档冷条目
- **专题**：
  - **按主题归集（语义）**：把全部活跃记忆的名称+描述交给模型，让它找出「在讲同一件事」的条目（跨项目，名称不必相同），一次性汇总成「专题-<主题>」。原条目**全部保留**，专题只是导航层；默认手动触发，可设置每轮组数/卡片上限/刷新天数。分两种粒度：**领域级**（同一台机器/同一套系统/同一爱好领域，如「本机 PC 硬件」「NAS 存储」「MaiBot 部署」）与**管线级**（同一条流程/项目，如「H3 视频生成管线」），一条记忆可同时进一个领域组和一个管线组；名额两层各占一半
  - **标签汇总**：按标签聚合记忆簇（★/📌 排前面，普通条目补位；否则 `#mac` 这类全是普通条目的标签永远出不了专题），一键合成「专题-<tag>」；出现次数超过阈值的泛标签（本机 `pc`/`dsh`/`network` 动辄上百条）整档跳过，避免生成空壳专题；`memory_curate topic names=mac` 可点名只整理某个标签
- **秘钥**：列出 `secrets.md` 的 KEY、脱敏值、引用数；可新增/改值/删除/扫描存量
- **设置**：存储目录、召回、索引、遗忘、晋升、标签、时效、专题、秘钥、AI 十组参数
- **总览**：计数、存储位置、AI 路由与今日调用、日志尾巴

## 存储布局

```
<storageRoot>/
├── projects/
│   └── <project>/                 # global 为跨项目记忆
│       ├── memory/<名称>.md       # 一条记忆一个文件
│       ├── MEMORY.md              # 该项目的索引（自动生成）
│       └── memory_summary.md      # 摘要（自动生成）
├── archive/<project>/             # 归档，永远可恢复
├── 记忆约定.md                    # 项目别名表 + 写作约定（插件读别名表）
├── secrets.md                    # 人类可读的秘钥表（KEY=VALUE，默认跟着记忆目录）
├── .gitignore                     # 自动写入 secrets.md 规则，凭据不入库
└── memory_summary.md              # 只含 global 的摘要

<DSH_HOME>/state/dsh-smart-memory/
├── settings.json                  # UI 设置（优先于插件行配置）
├── state.json                     # 用量、晋升、AI 调用计数
└── curation.log                   # 维护日志
```

## 只依赖 Markdown

把这个目录整个拷走，记忆就能在另一台机器上用——**内容、配置、凭据全是 md，没有数据库**：

| 依赖 | 形态 | 丢了会怎样 |
| --- | --- | --- |
| 记忆正文 | `projects/<域>/memory/*.md` | 真源，丢了就没了 |
| 凭据 | `secrets.md`（代码块里 `KEY=VALUE`） | 正文里的 `{{secret:KEY}}` 变成裸指针 |
| 项目别名 | `记忆约定.md` 的表格 | 回退到按工作区目录名推导 |
| 索引 | `MEMORY.md`、`memory_summary.md` | 下次写入自动重建 |
| 每机状态 | `<DSH_HOME>/state/…/settings.json`、`state.json` | 只丢用量计数与晋升历史，不影响条目 |

检索也不靠索引库：每次从目录扫 md、在内存里分词打分，没有 SQLite、没有向量库、没有二进制文件。

秘钥表默认落在记忆目录里（`<storageRoot>/secrets.md`），换存储目录时它跟着走；
想分开放就在「设置 → 存储 → 秘钥文件路径」（或「秘钥」面板同名输入框）填绝对路径，
点「选择目录」会自动补上 `/secrets.md`，点「跟随记忆目录」清空即回到默认。老版本留在
`<DSH_HOME>/state/dsh-smart-memory/secrets.md` 的文件会在启动时自动搬进记忆目录
（原文件改名为 `*.migrated-<时间戳>` 保留，不删除）。
解析出的表如果是**空**的（插件被降级、目录切回、迁移把文件改走），启动时会先在同目录的
`secrets.md.*` 快照和旧 state 目录里找内容最全/最新的一份恢复回来，再接受"空"这个结论，
避免一次空写入把整份凭据变成空文件。改路径时旧文件被复制过去并改名 `*.migrated-<ts>` 保留；
新路径已经有内容时只补进"对方没有的键"，不覆盖已有值。

记忆文件示例：

```markdown
---
name: Qwen4-35B-A3B-本地部署参数
description: 512K + KV q4_0 + ncmoe 27，稳定 33-36 tok/s
type: project
project: notes
origin: agent
createdAt: 1764890000000
updatedAt: 1764890000000
tags: llama.cpp, 显存, qwen
volatile: false
persistent: true
pinned: false
---

结论：……

---

## 修订记录

### 2026-12-05 14:20 · 从 26 改为 27

旧正文……
```

## 遗忘与晋升

排序分数（检索时）：

```
score = 相关度^1.5 × 时间衰减 × 重要度 × 使用强度 × (0.9 + 0.1×可提取度) × 项目加成 × 归档惩罚
可提取度 R = 0.5 ^ (闲置天数 / 有效半衰期)
```

- 有效半衰期按类型取基础值（user 365 天、feedback 365、project 210、reference 150、other 90）
- 置顶 ×4，持久 ×2，被召回会提升稳定性（`recallBoost`）
- 时效性记忆半衰期 ×0.6，重要度 ×0.9，因为旧数值本来就会过期
- `R < 0.12` 且闲置超过 180 天的 reference/other → 自动归档（每 6 小时最多 5 条；user/feedback 受保护）
- 召回次数 ≥ 8 且 90 天内用过 → 晋升持久；上限 40 条，超出时最弱的自动降级；置顶永不降级

归档不是删除：文件移到 `archive/`，`memory_curate action=restore` 或设置页一键恢复。

## 秘钥

写入时自动扫描（GitHub token、`sk-`、AWS、Google、HF、npm、Slack、私钥、URL 里的密码、
居民身份证号等），
把真值抽到 `secrets.md`，正文只留引用：

```markdown
GitHub token 是 `{{secret:SM_TOKEN_GITHUB_1A2B3C4D}}`。
```

⚠️ 占位符只能出现在**正文**。名称/描述/标签会被拼进 `systemPrompt`，那里出现 `{{...}}`
（例如 `description: 已脱敏为 {{secret:KEY}}`）会让 DSH 的插值器抛
`malformed prompt variable reference`，**整轮装配失败**。插件从 0.2.6 起在写入元数据时
把花括号改写成方括号（`[secret:KEY]`），注入提示词前再兜一层，历史文件不改也不会踩。

`secrets.md` 长这样（可手工编辑，KEY 是唯一主键）：

```
# dsh-smart-memory secrets
# 自动生成，可手工编辑；每行 KEY=VALUE，KEY 即唯一主键。
# 记忆正文里只保留引用：{{secret:KEY}}；改值只改这里。
# 更新时间：2026-12-06T01:22:33.000Z

# GitHub 部署用 · 引用 2 处
SM_TOKEN_GITHUB_1A2B3C4D=ghp_xxx

# 家里路由后台 · 未被引用
SM_PASSWORD_ROUTER_9F8E7D6C="a b#c"
```

同一真值复用到不同记忆时复用同一个 KEY，不会产生副本。
脱敏和落盘是一步完成的：命中凭据时先 `upsertSecret` 写进 `secrets.md`，再把正文里的真值换成引用，
所以记忆文件里永远不会留明文。
KEY 可以手工改成小写、带点或横线；注释里的「引用 N 处」是生成的后缀，读入时会先剥掉，不会越叠越长。
内存里一条都没解析出来、文件里却还有 `KEY=` 行时，`writeSecrets` 会**拒绝写回**，避免把整份密钥抹掉。
存量记忆**不会**在启动时被批量重写（避免一次改动几百个文件），要清理旧数据请在设置页点「扫描存量」。
`memory_get` 默认 **不** 返回明文；只有 `memory_secret get` 或设置页「显示」才展开。

## 跨平台

| 处理 | 说明 |
| --- | --- |
| 路径分隔符 | 一律 `node:path`，不手拼 `/` |
| 目录名 | 非法字符替换、NFC 规范化、80 字符截断、Windows 保留名（CON/PRN/AUX/NUL/COM1…）加后缀 |
| 大小写 | Windows/macOS 视为大小写不敏感去重，Linux 保持原样 |
| 写入 | 先写临时文件再 rename（`atomicWriteText`），rename 失败按平台重试 |
| 并发 | 每个项目目录一把 `.lock`（`O_EXCL`），20 秒视为陈旧锁 |
| 编码 | UTF-8，读文件剥 BOM，统一 `\n` |
| 损坏 | 设置文件解析失败时改名 `.corrupt-<时间戳>` 后回退默认值，不阻塞启动 |
| 中文 | 标签、分词、检索都按 Unicode 处理，不依赖空格分词 |

## 与旧插件共存

同机装着 `@duke-dsh-plugins/dsh-memory-manager` 时，两者工具名与提示词段都不同（`memory_*` 对 `smartMemory` 命名空间），
但都会往提示词里塞索引。建议只启用一个，否则模型会看到两份索引。

迁移：把旧插件的记忆目录直接设为新插件的 `storageRoot` 即可（frontmatter 字段兼容）；
新插件额外写 `tags / volatile / persistent / revisions` 等字段，旧插件读时会忽略。

## 开发

```bash
npm test          # 核心 25 例 + Host 冒烟 15 例（含 typert 清单契约），全部在系统临时目录，不碰真实记忆库
npm run check     # 全部入口语法检查
node tools/gen-typert.mjs   # 改动 Remote 方法列表后重新生成 typert.host.js
node test/host.smoke.mjs    # 只跑 Host 冒烟（用本地 stub 启动服务，不启动 DSH）
```

目录：

```
index.js          Host 侧：service、6 个工具、27 个 Remote、定时维护
memory-core.mjs   无依赖核心：存储/检索/遗忘/晋升/专题/标签/设置
secrets.mjs       秘钥检测、脱敏、env 读写
client.js         设置页（7 个标签，手写 React.createElement）
typert.host.js    自动生成的 Remote 清单（勿手改）
tools/gen-typert.mjs
test/core.test.mjs
docs/DETAIL.md    设计细节与排错
```

## 许可

MIT，见 [LICENSE](LICENSE)。
