# Mots 法语词汇学习站

面向中文零基础与比利时日常场景的法语词汇学习应用。主力部署架构为 VPS（Python 3.12 标准库 `ThreadingHTTPServer` + SQLite WAL + Nginx + systemd），前端为 React 19 + Vite + TypeScript + Tailwind CSS 单页应用。

> 仓库内保留的 `workers/`、`wrangler.jsonc.example` 与 `scripts/export_d1_sql.py` 为备用迁移模板，**未同步本次升级**；当前以 VPS 运行时为准。

## 核心特性

- **简化 FSRS 与 04:00 学习日换日**：三档评分（新词：`忘了 10 分钟` 且不计 `lapses` / `模糊 2 天` / `记得 4 天`），按天到期与直接掌握（`+30 天`）、已掌握保持统一对齐东八区 `04:00`；`good` 且 `reps >= 2`、`stability >= 21` 自动毕业为已掌握（`X天·毕业`），支持快捷入队（`enqueue`）。
- **学习统计与防挂机专注时长**：顶栏（`>= 640px`）新增「今日 N」胶囊，直达「学习统计 / 偏好设置」双页签面板（6 项概览卡、26 周塞纳河蓝 SVG 热力图、14/30/90 天堆叠柱状 / 累计曲线 / 专注时长趋势图）。后端基于 `ReviewLog` 去重拆分新学与复习，合并 `StudyDaily` 活跃专注时长（仅计 `<= 60s` 交互间隔、切后台暂停、单次上限 `300s`、`requestId` 幂等）。
- **语音播音与法语 TTS 回退**：所有例句（详情与闪卡）句首统一提供小喇叭按钮；无离线 MP3 或播放失败时单次回退浏览器法语 `speechSynthesis`（优先 `fr-FR` / `fr-BE` 语音，遵循 `1.0× / 0.75×` 原调慢速）。词条主音频、变形与拼读示例同样支持回退，切换词条 / 视图或关闭移动端抽屉时自动停播。
- **双色词性、检索与速查**：阴阳性双色标注、无重音与连字折叠法语检索（兼容中文释义检索）及《5 分钟法语拼读》速查卡。
- **移动端适配与流畅度**：`100dvh` + `safe-area-inset` 底部留白；窄屏 `< 640px` 隐藏 `<kbd>` 键帽、评分按钮增高至 `h-11` 并居中；闪卡未揭晓时手机端仅留全宽「揭晓释义」，揭晓后自动展示配图。切词后预取下 3 词详情与插画、并发预加载下 2 词音频（遵循 `saveData` / `2g` 节流），连续评分采用本地乐观更新 + `1.5s` 防抖校准。
- **零手工迁移升级**：VPS 服务启动时自动创建 `StudyDaily` 表与 `ReviewLog_slug_time_idx` 索引，旧库升级无需手工执行 SQL。

## 键盘快捷键

| 按键 | 操作 |
| --- | --- |
| `J / ↓` | 下一词（闪卡视图下也支持 `→`） |
| `K / ↑` | 上一词（闪卡视图下也支持 `←`） |
| `Space` | 播音或揭晓闪卡 |
| `A/S/D · 1/2/3` | 忘了 / 模糊 / 记得 |
| `F / 4 / M` | 直接掌握 / 取消 |
| `H` | 开关中文遮罩自测 |
| `R` | 切换 0.75× 原调慢速 |
| `/` | 打开并聚焦搜索 |
| `Esc` | 关闭抽屉或弹窗 |

## 本地快速启动

前置要求：Python 3.12+，Node.js 20+（构建前端用）。

首次启动前，需自行从上游数据源通过 `python3 scripts/build_mots_dataset.py` 在本地构建 `.build/mots.db` 与 `.build/media/`，详见 [部署与升级指南](docs/deployment.md#离线构建词库跨平台)。

> **单人自托管边界**：本项目为**单人自托管**学习站，所有使用同一 `APP_PASSCODE` 的访客共享同一份学习进度、打卡记录与统计数据；如需多人各自独立使用，请为每位使用者部署独立的实例与数据库。

```bash
cd client && npm install && npm run build && cd ..

DEV_MODE=1 \
APP_PASSCODE=dev-local-test \
MOTS_DB=.build/mots.db \
MOTS_MEDIA_DIR=.build/media \
MOTS_STATIC_DIR=client/dist \
MOTS_HOST=127.0.0.1 \
MOTS_PORT=8098 \
python3 server/vps_server.py
```

启动后访问 `http://127.0.0.1:8098` 即可联调登录、搜索、播音、Range 请求与 FSRS 复习。

## 详细文档

- [部署与升级指南](docs/deployment.md)：环境要求、环境变量表、跨平台离线词库构建、VPS（Nginx + systemd + 每日 `mots-progress-v2` 备份）部署、已有部署零手工迁移升级与 `workers/` 备用模板说明。
- [架构与设计说明](docs/architecture.md)：数据模型、简化 FSRS 与 `04:00` 换日、统计去重与防挂机专注时长、`SQLitePool` / 缓存与锁顺序、音频回退、前端性能优化与离线构建许可边界。

## 开源协议与数据许可声明

- **源代码协议（[AGPL-3.0](LICENSE)）**：本仓库内的前后端代码、SQL 迁移与构建/部署脚本采用 **GNU Affero General Public License v3.0 (AGPL-3.0)** 开源；修改后分发或作为网络服务对外提供时，须以相同协议公开完整源代码。**`LICENSE` 仅覆盖本仓库源代码**，不覆盖下述第三方词库与媒体数据。
- **第三方词库与媒体许可**：
  - 法语核心词库、词形变化与例句录音来自 [`bonorca/the-only-french-deck`](https://github.com/bonorca/the-only-french-deck)，遵循 **CC BY-NC-SA 4.0**（署名 - 非商业性使用 - 相同方式共享）。
  - 跨语种记忆插画来自 [`designfuchen/word-atlas`](https://github.com/designfuchen/word-atlas)，遵循 **CC BY 4.0**。
  - 比利时补充词条文本（`data/belgium_curated.json`）随仓库提供；离线音频可在 macOS 构建时可选合成，在 Linux / Windows（或加 `--skip-tts`）构建时自动跳过并留空音频路径，运行时由前端浏览器法语 Web Speech TTS 实时朗读回退。
- **合规提示**：本仓库不随库分发构建后的 `.build/mots.db` 与 `.build/media/` 音画包；使用者须自行从上游获取数据在本地构建，**不得将包含 `CC BY-NC-SA 4.0` 词库/音频的构建产物用于任何商业目的或闭源再分发**。
