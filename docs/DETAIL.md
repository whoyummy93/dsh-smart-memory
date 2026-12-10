# 设计细节

## 1. 组件与数据流

```
用户消息
  │
  ├─ agent/pre-step (waterfall) ──► recall ──► <memory-recall> 注入
  │                                              （只给名称/类型/标签/摘要/时效标记）
  ├─ systemPrompt.section ────────► 记忆索引（项目内 + global，默认最多 40 条/段 / 9000 字符，
  │                                 标题写明「显示 N / 共 M」，被截掉的条目另有计数提示）
  │
模型 ── memory_save / find / get / curate / secret ──► SmartMemoryService
                                                       │
                                              memory-core.mjs
                                                       │
                                            <storageRoot>/projects/<project>/memory/*.md
```

三个入口共享同一份存储：

- **Host 服务** `smartMemory`（`index.js`）：工具 + Remote + 定时维护
- **核心库** `memory-core.mjs`：无任何第三方依赖，可单独测试
- **设置页** `client.js`：只通过 Remote 访问，不直接读文件

## 2. Host 服务

```js
export class SmartMemoryService extends TypertRemoteService {
  static inject = [...]          // llm / systemPrompt / agentDefaultModel / tools ...
  [Service.init]() { ... }       // 加载设置、注册工具、注入提示词、启动维护定时器
}
```

要点：

- 设置读取顺序：**UI 设置文件 > 插件行 config > 默认值**，见 `loadSettings(home, rowConfig)`；
  UI 保存走 `saveSettings`，按 section 深合并，不会覆盖未提交的字段。
- 存储根目录每次使用时重新解析（`resolveStorageRoot`），改目录后无需重启。
- 所有 AI 调用共用 `_aiBusy` 互斥，失败只写 `curation.log`，绝不抛到会话里。
- `dailyLimit` 计数写在 `state.json`，跨重启累计，按本地日期重置。

### 定时维护

| 时机 | 动作 |
| --- | --- |
| 激活后 45 秒 | `runStartupMaintenance`：补标签/时效标记、重建索引、自动归档、按需合并 |
| 之后每 30 分钟 | 同上；归档实际按 `state.lastArchiveAt` 限制为每 6 小时一轮 |
| `dailyLimit` 用尽 | 只做本地动作（归档、索引），不调 LLM |

## 3. Remote（27 个）

`typert.host.js` 由 `tools/gen-typert.mjs` 生成，`SPEC` 表是唯一事实来源。
**改 Remote 方法名/参数后必须重新生成**，否则设置页 `$mount` 会缺描述符。

| 分组 | 方法 |
| --- | --- |
| 读 | `overview` `list` `get` `search` `recallTest` `report` `topics` `log` |
| 写 | `create` `update` `remove` `archive` `restore` `promote` |
| 合并 | `proposeMerge` `applyMerge` `consolidate` |
| 秘钥 | `secrets` `revealSecret` `setSecret` `removeSecret` `scanSecrets` `pruneSecrets` |
| 配置 | `getSettings` `setSettings` `resetSettings` `testAi` |

返回值约定：`ok(data)` → `{ ok: true, data }`；`fail(code, message)` → `{ ok: false, code, message }`。
客户端 `unwrap()` 同时兼容带 envelope 与裸对象两种形态。

结果 schema 在 Typert 清单里用 `z.any()`（宽松），请求 schema 是严格的：
这样加字段不需要同步改清单，但参数名打错会在调用前就被拒绝。

## 4. 记忆文件

```yaml
name: string          # 文件内权威名称（文件名是它的安全化结果）
description: string   # 一行索引描述，进提示词
type: user|feedback|reference|project|other
project: string       # 所属项目；global 表示跨项目
origin: agent|user    # 谁写的
createdAt / updatedAt: epoch ms
tags: "a, b"          # 逗号分隔
volatile: bool        # 会过期
persistent: bool      # 晋升的持久记忆
pinned: bool          # 用户置顶，永不降级/归档
topic: string         # 由专题合成产生
sources: [id, ...]    # 专题的来源记忆 id
mergedFrom: string    # 合并来源
revisionCount: int
```

正文：

```
<当前正文>

---

## 修订记录

### 2026-12-05 14:20 · 修正原因

<旧正文>
```

**不变式**

1. 检索、摘要、注入只用「当前正文」（`splitBody` 前段），修订记录永不参与打分。
2. 正文有任何变化 → 旧正文进修订记录（`composeBody`），修订记录超过 12000 字符按条目裁剪。
3. `noRevision: true` 用于「同一内容的重新排版」，只替换不回填。
4. 标志位变更（置顶/持久/标签）走 `updateMemoryFlags`，不改 `updatedAt`、不产生修订。
5. 归档只移动文件到 `archive/<project>/`，恢复时若同名已存在，现存条目先被归档为 `replaced-by-restore`。
6. `get` 把正文拆开返回：`body` 是当前正文（编辑器只改这一段），`history` 是修订记录，`fullBody` 是磁盘原文。
7. `update` 收到的是当前正文；插件自己负责把旧正文追加进修订记录，调用方不需要（也不能）带上历史。

## 5. 检索

```js
search(entries, query, { limit, minScore, minRelevance, project, state, settings })
```

1. 分词：英文按词 + 中文按 2-gram/词典切分（`tokenize`），去停用词、低质量 token 降权。
2. IDF：`log(1 + N/(1+df))`，再乘 token 质量；取最高的 3 个 token 作为「强 token」。
3. 相关度：字段权重 name > desc/tags > body，命中强 token 才算强相关；不足 `minRelevance` 直接丢。
4. 最终分：

```
score = relevance^1.5
      × (0.5 + 0.5 * 0.5^(idleDays / recencyHalfLife))
      × importance
      × (1 + ln(1 + recalls))
      × (0.9 + 0.1 * retrievability)
      × projectBonus       // 同项目 1.08，global 1.0，跨项目 0.94
      × archivedPenalty    // 归档 0.25（默认不查归档）
```

5. `recallTest` 返回每条的 `score / relevance / retrievability / snippet`，设置页直接展示，方便调参。

**自动召回** 发生在 `agent/pre-step`：

```js
if (decision.kind === "reject") return decision;          // 不要干扰拒绝路径
const hits = recall(query, { topK, minScore, minRelevance });
if (!hits.length) return decision;
return { ...decision, messages: [...decision.messages, recallMessage] };
```

注入消息是 `createUserMessage({ source: { kind: "memory-recall", form: "instructions" } })`，
内容只含摘要与「需要细节请 memory_get」的指示，长度受 `recall.maxChars` 限制。

## 6. 遗忘曲线

```
R(t) = 0.5 ^ (idleDays / halfLife)
halfLife = base(type) × (pinned ? 4 : persistent ? 2 : 1) × (volatile ? 0.6 : 1)
           ↑ 且不小于 state.usage[key].stability（召回会抬高稳定性）
```

- 每次召回（injection/find/get）记录 `recalls` 与 `lastRecalledAt`，并提升 `stability`
- 重要度：`TYPE_IMPORTANCE[type] × (pinned ? 1.3 : persistent ? 1.15 : 1) × (volatile ? 0.9 : 1)`
- 自动归档条件：`R < archiveBelow && idleDays >= minIdleDays && type ∈ forgetting.types && !pinned && !persistent`
- 每轮最多 `maxPerRun`，从最冷的开始；归档原因写入 frontmatter（`archivedAt/archivedReason`）

设置页「记忆」详情里的衰减曲线由 `decayCurve(entry, state, settings, {points, horizonDays})` 生成，
横轴天、纵轴 R，用来直观看出「这条还能撑多久」。

## 7. 晋升

```
score = recalls × (0.3 + 0.7 × exp(-idleDays / recencyHalfLifeDays))
```

- 候选：`!persistent && !pinned`，`recalls >= minRecalls(8)`，`idleDays <= demoteIdleDays(90)`
- 容量：`maxPersistent(40) - 已自动持久 - 置顶`
- 超额时按 score 从低到高降级自动持久条目（置顶不动），每轮最多降 `超额数`
- 晋升只翻 `persistent` 标志，正文不动；持久条目索引里带 ★，并豁免自动归档

## 8. 专题（主题化）

### 8.1 标签聚类（`memory_curate topic`）

`topicCandidates`：

1. 取所有未归档且 `topic` 为空的记忆（**不再只取 `persistent || pinned`**：那样 `#mac`
   这类 4 条全是普通条目的标签永远凑不出候选；★/📌 改为排序优先级，星标多的簇先出专题）
2. 按 tag 聚类，簇内 ≥ `minSources(3)` 条才算候选
3. **泛标签过滤**：全库出现次数 > `skipTagCount(40)` 的标签整档跳过，`skipTags` 里的标签强制跳过
   （本机 `pc`/`dsh`/`network` 动辄上百条，按标签聚类只会产出「专题-pc」这种空壳）
4. 已有同名专题且 `updatedAt` 在 `refreshDays(14)` 内 → 跳过（不反复重写）
5. 每轮最多合成 `maxPerRun(1)` 个；`memory_curate topic names=mac` 可点名标签，
   不受排队顺序与 `maxPerRun` 限制

合成结果是一条新记忆：`name = 专题-<tag>`、`type = reference`、`persistent = true`、
`sources = [来源 id]`、正文由 LLM 归纳。来源记忆保留，靠 `topic` 字段与专题关联。

### 8.2 按主题归集（`memory_curate subject` / `/memory-topic` / 设置页「专题 → 立即按主题归集」）

用户口径：同一件事被多次提到（例如「本机 PC 硬件配置」散落在多轮会话、多个项目里），
应该自动归集成一条专题，而不是靠名称或标签碰运气。

```
buildSubjectCards(entries, {maxCards})        # 每行：id ｜ 项目 ｜ 类型 ｜ 名称 — 描述 ｜ 标签
        ↓  一次 LLM 调用（只让它分组，不写正文）
{groups:[{subject, ids:[...]}]}               # 跨项目、名称不必相同
        ↓  selectSubjectGroups 校验
每组 ≥ minSources(3)、id 必须真实存在、同层内一条记忆只进一组（领域组与管线组可各进一次）、同主题专题在 refreshDays(30) 内不重写
        ↓  每组再一次 LLM 调用（buildTopicPrompt，kind=subject）
writeTopicMemory({topicKey: subjectSlug(subject), sources, ...})
```

- 卡片按 `updatedAt` 倒序取前 `maxCards(260)`；246 条活跃记忆 ≈ 47K 字符 ≈ 一次 12–15K token 的调用
- **两种粒度都要**：`level=domain`（同一台机器 / 同一套系统 / 同一爱好领域，如「本机 PC 硬件」「NAS 存储」
  「MaiBot 部署」）与 `level=pipeline`（同一套流程或项目，如「H3 视频生成管线」）。早期只允许管线级、
  且明确禁止「都涉及 NAS」这类分组，结果整库归集只产出 H3 / Qwen4 这种单条线专题，PC / NAS / MaiBot 全丢
- 一条记忆最多进两组（一个领域组 + 一个管线组）：领域组是导航层，和管线组共享来源是预期行为
- 分组提示里还带一份**标签分布**（`subjectTagHint`，`#pc 134、#nas 78…`），否则模型只看到 253 行卡片，
  感觉不到哪些是真正的领域大簇
- 名额先领域后管线各占一半（`maxGroups(6)` → 每层 3），再按组内条数补满；只有一种粒度时自然退化
- 主题名对比走 `subjectKey()`（去掉 `-_.` 与空格、小写），否则「H3-视频生成管线」和「H3视频生成管线」
  会被当成两个专题，每跑一轮多一份近似重复
- `sources` 必须保留 `项目/名称` 的斜杠与大小写（`normalizeIdList` / `parseIdList`）。早先复用
  `normalizeTags` 会把它压成 `globalh3-…`，专题里的来源链接全部失效
- 每个主题一次摘要调用，`maxGroups` 上限；`ai.dailyLimit(30)` 仍生效
- **推理模型的坑**：默认路由常是思考型模型，`maxTokens` 会被思维链吃光、正文还没开始就 `max-tokens` 截断
  （现象：`模型返回了空内容`）。分组与摘要调用都固定 `max(16000, ai.maxTokens)`（实测 6000/12000 两档
  都失败、16000 通过）；`DEFAULT_SETTINGS.ai.maxTokens` 也从 2600 提到 8000
- 原条目**全部保留**：专题是导航层，不是替换；`sources` 在记忆库查看器里可点开
- `auto` 默认关：整库归集较贵，手动点更可控；打开后会挂在 30 分钟的维护 tick 上

## 8.3 检索档位（`memory_find` / 自动召回）

用户口径：**先持久，再普通，最后才归档**。

```
search(entries, q, {preferPersistent, archivedFallback})
  档 0  ★持久 / 📌置顶（活跃）
  档 1  普通活跃记忆
  档 2  归档记忆 —— 仅当档 0+1 一条都不中，且 archivedIntent(query) 命中
        （“归档/以前/很久/早年/曾经/旧的/早前/过期了/想不起”）
```

`preferPersistent` 只改排序不改阈值：档内仍按 `relevance^1.5 × 记忆曲线 × 重要度` 排，
高档为空时低档自然补齐；`include_archived: true` 仍然可以直接把归档拉进候选池。

## 8.4 专题的两种“触发”

**生成触发**（什么时候产出/更新一条专题）四个入口，都走同一个 `runSubjectSynthesis`：

| 入口 | 说明 |
| --- | --- |
| `/memory-topic` | 斜杠命令，人在会话里直接敲，返回这次的专题清单 |
| 设置页「专题 → 立即按主题归集」 | `subjectTopics` Remote 背后的同一个函数，按钮触发 |
| `memory_curate action:"subject"` | 让 Agent 自己决定何时跑 |
| `topics.subject.auto` | 默认关闭；开了就跟着 30 分钟一次的后台任务跑 |

斜杠命令是在 `[Service.init]` 里通过可选服务注册的（`ctx.get("commands")`，缺了就不注册）：

```js
registerCommands() {
  const commands = this._ctx.get("commands");   // 可选依赖，command-injected ctx 才会 shadow
  commands.register({ name: "memory-topic", description, handler });
  // /memory-topics 列清单、/memory-report 体检：都不花 AI 调用
}
```

handler 的返回是 `{kind:"success"|"error", text}`，直接显示在会话里，不经过模型；注册了就要在
`ctx.effect` 里反注册，否则热加载会残留旧定义。

**命中触发**（已经存在的专题怎么被用起来）：专题就是普通 Markdown 记忆，只是多了 `topic` 与 `sources`
两个 frontmatter 字段，并且写入时带 `persistent: true`。于是：

1. 常驻索引（`index` 段）里带 ★，模型每轮都能看到专题名和一句话摘要；
2. 自动召回（`agent/pre-step`）与 `memory_find` 走同一套检索，专题落在**档 0（★持久）**，所以
   「先持久、再普通、最后归档」的顺序天然把专题排在最前；
3. 专题正文是汇总，要细节就顺着 `sources` 的 `项目/名称` 去 `memory_get` 取原文；
4. 原条目不会被删或隐藏，专题只是导航层——所以专题命中和普通记忆命中会同时出现，这是预期行为。

## 9. 合并

- `mergeCandidates`：同项目（或都 global）、相似度 ≥ `ai.mergeThreshold(0.62)`、
  排除 `forgetting.protectTypes`（默认 user/feedback）与置顶条目
- `proposeMerge`：让 LLM 产出 `name/description/type/body` + 理由，返回给设置页预览
- `applyMerge`：写入合并结果，原两条 `archive` 并标注 `merged-into:<新名称>`
- `consolidate`：批量跑，每轮最多 `maxMergesPerRun(2)`，并受 `dailyLimit` 约束

相似度：`max(jaccard(desc), containment(desc))` 与 body jaccard 加权；
条目正文很短（<12 token）时只看描述，避免「一句话记忆」被误判。

## 10. 秘钥

写入链路（`writeMemory`）：

```
body ─ detectSecrets ─► upsertSecret(相同值复用 KEY) ─► redactText
     ─► 正文只留 {{secret:KEY}} ─► writeSecrets(secrets.env)
```

- KEY 格式：`SM_<KIND>_<来源slug≤18>_<sha8(值)>`，全大写；同值必然同 KEY（换来源也不新建）
- 手写的 KEY 允许小写 / 点 / 横线（`[A-Za-z0-9_.\-]{1,120}`）：`readSecrets` 与 `SECRET_REF_RE` 同口径，
  否则「set 报成功、下次写入就整行消失」
- 占位符识别用宽松的 `SECRET_REF_LOOSE_RE`（覆盖整段 `{{secret:…}}`），防止 `secret:` 后面的键名被当成口令再脱一层
- 值里含中文/全角标点不算凭据（`CJK_RE`）：`密码：**无需**（公钥认证）` 这类散文不再被吃掉
- 身份证号（`idcard`）：`\d{17}[\dXx]` 且必须过 GB 11643 校验位 + 出生日期合理才认，避免把普通 18 位数字当证件
- **提示词安全**（`promptSafeText`）：`{{x}}` → `[x]`、孤立花括号直接去掉。写入时清洗 `description`/`tags`，
  注入索引与 `<memory-recall>` 时整段再清洗一次。起因：某条记忆的 description 写了 `{{secret:KEY}}`，
  DSH 插值器只放行小写变量 → `malformed prompt variable reference` → 每一轮装配都失败（不是单条消息的问题）
- env 文件人类可读：注释写来源、首次登记日期、当前引用数；值含空格/引号时用 JSON 字符串转义
- 注释里的「引用 N 处 / 未被引用」是生成的后缀，读入时先 `stripUsageNote` 剥掉，否则每轮往返都会再叠一层
- `writeSecrets` 有护栏：内存里解析出 0 条、而文件里还有 `KEY=` 行时**拒绝写回**，避免解析失败把整份密钥抹掉
- `markUsage` 在每次写入/设置页刷新时重算引用，未被引用的条目保留但标注「未被引用」
- `memory_get` 默认 `revealInGet: false`，正文里保留占位符；只有显式 `revealSecret` / `memory_secret get` 才展开
- 存量记忆用 `memory_secret scan`（设置页「扫描存量」）批量脱敏；已含占位符的文本不会被重复处理
- 默认位置跟记忆目录走：`<storageRoot>/secrets.env`（`resolveSecretsFile` 空值即此路径），
  另有 `secrets.file` 可指定绝对路径；启动时 `migrateSecretsFile` 把旧位置
  `<DSH_HOME>/state/dsh-smart-memory/secrets.env` 搬过来（原文件改名保留）
- 搬运/首次创建时会往记忆目录补 `.gitignore`（`secrets.env`、`secrets.env.*`），
  防止 Obsidian 同步或 git 把凭据带出去
- `recoverSecretsFromBackups`：目标文件解析出 0 条时，扫同目录 `secrets.env.*` 快照 +
  旧 state 目录，取内容最全/最新的一份写回；命中则记一条
  `secrets env was empty, restored N keys from <源>`。空不会被当成"用户清空"直接落盘
- `relocateSecrets(prev, next)`：`storageRoot` 或 `secrets.file` 变化后统一处理搬家——
  目标不存在则复制 + 把旧文件改名 `*.migrated-<ts>`；目标已存在则只合并"对方没有的键"，
  不覆盖已有值。`setSettings` 与 `resetSettings` 都走这一条

## 11. 健壮性

| 场景 | 处理 |
| --- | --- |
| 写入中断 | `atomicWriteText`：同目录临时文件 → `renameWithRetry`（Windows 文件占用重试） |
| 并发写 | 每项目一把 `O_EXCL` 锁，`staleMs=20s` 抢回陈旧锁，`timeoutMs=4s` 后放行避免死锁 |
| 设置文件损坏 | 改名 `.corrupt-<ts>`，回退默认值，日志留痕 |
| 目录不存在 | `ensureStore` / `mkdirSync(recursive)` 全链路兜底 |
| 文件名 | `sanitizeSegment`：NFC、非法字符、控制字符、末尾点/空格、Windows 保留名、长度上限 |
| 越界访问 | `isInside` 校验，避免路径逃逸出 storageRoot |
| 重复 id | 大小写不敏感文件系统上按小写去重，`loadEntries` 只保留最新一条 |
| 索引损坏 | 索引是纯派生文件，任何写入后 `rebuildIndexes` 重建；失败只记日志 |
| AI 失败 | 捕获后写 `curation.log`，本轮跳过，不影响本地记忆操作 |
| 空库 | `list/search/report/index` 全部返回空结构，不抛错 |

**平台差异**

- Windows：保留名 + 尾点、大小写不敏感、rename 需重试、路径长度（80 字符段名兜底）
- macOS：大小写不敏感（默认 APFS），NFC/NFD 归一化在读入时统一
- Linux：大小写敏感，锁文件与权限按 `0o666` 默认

## 12. 真机验证

单元测试用 stub 替换 `@deepseek-ai/*`，只能证明逻辑正确；下面这套流程用**真实运行时**再验一次，能抓到 stub 抓不到的契约错误。

1. 造一个测试 profile（不要动 desktop，Electron 独占它）：
   ```bash
   mkdir -p ~/.dsh/profiles/smtest/node_modules
   cp -r <repo> ~/.dsh/profiles/smtest/node_modules/dsh-smart-memory
   # package.json: dsh.profile.bundles = [@deepseek-ai/dsh-base, @deepseek-ai/dsh-headless, dsh-smart-memory]
   dsh --profile smtest --dump-config      # 确认 row 组合成功
   ```
2. 跑一次 headless，问它有哪些工具、看到了什么召回块：
   ```bash
   dsh --profile smtest headless "原样输出 <memory-recall> 前 5 行，再列出 memory_ 开头的工具名"
   ```
3. 走一遍写读链路：让它 `memory_save`（project=smtest）再 `memory_get`，然后到
   `<store>/projects/smtest/memory/` 看文件是否落盘、frontmatter 是否正确。测完删掉该目录。
4. 出问题时先看 `~/.dsh/state/dsh-smart-memory/curation.log`：加载失败、工具注册失败、召回失败都记在这里。

踩过的坑：清单里 service 少写 `types` 数组时，typert-loader 会抛
`service "smartMemory".types must be an array`，表现为**工具全都不出现**但进程不崩；插件被 junction 到 profile 树之外（例如开发仓库目录）时还会因为
`@deepseek-ai/dsh-tools` 解析不到而静默跳过注册（真实安装在 profile 的 node_modules 下，向上能解析到 `~/.dsh/profiles/node_modules`，不受影响）。

## 13. 热加载（不重启进程）

desktop / web 这类 **live profile** 里，插件管理器对 bundle 的启停是即时生效的：
`plugin_manager set_bundle` 会让 loader 重新计算一遍组合，新插入的行在当前进程里直接加载
（实测：把旧记忆插件 bundle 置为 disabled 的同一刻，本插件的 row 被加载，`curation.log` 立刻出现
`tools registered`，6 个 `memory_*` 工具出现在工具表里）。

两个前提：

1. `package.json` 的 `engines.dsh` 必须覆盖运行时版本。写成 `^0.1.0-rc.7` 而运行时是 0.2.x 时，
   bundle 清单会标 `incompatible-version`、`rows: []`，插件管理器拒绝安装/启用（CLI 的 headless 却不校验，
   于是出现“命令行能跑、GUI 装不上”的错觉）。
2. **客户端半（设置页）需要刷新页面**：宿主侧服务与工具随 loader 立即生效，但浏览器里的
   client bundle 是页面加载时取的，`settings.section` 的列入要靠 F5。

## 14. 客户端 Remote 方法名的保留字

浏览器里的 `RemoteNamespaceService` 自己带了一批字段与方法，客户端 `$mount` 时会逐个方法校验：

```text
dsh-smart-memory: Error: client api: method "smartMemory/remove" conflicts with its namespace service
```

保留字分两拨：

- 字段集合：`ctx` `empty` `invokeRemote` `methods` `name` `namespace`
- 原型方法：`has` `install` `installDirect` `installScoped` `remove`

所以本插件的「永久删除」Remote 叫 **`deleteMemory`**（原名 `remove` 在 headless 里毫无问题，
只有真浏览器跑客户端半时才会被拒）。`npm test` 的清单契约用例里有保留字断言，重名当场失败。

## 15. 排错

| 现象 | 检查 |
| --- | --- |
| 设置页空白 | `cordis_inspect_query` 看 service 是否激活；客户端 `$mount` 是否缺失描述符（重新 `gen:typert`） |
| 召回不生效 | 设置里 `recall.enabled`、`minRelevance` 是否过高；用「检索测试」看分数 |
| 索引为空 | `index.enabled`、`storageRoot` 是否正确；点「重建索引」 |
| 工具名冲突 | 同机只启用一个记忆插件 |
| 秘钥没脱敏 | `secrets.enabled` / `redactOnWrite`；`memory_secret scan` 处理存量 |
| 提示「文件被占用」 | Windows 上被杀软/Obsidian 占用，重试即可；锁 20 秒后自动失效 |
