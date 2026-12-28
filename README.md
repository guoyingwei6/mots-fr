<div align="center">
  <img src="./client/public/favicon.svg" width="68" height="68" alt="Mots Logo" />
  <h1>Mots · 法语词汇学习站</h1>
  <p><strong>面向中文零基础与比利时日常场景的轻量级法语背词与词典工作台</strong></p>
  <p><em>Zero-pip Python 3.12 + SQLite WAL + React 19 personal French vocabulary &amp; FSRS workspace built for Chinese speakers.</em></p>
  <p><strong>简体中文</strong> · <a href="./README.en.md">English</a></p>
  <p>
    <img src="https://img.shields.io/badge/Python%203.12-Zero--Pip%20Stdlib-1D3E8A?style=flat-square&logo=python&logoColor=white" alt="Python 3.12 Zero-Pip Stdlib" />
    <img src="https://img.shields.io/badge/Database-SQLite%20WAL-3B6EA5?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite WAL" />
    <img src="https://img.shields.io/badge/Frontend-React%2019%20%C2%B7%20Vite%206%20%C2%B7%20Tailwind%204-9E2A47?style=flat-square&logo=react&logoColor=white" alt="React 19 Vite 6 Tailwind 4" />
    <img src="https://img.shields.io/badge/Algorithm-Simplified%20FSRS-2E6F40?style=flat-square" alt="Simplified FSRS" />
    <img src="https://img.shields.io/badge/%E8%AF%8D%E5%BA%93-11%20%E8%AF%8D%E4%B9%A6%20%C2%B7%206%2C800%2B%20%E8%AF%8D-1D3E8A?style=flat-square" alt="11 词书 · 6,800+ 词" />
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-PolyForm--Noncommercial--1.0.0-6B7280?style=flat-square" alt="License: PolyForm-Noncommercial-1.0.0" /></a>
  </p>
  <p>
    <a href="#preview">界面预览</a> ·
    <a href="#why">为什么做 Mots</a> ·
    <a href="#comparison">同类方案对比</a> ·
    <a href="#features">核心特性</a> ·
    <a href="#books">词书体系</a> ·
    <a href="#architecture">技术架构</a> ·
    <a href="#quickstart">快速启动与自动部署</a> ·
    <a href="#shortcuts">快捷键</a> ·
    <a href="#license">许可与数据声明</a>
  </p>
</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/desktop-workspace-dark.webp" />
  <img src="./docs/assets/desktop-workspace-light.webp" alt="Mots 桌面端双栏法语词典与 FSRS 工作台" width="100%" />
</picture>

<a id="preview"></a>

## 📸 界面预览（交互动图 & 暖纸白 / 深墨蓝双主题）

### 核心交互演示（无重音/连字秒搜 · 阴阳性双色与 6 时态 · 静默刷词与 Z 键秒撤销）

![Mots 核心交互动图演示](./docs/assets/mots-demo.gif)

### 桌面端双栏法语词典与 FSRS 工作台

| 暖纸白（日间阅读） | 深墨蓝（夜读护眼） |
| :---: | :---: |
| ![Mots 桌面端双栏法语词典与 FSRS 工作台（暖纸白）](./docs/assets/desktop-workspace-light.webp) | ![Mots 桌面端双栏法语词典与 FSRS 工作台（深墨蓝）](./docs/assets/desktop-workspace-dark.webp) |

### 移动端沉浸闪卡（阴阳性双色与全例句朗读）

| 暖纸白（日间阅读） | 深墨蓝（夜读护眼） |
| :---: | :---: |
| <img src="./docs/assets/mobile-flashcard-light.webp" alt="Mots 移动端沉浸闪卡（暖纸白）" width="280" /> | <img src="./docs/assets/mobile-flashcard-dark.webp" alt="Mots 移动端沉浸闪卡（深墨蓝）" width="280" /> |

### 26 周塞纳河蓝打卡热力图与全周期累计曲线

| 暖纸白（日间阅读） | 深墨蓝（夜读护眼） |
| :---: | :---: |
| ![Mots 26 周塞纳河蓝打卡热力图与全周期累计曲线（暖纸白）](./docs/assets/stats-heatmap-light.webp) | ![Mots 26 周塞纳河蓝打卡热力图与全周期累计曲线（深墨蓝）](./docs/assets/stats-heatmap-dark.webp) |

> 注：截图与动图均使用模拟演示词库、原创矢量插画与模拟学习记录生成，不含真实个人数据。

<a id="why"></a>

## 💡 为什么做 Mots？

学法语背单词时，常见工具往往各有错位：

- **商业背词 App** 常伴随会员墙、弹窗广告与社交打卡噪音，且很少单独照顾法比用词差异或可定制间隔算法。
- **通用闪卡（原生 Anki + `.apkg`）** 功能强大，但模板定制、跨端同步与日常查词割裂感明显，上手门槛高。
- **热门开源打字背词项目**（如 Qwerty Learner、TypeWords）以英语键盘肌肉记忆为核心，不针对法语的阴阳性冠词、动词变位、重音/连字输入与区域变体做深度打磨。
- **传统多用户自建方案** 通常需要 Docker + PostgreSQL + Node/PM2 + 账号与找回密码系统，维护成本远超个人学习需求。

**Mots** 因此选择极简路线：专为**单人自托管**设计的法语词汇工作台——后端 **0 第三方 `pip` 依赖**、单机运行内存上限 **`128 MB`**、单一暗号（`APP_PASSCODE`）鉴权，配合 **GitHub Actions + `systemd.timer` 免 Node.js 自动热更**，推一次代码即可在约 2 分钟内无感更新到 VPS。

<a id="comparison"></a>

## 🔍 与同类项目对比

| 对比维度 | Mots (`mots-fr`) | Anki + `bonorca` 原卡包 | Qwerty Learner / TypeWords | OuiLearn（开源离线法语端） | 传统多用户自建 / 商业 App |
| --- | --- | --- | --- | --- | --- |
| **母语视角与区域语境** | **中文母语**，兼顾法国通用与**比利时日常**（`septante/nonante`、`déjeuner (BE)`） | 中文释义，不含比利时精选专题词书 | 面向中文用户，但以**英语词库与文章**为主 | **英文母语**，兼顾法国与魁北克法语 | 泛用为主，较少针对中文学比利时法语 |
| **法语专项语言学** | 阴阳性双色与冠词拆分、核心 6 时态变位折叠、无重音/连字折叠检索、词形独立音频 | 依赖静态卡模板，无统一查词与折叠检索工作台 | 专注拼写打字练习，无阴阳性/变位/连字体系 | 功能全面（阅读/课程/语法/变位/性别训练） | 视产品而定，深度常受限于付费档位 |
| **记忆调度与防误触** | 简化 FSRS + `04:00` 换日 + **`Z/⌘Z` 原子单步撤销** + 静默无弹窗评分流 | 原生 FSRS / SM-2 强但界面重、跨端配置繁 | 以打字遍数/错词统计或简易记忆曲线为主 | 原生 FSRS，含分级阅读与每日计划 | 封闭算法或重社交/打卡激励 |
| **发音与拼读辅助** | 真人单词/词形/全例句 MP3 + `0.75×` 原调慢速 + 浏览器法语 TTS 单次兜底 + 《5 分钟法语拼读》 | 含离线音频，缺少原调慢速快捷切换与拼读速查 | 侧重英语英/美发音 | 系统法语/魁北克语音朗读 | 部分功能（慢速/例句朗读）常设会员门槛 |
| **部署与运维成本** | **纯 Python 3.12 标准库 + SQLite WAL 单文件**；VPS 免 Node，GitHub 推送 2 分钟自动热更 | 本地安装或自搭 Sync Server | 纯前端本地/静态托管为主，数据多留浏览器端 | 多端原生离线安装包（Android / 桌面端） | 常需 Docker + Postgres + 账号体系，或受制于云端会员 |

<a id="features"></a>

## ✨ 核心特性

- **🇫🇷 法语痛点原生设计**：阴阳性双色词头与冠词自动拆分着色；动词变位默认优先展示核心 6 时态（现在时、复合过去时、未完成过去时、简单将来时、近将来时、命令式），其余时态一键展开；词形变化支持独立播音；无重音与 `œ/æ` 连字折叠检索（如输入 `ecole` 查 `l'école`、输入 `oeuf` 查 `œuf`，支持去冠词匹配并保护 `d'accord`，兼容中文释义检索与例句点词联查）；内置《5 分钟法语拼读》交互速查抽屉。
- **🧠 跨词书简化 FSRS 与单步原子撤销**：以稳定 `wordSlug` 跨 11 本词书共享记忆状态（与词库重建解耦）。新词三档评分（`忘了 10 分钟` 且不计 `lapses` / `模糊 2 天` / `记得 4 天`），`good` 且 `reps >= 2`、`stability >= 21` 自动毕业为已掌握（`X天·毕业`），支持直接掌握（`+30 天`）与快捷入队（`enqueue`），按天到期统一对齐东八区 `04:00` 换日线。移除逐词常规成功 toast 打扰，支持 `Z / Ctrl+Z（⌘Z）` 及闪卡、详情、窄屏（`< 960px`）词表内的低干扰 `Undo2` 按钮，调用 `POST /api/words/<slug>/undo` 在 `BEGIN IMMEDIATE` 事务内原子校验 `version` 回滚记忆、删除 `ReviewLog` 并扣减 `StudyDaily` 专注时长。
- **🔊 全例句朗读、原调慢速与法语 TTS 兜底**：词条主音、变形与**所有双语例句**句首统一提供播音按钮，支持 `1.0× / 0.75×` 原调慢速切换；无离线 MP3 或加载失败时自动单次回退浏览器 `speechSynthesis`（优先 `fr-FR` / `fr-BE` 语音）；切换词条、视图或关闭移动端抽屉时自动停播防串音。
- **🎨 跨语种记忆插画与沉浸移动端体验**：联动 `Word Atlas`（CC BY 4.0）匹配高清 WebP 记忆插画并支持点击灯箱放大，内置常见法英“假朋友”过滤避免误配。移动端采用 `100dvh` + `safe-area-inset` 底部留白，窄屏 `< 640px` 隐藏 `<kbd>` 键帽、评分按钮增高至 `h-11` 并居中；闪卡未揭晓时手机端仅留全宽「揭晓释义」，揭晓后自动展示配图。切词后并发预取下 3 词详情/插画与下 2 词音频（遵循 `saveData` / `2g` 节流），连续评分采用本地乐观更新 + `1.5s` 防抖校准。
- **📊 永久热力图、无上限累计曲线与防挂机时长**：顶栏（`>= 640px`）提供「今日 N」胶囊，直达「学习统计 / 偏好设置」双页签面板（6 项概览卡、26 周塞纳河蓝 SVG 热力图、趋势图）。趋势图默认并首位展示**累计曲线**（同时支持每日新学/复习堆叠柱状图与每日专注时长），支持 `14 天 / 30 天 / 90 天 / 全部`；`全部` 范围自适应后端 `firstStudyDate` 起算且不设上限，跨年或 `全部` 区间自动切换 `YYYY-MM-DD` 日期标签，累计摘要采用精简 `起始 → 当前 词（净增 +N 词）` 读数。后端基于 `ReviewLog` 去重拆分新学与复习，合并 `StudyDaily` 活跃专注时长（仅计 `<= 60s` 交互间隔、切后台暂停、单次上限 `300s`、`requestId` 幂等）；内置跟随系统 / 浅色 / 夜读三态主题与中文遮罩自测（`H`）。
- **🔄 GitHub 单一事实源与 VPS 免 Node 自动热更**：推送 `main` 触发 `.github/workflows/build-release.yml` 预检并构建前端，发布滚动 `latest-build` Release（先传 `mots-fr-bundle.tar.gz`，再传 `mots-fr-manifest.json`）。VPS 无需安装 Node.js，`deploy/mots-fr-autodeploy.timer` 每 2 分钟调用 `deploy/mots-autodeploy.sh`（IPv4 优先并支持双栈回退）拉取校验 SHA-256、`py_compile` 预检、`.next/.prev` 原子切换，重启失败自动回滚，绝不触碰 `/var/lib/mots-fr` 与 `/etc/default/mots-fr`；启动时自动幂等建表，配合每日 `mots-progress-v2` 在线只读快照备份。

<a id="books"></a>

## 📚 词书体系（11 本 · 6,800+ 词）

| 分组 | 词书 | 规模 / 特色 |
| --- | --- | --- |
| **比利时日常与生存精选**<br>（6 本，默认置顶） | 日常寒暄与求助（`be-greetings`） | `78` 词 |
| | 餐厅点菜与咖啡馆（`be-dining`） | `96` 词 |
| | 比利时法语特色（`be-belgium`） | `26` 词（如 `septante / nonante`，并独立区分比利时早餐 `déjeuner (BE)` 与法国午餐 `déjeuner`） |
| | 交通问路与街牌（`be-transit`） | `75` 词 |
| | 超市药店与生活（`be-living`） | `79` 词 |
| | 英语速记与假朋友（`be-cognates`） | `54` 词（如 `librairie / actuellement / attendre`） |
| **欧标 CEFR 阶梯核心**<br>（5 本，按级别递增） | 欧标 A1 · 入门基础（`cefr-a1`） | 最高频入门词汇，覆盖日常基础沟通 |
| | 欧标 A2 · 日常交流（`cefr-a2`） | 购物出行、家庭工作与常见生活场景 |
| | 欧标 B1 · 进阶表达（`cefr-b1`） | 旅行社交、观点表达与校园职场常用词 |
| | 欧标 B2 · 熟练沟通（`cefr-b2`） | 新闻评论、抽象议题与较完整书面表达 |
| | 欧标 C1 · 高阶书面（`cefr-c1`） | 学术、文化、制度与精细修辞词汇 |

<a id="architecture"></a>

## 🏗️ 技术架构

```mermaid
flowchart LR
  Browser["浏览器（React 19 SPA）"] --> Nginx["Nginx（/_auth_check 鉴权 · /media/ 私有缓存与 Range）"]
  Nginx --> Server["Python 3.12 标准库（ThreadingHTTPServer · SQLitePool 8）"]
  Server --> DB[("SQLite WAL（词库 · FSRS · 统计）")]
  GitHub["GitHub Actions（build-release.yml · latest-build）"] --> Timer["VPS systemd.timer（mots-autodeploy.sh · 每 2 分钟原子热更）"]
  Timer --> Server
```

> 仓库内保留的 `workers/`、`wrangler.jsonc.example` 与 `scripts/export_d1_sql.py` 为 Cloudflare Workers + D1 + R2 备用迁移模板，**未同步本次升级**；当前主力运行环境以 VPS 为准。

<a id="quickstart"></a>

## 🚀 快速启动与自动部署

前置要求：Python 3.12+，Node.js 20+（仅本地/CI 构建前端用；生产 VPS 无需 Node.js）。

首次启动前，需自行从上游数据源通过 `python3 scripts/build_mots_dataset.py` 在本地构建 `.build/mots.db` 与 `.build/media/`，详见 [部署与升级指南](docs/deployment.md#离线构建词库跨平台)。

> **单人自托管边界**：本项目为**单人自托管**学习站，所有使用同一 `APP_PASSCODE` 的访客共享同一份学习进度、打卡记录与统计数据；如需多人各自独立使用，请为每位使用者部署独立的实例与数据库。

### 本地全链路联调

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

启动后访问 `http://127.0.0.1:8098` 即可联调登录、折叠检索、播音、HTTP Range 与 FSRS 复习。

### VPS 免 Node 自动部署概览

1. 按 [部署与升级指南](docs/deployment.md) 完成首次目录、`mots-fr.service`、Nginx 与 `/etc/default/mots-fr` 配置，并上传本地构建的 `mots.db` 与 `media/`。
2. 一次性安装并启用 `deploy/mots-autodeploy.sh` 与 `deploy/mots-fr-autodeploy.{service,timer}`。
3. 此后只需推送代码到 GitHub `main`，Actions 自动发布滚动 `latest-build` Release，VPS 约 2 分钟内自动拉取、校验并热切换（也可手动执行 `sudo /opt/mots-fr/deploy/mots-autodeploy.sh` 立即更新）。

### 详细文档

- [部署与升级指南](docs/deployment.md)：环境要求、环境变量表、跨平台离线词库构建、VPS（Nginx + systemd + 每日 `mots-progress-v2` 备份）部署、GitHub Release 免 Node 自动部署与手动触发、`workers/` 备用模板说明。
- [架构与设计说明](docs/architecture.md)：数据模型、简化 FSRS 与 `04:00` 换日、单步撤销原子回滚、统计去重与自适应趋势范围、`SQLitePool` / 缓存与锁顺序、音频回退、前端性能优化与构建发布流程。

<a id="shortcuts"></a>

## ⌨️ 键盘快捷键

| 按键 | 操作 |
| --- | --- |
| `J / ↓` | 下一词（闪卡视图下也支持 `→`） |
| `K / ↑` | 上一词（闪卡视图下也支持 `←`） |
| `Space` | 播音或揭晓闪卡 |
| `A/S/D · 1/2/3` | 忘了 / 模糊 / 记得 |
| `F / 4 / M` | 直接掌握 / 取消 |
| `Z / Ctrl+Z（⌘Z）` | 撤销上一步评分或掌握 |
| `H` | 开关中文遮罩自测 |
| `R` | 切换 0.75× 原调慢速 |
| `/` | 打开并聚焦搜索 |
| `Esc` | 关闭抽屉或弹窗 |

<a id="license"></a>
<a id="许可协议与数据声明"></a>

## 📄 许可协议与数据声明

- **源代码协议（[PolyForm-Noncommercial-1.0.0](LICENSE)）**：本仓库内的前后端代码、SQL 迁移、CI 工作流与构建/部署脚本采用 **PolyForm Noncommercial License 1.0.0**。允许个人免费阅读、学习、修改及自行部署用于个人/非商业学习；**未经版权方授权禁止任何商业用途**（与所对接的 `CC BY-NC-SA 4.0` 法语词库保持一致）。**`LICENSE` 仅覆盖本仓库源代码**，不覆盖下述第三方词库与媒体数据。
- **第三方词库与媒体许可**：
  - 法语核心词库、词形变化与例句录音来自 [`bonorca/the-only-french-deck`](https://github.com/bonorca/the-only-french-deck)，遵循 **CC BY-NC-SA 4.0**（署名 - 非商业性使用 - 相同方式共享）。
  - 跨语种记忆插画来自 [`designfuchen/word-atlas`](https://github.com/designfuchen/word-atlas)，遵循 **CC BY 4.0**。
  - 比利时补充词条文本（`data/belgium_curated.json`）随仓库提供；离线音频可在 macOS 构建时可选合成，在 Linux / Windows（或加 `--skip-tts`）构建时自动跳过并留空音频路径，运行时由前端浏览器法语 Web Speech TTS 实时朗读回退。
- **合规提示**：本仓库不随库分发构建后的 `.build/mots.db` 与 `.build/media/` 音画包；使用者须自行从上游获取数据在本地构建，**不得将包含 `CC BY-NC-SA 4.0` 词库/音频的构建产物用于任何商业目的**。
