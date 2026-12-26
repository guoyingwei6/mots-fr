# 架构与设计说明

> **运行主力**：VPS（Python 3.12 标准库 `ThreadingHTTPServer` + 有界 `SQLitePool` + SQLite WAL + Nginx + systemd）。
> **备用模板说明**：仓库内 `workers/`（`workers/worker.ts`、`workers/fsrs.ts`）、`wrangler.jsonc.example` 与 `scripts/export_d1_sql.py` 仅作为备用迁移模板保留，**未同步本次更新**（不含简化 FSRS 参数与 `04:00` 换日、`StudyDaily` 与 `0002_study_daily.sql`、窗口函数去重统计、`todayDone` 及专注时长防挂机上报）。

## 1. 模块分层

| 路径 | 职责 |
| --- | --- |
| `migrations/0001_init.sql` | 词书、词条、收藏词书、记忆状态、幂等复习日志与会话表及基础索引 |
| `migrations/0002_study_daily.sql` | 新增 `StudyDaily` 每日活跃专注时长表与 `ReviewLog_slug_time_idx` 索引（VPS 启动时自动建表/建索引） |
| `server/fold_french.py` | 法语检索折叠规范（小写 → 撇号统一 → `œ/æ` 展开 → NFD 去变音符 → 空白压缩） |
| `server/fsrs.py` | 简化 FSRS 三档调度、东八区 `04:00` 学习日对齐、`enqueue_memory` 入队、自动毕业与中文间隔标签 |
| `server/vps_server.py` | 标准库多线程 HTTP 服务、连接池、会话与词条缓存、单 RTT `/api/bootstrap`、统计去重与专注时长聚合、`DEV_MODE=1` 静态与 Range 媒体直出 |
| `client/` | React 19 + Vite 6 + TypeScript + Tailwind CSS v4 前端 |
| `deploy/` | VPS `systemd` 服务单元、自动部署脚本与定时器（`mots-autodeploy.sh`、`mots-fr-autodeploy.{service,timer}`）、Nginx 反向代理与 `mots-progress-v2` 备份脚本 |
| `.github/workflows/build-release.yml` | GitHub Actions 预检、前端构建并发布滚动 `latest-build` Release |
| `scripts/` | 跨平台词库构建脚本（`build_mots_dataset.py`）及历史 D1 导出脚本（`export_d1_sql.py` 未同步本次更新） |
| `workers/`、`wrangler.jsonc.example` | Cloudflare Workers + D1 + R2 备用迁移模板（未同步本次更新） |

## 2. 数据表模型

### 2.1 基础表（`migrations/0001_init.sql`）

所有学习进度均以稳定 `wordSlug` 锚定（而非自增 `id`），与词库重建解耦；业务掌握标记 `isMastered` 与 FSRS 状态 `fsrsState`（`0` 新词 / `1` 学习中 / `2` 复习 / `3` 重学）相互独立。

- `Book(slug, name, groupName, summary, sortOrder, wordsCount)`：词书元数据。
- `Word(id, slug, word, displayWord, wordFolded, aliasFolded, ipa, cefr, gender, posLabel, previewZh, sensesJson, formsJson, examplesJson, conjugationsJson, tip, enNote, audioPath, imagePath, isBelgium)`：词条静态数据。
- `BookWord(bookSlug, wordSlug, sortOrder)`：词书与词条的多对多排序映射，联合主键 `(bookSlug, wordSlug)`。
- `StarBook(bookSlug, sortOrder, updatedAt)`：用户置顶/收藏的词书顺序。
- `WordMemory(wordSlug, isMastered, fsrsState, step, dueAt, stability, difficulty, elapsedDays, scheduledDays, reps, lapses, lastReviewedAt, version, updatedAt)`：单字记忆状态与调度参数。
- `ReviewLog(id, requestId, wordSlug, rating, prevState, nextState, prevMastered, nextMastered, scheduledDays, reviewedAt)`：幂等复习日志，`requestId` 具备 `UNIQUE` 约束。
- `Session(token, createdAt, expiresAt, userAgent)`：服务端持久化登录会话（TTL 365 天）。

已有索引：`Word_folded_idx`、`Word_alias_idx`、`BookWord_book_sort_idx`、`BookWord_word_idx`、`WordMemory_mastered_due_idx`、`ReviewLog_time_idx`、`ReviewLog_slug_idx`。

### 2.2 统计扩展表（`migrations/0002_study_daily.sql`）

- `StudyDaily(studyDate, durationSec, updatedAt)`：按东八区 `04:00` 换日的学习日聚合活跃专注时长（秒）。
- `ReviewLog_slug_time_idx`：`(wordSlug, reviewedAt)` 复合索引，加速窗口函数与按词去重统计。

VPS 后端启动时自动执行幂等建表与建索引语句，旧库升级无需人工运行 SQL 迁移。

## 3. 简化 FSRS、单步撤销与东八区 `04:00` 换日

`server/fsrs.py` 采用更贴合日常背词节奏的简化 FSRS 参数，并将所有按天调度统一锚定东八区（UTC+8）凌晨 `04:00` 学习日换日线：

- **新词三档**：
  - `again`（忘了）：`10 分钟`后重见，不计入 `lapses`。
  - `hard`（模糊）：`2 天`后复习，到期时间对齐目标学习日 `04:00`。
  - `good`（记得）：`4 天`后复习，到期时间对齐目标学习日 `04:00`。
- **学习日差与 `elapsed_days`**：仅处于按天复习态（`STATE_REVIEW`）时，以学习日之差计算 `elapsed_days`，避免凌晨前后或跨时段复习造成的间隔抖动。
- **自动毕业**：评分为 `good` 且满足 `reps >= 2` 与 `stability >= 21` 时，自动置 `isMastered = 1`，界面预览标签显示 `X天·毕业`。
- **直接掌握与保持**：手动标记掌握（`master`，默认 `+30 天`）与已掌握词继续选 `good`（保持）的到期时间同样对齐 `04:00` 换日线。
- **快捷入队（`enqueue`）**：保留将新词快速送入当前复习队列（`dueAt = now`，状态由 `NEW` 转为 `LEARNING`），不递增 `reps` / `lapses`。
- **幂等保护与单步撤销（`POST /api/words/<slug>/undo`）**：
  - 复习写入在 `BEGIN IMMEDIATE` 事务内校验 `ReviewLog.requestId` 唯一性；首次成功时在响应中返回 `undo` 令牌（含 `requestId`、`expectedVersion`、`prevMemory`、`studyDate`、`appliedDurationSec`、`hadOtherTodayStudy`），幂等重放时 `undo` 为 `null`（不同 `wordSlug` 或 `rating` 返回 `409`）。
  - `POST /api/words/<slug>/undo` 在 `BEGIN IMMEDIATE` 事务内以 `WHERE "wordSlug" = ? AND "version" = ?` 执行原子版本校验（冲突返回 `409`）：若原记录为空则删除 `WordMemory` 行，否则精确写回 `prevMemory`；同时删除对应 `ReviewLog` 记录，并在 `appliedDurationSec > 0` 时对 `StudyDaily.durationSec` 执行 `MAX(0, "durationSec" - ?)` 扣减。
  - 前端维护单步 `undoRecord`（含延迟 `tokenPromise` 以支持快速 `D → Z`），结合 `hadOtherTodayStudy` 准确维护当日去重计数与 `activeBufferMsRef` 专注时长缓冲；常规评分/掌握成功不再弹 toast，仅保留异常、冲突与非评分提示。

## 4. 统计聚合与防挂机专注时长

### 4.1 `/api/stats` 与 `todayDone`

- `/api/stats` 直接从 `ReviewLog` 按东八区 `04:00` 学习日对词条去重，并使用 SQLite 窗口函数拆分每日**新学**与**复习**数量。
- 连续学习天数（streak）基于完整历史学习日计算，**不做窗口截断**。
- 后端同时返回 `firstStudyDate`（取 `ReviewLog` 与 `StudyDaily` 中不晚于今日的最早有效学习日），并从 `min(today - 185, firstStudyDate)` 连续输出至 `today`，**不设 186 天上限**，以完整支撑热力图与「全部」趋势曲线。
- `/api/bootstrap` 与 `/api/books` 同步返回 `todayDone`（当前学习日已完成词数），供顶栏「今日 N」胶囊即时展示。

### 4.2 `StudyDaily` 防挂机计时口径

- **前端采集**：仅累计相邻有效交互间隔 `<= 60s` 的时段；页面切至后台时暂停计时；单次上报上限 `300s`。
- **后端落库**：每次上报受 `requestId` 幂等保护，重复重试不会重复累加到 `StudyDaily.durationSec`；单步撤销时会按 `appliedDurationSec` 原子扣减对应学习日时长。

## 5. VPS 后端并发、缓存与安全设计

- **运行时与连接池**：`server/vps_server.py` 基于 Python 3.12 标准库 `ThreadingHTTPServer` 与有界 `SQLitePool`（`LifoQueue` + `BoundedSemaphore(8)`），连接统一启用 SQLite WAL、`PRAGMA foreign_keys = ON` 与 `busy_timeout = 5000ms`；连接池耗尽超时返回 `503`。
- **锁顺序不变量**：`session_cache`（上限 `1024`）校验与注销严格遵守 **先 `session_lock`、后 `db_pool`** 的加锁顺序，消除死锁与并发注销后缓存回填的竞态条件。
- **静态详情 LRU 与目录缓存**：`word_static_lru`（`OrderedDict`，上限 `512`）仅缓存词条静态字段；`WordMemory` 与 `previews` 每次现查现算。启动时加载 `books_catalog` 到内存，减少重复元数据查询。
- **单 RTT `/api/bootstrap`**：在显式只读事务快照内一次性返回鉴权状态、`serverNow`、`activeBookSlug`、词书统计、`starBooks`、`globalDueCount`、`globalLearningCount`、`totalMastered`、`nextDueAt`、`todayDone`、首屏词表（默认 `30` 条）及可选 `firstDetail`。所有接口均在归还数据库连接后再执行 JSON 序列化与网络写入，避免慢客户端阻塞连接池。
- **词表与检索**：`GET /api/words` 支持 `dueMode=due|queue` 与 `limit`（`1..300`）。法语查询经 `server/fold_french.py` 折叠后匹配 `wordFolded` 与 `aliasFolded`（并按精确/前缀/包含排序），中文查询匹配 `previewZh` 与 `sensesJson`。
- **鉴权与限流**：口令使用 `secrets.compare_digest` 恒定时间比对；`LoginRateLimiter` 按真实访客 IP（Nginx 透传的 `X-Real-IP` 或直连地址）维护 10 分钟最多 10 次失败的内存滑动窗口。`mots_session` Cookie 设置 `HttpOnly`、`SameSite=Lax`（生产环境追加 `Secure`），退出登录返回 `Clear-Site-Data: "cache"`。
- **开发模式静态/媒体直出**：生产模式仅响应 `/api/*`（静态资源与 `/media/*` 由 Nginx 接管）；`DEV_MODE=1` 时额外直出 `MOTS_STATIC_DIR` SPA 文件，并对 `/media/*` 提供会话鉴权、弱 `ETag` / `304`、`private, max-age=86400` 与 HTTP `Range`（`206` / `416`）。

## 6. 前端体验、音频回退与性能优化

### 6.1 统计面板、单步撤销入口与移动端适配

- 桌面及平板（`>= 640px`）顶栏展示「今日 N」胶囊，点击直达「学习统计 / 偏好设置」双页签面板，包含：
  - 6 项概览卡
  - 26 周带月轴/周轴的塞纳河蓝 SVG 热力图
  - 趋势图将**累计曲线**置首并设为默认（其次为堆叠柱状与专注时长）；时间范围支持 `14 天 / 30 天 / 90 天 / 全部`。`全部` 自 `firstStudyDate` 起算无上限；`全部` 或跨年区间自动显示 `YYYY-MM-DD` 日期并放宽横轴刻度间距（`> 90` 天动态收窄柱宽），累计读数精简为 `${startBaseCum} → ${lastCum} 词（净增 +${netGain} 词）`。
- 闪卡（`FlashcardStage`）、详情页（`WordDetailPane`）及窄屏 `< 960px` 词表栏提供克制的 `Undo2` 单步撤销按钮，配合 `Z / Ctrl+Z（⌘Z）` 快捷键随时撤销上一步评分或掌握。
- 移动端使用 `100dvh` 搭配 `safe-area-inset` 全组件底部留白；窄屏（`< 640px`）隐藏 `<kbd>` 键帽，评分按钮增高至 `h-11` 且居中对齐。
- 闪卡正面不提供看图提示按钮或正面提示图；移动端未揭晓状态仅保留全宽「揭晓释义」按钮，揭晓后自动展示词条配图。

### 6.2 离线 MP3 与法语 `speechSynthesis` 单次回退

- 详情页与闪卡页的**所有例句**句首统一提供小喇叭播音按钮。
- 词条主音频、变形、例句与拼读示例在缺少离线 MP3 或播放失败时，自动执行**单次**浏览器法语 `speechSynthesis` 回退（优先选择 `fr-FR` / `fr-BE` 优质语音，遵循 `1.0× / 0.75×` 语速设置）。
- 切换词条、切换视图或关闭移动端详情抽屉时立即停止当前播放，避免串音。

### 6.3 预取、渲染与状态同步

- 切词后批量预取后 3 个词条的详情与插画，并发预加载后 2 个词条的音频（遵循浏览器 `saveData` 与 `2g` 网络节流策略，弱网/省流模式下跳过）。
- 当前词条主插画设置 `fetchPriority="high"`，优先抢占首屏带宽。
- 连续评分采用**本地乐观更新 + `1.5s` 防抖校准**，降低高频刷词时的等待感；页签处于后台时仅标脏，待切回前台后再与后端同步。

## 7. 备份格式与免 Node 自动部署

- **一致性备份**：`deploy/mots-backup.sh` 采用 `mots-progress-v2` 格式，通过 SQLite 只读连接（`mode=ro`）与内存 `backup()` API 生成一致性快照，压缩输出 `WordMemory`、`ReviewLog`、`StarBook`、`StudyDaily` 四张表为 `json.gz`（对尚无 `StudyDaily` 表的旧库自动兼容导出 `[]`）。
- **GitHub 单一事实源 + VPS 免 Node 自动部署**：
  - `.github/workflows/build-release.yml` 在 `push` 到 `main`（或手动触发）时执行 Python / Shell / TypeScript 预检与前端构建，打包 `mots-fr-bundle.tar.gz` 与 `mots-fr-manifest.json`，并按**先包后清单**顺序覆盖滚动 GitHub Release `latest-build`。
  - VPS 上 `deploy/mots-fr-autodeploy.timer` 每 2 分钟触发 `deploy/mots-autodeploy.sh`（使用 `flock` 互斥、Release CDN URL 拉取、SHA-256 严格校验、`py_compile` 检查、`.next` / `.prev` 原子切换及重启失败自动回滚），绝不触碰 `/var/lib/mots-fr` 与 `/etc/default/mots-fr`。详见 [部署与升级指南](deployment.md)。

## 8. 备用迁移模板（未同步）

`workers/worker.ts`、`workers/fsrs.ts`、`wrangler.jsonc.example` 与 `scripts/export_d1_sql.py` 对应早期版本的 Cloudflare Workers + D1 + R2 契约，目前未与 VPS 主力代码同步。若后续需要重新启用边缘部署，需先补齐 `0002_study_daily.sql`、简化 FSRS 与 `04:00` 学习日逻辑、单步撤销接口、`/api/stats` 窗口函数去重与 `firstStudyDate`、`todayDone` 及专注时长幂等上报接口。

## 9. 离线构建与许可边界

- **跨平台离线构建（`scripts/build_mots_dataset.py`）**：
  - 必需上游输入为 `.cache/bonorca-notes.txt` 与 `.cache/the-only-french-deck-008.apkg`（遇到 zstd 压缩媒体时按需依赖 `zstd` CLI）；`.cache/word-atlas.json` 与 `.cache/word-atlas-img/` 为可选输入，缺失或传 `--skip-images` 时自动跳过插画步骤。
  - 比利时补充词条文本（`data/belgium_curated.json`）随仓库提供；仅在 macOS 且具备 `say` + `ffmpeg`（且未传 `--skip-tts`）时合成离线 MP3，Linux / Windows 或合成失败时自动跳过并将音频路径留空，运行时由前端浏览器法语 Web Speech TTS 回退朗读。
  - 构建产物 `.build/mots.db` 与 `.build/media/` 已被 `.gitignore` 排除，不随仓库分发。参数与步骤详见 [部署与升级指南](deployment.md#离线构建词库跨平台)。
- **代码与第三方数据许可分离**：
  - 本仓库源代码（前后端、SQL 迁移、CI 工作流与构建/部署脚本）采用 **PolyForm-Noncommercial-1.0.0** 协议（见根目录 [LICENSE](../LICENSE)）：允许个人/非商业阅读、学习、修改与自部署，未经版权方许可禁止任何商业用途。
  - `LICENSE` 不覆盖第三方词库与媒体数据：法语核心词库与录音源自 [`bonorca/the-only-french-deck`](https://github.com/bonorca/the-only-french-deck)（**CC BY-NC-SA 4.0**），跨语种插画源自 [`designfuchen/word-atlas`](https://github.com/designfuchen/word-atlas)（**CC BY 4.0**）；包含上述第三方数据的构建产物不得用于任何商业目的。
