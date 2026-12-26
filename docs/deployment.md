# 部署与升级指南

本文档覆盖主力运行环境（**VPS：Python 3.12 + SQLite WAL + Nginx + systemd**）的本地联调、全新部署、零手工迁移升级与每日备份方案。

> **单人自托管边界**：一份 `mots.db` 仅对应一份学习进度、打卡记录与统计数据（使用同一 `APP_PASSCODE` 的访客共享全部进度）。如需多人各自独立使用，请为每位使用者部署独立的数据库与服务实例。
>
> **备用模板说明**：仓库内 `workers/`、`wrangler.jsonc.example` 与 `scripts/export_d1_sql.py` 仅作为备用迁移模板保留，**未同步本次更新**。请勿直接用于部署当前版本；详见文末「备用模板归档说明」。

## 1. 环境要求

- **本地开发**：Python 3.12+，Node.js 20+（构建前端产物用）；离线构建词库若遇到 zstd 压缩的 `.apkg` 媒体，还需安装 `zstd` CLI（如 `apt install zstd` / `brew install zstd`）。
- **VPS 生产**：Linux（带 `systemd`）、Python 3.12+（仅用标准库，无第三方 pip 依赖）、Nginx（启用 `http_auth_request_module` 与 `http_realip_module`）。

## 2. 环境变量

### 2.1 后端服务（`server/vps_server.py`）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `APP_PASSCODE` | 必填 | 访问暗号（通过环境变量或 `/etc/default/mots-fr` 注入，严禁硬编码或提交至仓库） |
| `MOTS_DB` | `.build/mots.db` | SQLite 数据库文件路径 |
| `MOTS_MEDIA_DIR` | `.build/media` | 音频与插画目录（仅 `DEV_MODE=1` 由 Python 直出） |
| `MOTS_STATIC_DIR` | `client/dist` | 前端构建产物目录（仅 `DEV_MODE=1` 由 Python 直出） |
| `MOTS_HOST` | `127.0.0.1` | 监听地址 |
| `MOTS_PORT` | `8098` | 监听端口 |
| `DEV_MODE` | 未启用 | 设为 `1` 时由 Python 直出静态文件与受鉴权 `/media/*`，且 Cookie 不加 `Secure` |

### 2.2 备份脚本（`deploy/mots-backup.sh`）

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `MOTS_DB` | `/var/lib/mots-fr/mots.db` | 源 SQLite 数据库路径（以 `mode=ro` 只读方式创建快照） |
| `MOTS_BACKUP_DIR` | `/var/backups/mots-fr` | 备份输出目录（自动清理 30 天前文件） |

## 离线构建词库（跨平台）

支持 **Linux / macOS / Windows** 跨平台运行 `python3 scripts/build_mots_dataset.py` 在本地构建 SQLite 词库与媒体资源（仓库不随库分发构建产物）。

### 输入文件

- **必需输入**：
  - `.cache/bonorca-notes.txt`（导出的 `bonorca/the-only-french-deck` 笔记文本）
  - `.cache/the-only-french-deck-008.apkg`（对应的 `.apkg` 卡包归档；若内部媒体为 zstd 压缩，需系统安装 `zstd` CLI，例如 `apt install zstd` / `brew install zstd`，脚本仅在遇到 zstd 媒体时按需校验）
  - 仓库自带：`data/belgium_curated.json`、`migrations/0001_init.sql`
- **可选输入**：
  - `.cache/word-atlas.json` 与 `.cache/word-atlas-img/`（不存在或传入 `--skip-images` 时自动跳过插画匹配与拷贝，无报错；若显式指定不存在的 `--atlas-img-dir` 则会报错退出）

### CLI 参数

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `--notes-path` | `.cache/bonorca-notes.txt` | 导出的 `bonorca-notes.txt` 路径 |
| `--apkg-path` | `.cache/the-only-french-deck-008.apkg` | bonorca `.apkg` 归档路径 |
| `--atlas-json` | `.cache/word-atlas.json` | `word-atlas` 元数据 JSON 路径（`--skip-images` 时可选） |
| `--atlas-img-dir` | `.cache/word-atlas-img`（存在时） | `word-atlas` `.webp` 插画目录 |
| `--skip-images` | 关闭 | 跳过 `word-atlas` 插画匹配与拷贝 |
| `--skip-tts` | 关闭 | 跳过比利时补充词条的离线 macOS `say` TTS 合成（运行时走浏览器法语 TTS 回退） |

### 常用构建命令

```bash
# 默认构建（缺失可选 word-atlas 或处于非 macOS 环境时自动跳过对应步骤）
python3 scripts/build_mots_dataset.py

# 显式跳过插画与离线 TTS（适合 Linux / Windows / CI 等无插画或无 say 语音环境）
python3 scripts/build_mots_dataset.py --skip-images --skip-tts
```

### 离线 TTS 跨平台行为

- 仅在 **macOS** 且系统存在 `say` 与 `ffmpeg`（且未传 `--skip-tts`）时，为比利时补充词条及其例句合成离线 MP3（若目标文件已存在且有效则直接复用）。
- 在 **Linux / Windows**、显式传入 `--skip-tts`、或缺失语音 / 合成命令失败时，脚本会自动跳过并打印提示，将对应词条或例句的 `audioPath` / `audioUrl` 留空；运行时由前端浏览器法语 Web Speech TTS（`speechSynthesis`，优先 `fr-FR` / `fr-BE`）实时朗读回退。

### 产出目录与合规提示

- 输出目录为 `.build/mots.db` 与 `.build/media/`（包含 `audio/word/`、`audio/ex/` 及可选的 `img/`）。
- `.build/` 与 `.cache/` 均已加入 `.gitignore`，**切勿提交至 Git 或随代码包违规再分发**；源代码与第三方数据的许可边界见 [README.md](../README.md#开源协议与数据许可声明)。

## 3. 本地全链路调试

> 开始前请先完成上述「[离线构建词库（跨平台）](#离线构建词库跨平台)」，确保 `.build/mots.db`（以及所需的 `.build/media/`）已就绪。

1. 构建前端：

```bash
cd client && npm install && npm run build && cd ..
```

2. 使用临时环境变量启动全链路服务：

```bash
DEV_MODE=1 \
APP_PASSCODE=dev-local-test \
MOTS_DB=.build/mots.db \
MOTS_MEDIA_DIR=.build/media \
MOTS_STATIC_DIR=client/dist \
MOTS_HOST=127.0.0.1 \
MOTS_PORT=8098 \
python3 server/vps_server.py
```

浏览器访问 `http://127.0.0.1:8098` 即可验证登录、无重音检索、离线音频与法语 TTS 回退、HTTP `Range`（`206` / `416`）、简化 FSRS 调度与统计面板。

## 4. VPS 全新生产部署（Nginx + systemd）

### 4.1 创建运行用户与目录

```bash
sudo useradd -r -s /usr/sbin/nologin mots
sudo mkdir -p /opt/mots-fr/server /opt/mots-fr/dist /opt/mots-fr/deploy /var/lib/mots-fr/media /var/backups/mots-fr
```

### 4.2 同步文件与设置属主

- 代码：`server/` → `/opt/mots-fr/server/`
- 前端构建产物：`client/dist/*` → `/opt/mots-fr/dist/`
- 备份脚本：`deploy/mots-backup.sh` → `/opt/mots-fr/deploy/mots-backup.sh`（保持可执行权限）
- 数据库与媒体：`.build/mots.db` 与 `.build/media/*` → `/var/lib/mots-fr/`（属主设为 `mots:mots`）

```bash
sudo chown -R mots:mots /var/lib/mots-fr
sudo chmod +x /opt/mots-fr/deploy/mots-backup.sh
```

### 4.3 配置 `EnvironmentFile`

创建 `/etc/default/mots-fr`（权限 `0600`，属主 `root:root`），将 `<your-secret-passcode>` 替换为实际访问暗号：

```env
APP_PASSCODE=<your-secret-passcode>
MOTS_DB=/var/lib/mots-fr/mots.db
MOTS_HOST=127.0.0.1
MOTS_PORT=8098
DEV_MODE=0
```

```bash
sudo chown root:root /etc/default/mots-fr
sudo chmod 0600 /etc/default/mots-fr
```

### 4.4 安装并启动 `systemd` 服务

`deploy/mots-fr.service` 使用 `User=mots`、`Group=mots`、`WorkingDirectory=/opt/mots-fr`、`EnvironmentFile=/etc/default/mots-fr`，并配置 `MemoryMax=128M`、`Restart=on-failure`（`RestartSec=3`）以及 `NoNewPrivileges`、`ProtectSystem=strict`、`ProtectHome`、`PrivateTmp` 与 `ReadWritePaths=/var/lib/mots-fr` 安全沙箱：

```bash
sudo cp deploy/mots-fr.service /etc/systemd/system/mots-fr.service
sudo systemctl daemon-reload
sudo systemctl enable --now mots-fr
sudo systemctl status mots-fr
```

### 4.5 配置 Nginx

安装 `deploy/nginx-mots.conf` 并按需修改其中的 `server_name`（默认为 `mots.example.com`）：

```bash
sudo cp deploy/nginx-mots.conf /etc/nginx/sites-available/mots.conf
sudo ln -s /etc/nginx/sites-available/mots.conf /etc/nginx/sites-enabled/mots.conf
sudo nginx -t && sudo systemctl reload nginx
```

关键配置说明：

- **Cloudflare 真实 IP 与限流**：已内置 Cloudflare 官方 IPv4/IPv6 `set_real_ip_from` 与 `real_ip_header CF-Connecting-IP;`（`real_ip_recursive on;`），并在 `/api/` 透传 `X-Real-IP $remote_addr;`，供后端按真实访客 IP 执行登录失败滑动窗口限流（10 分钟 10 次）。
- **Gzip 压缩**：在 `server` 块内开启 `gzip`，覆盖 `application/json`、`text/plain`、`text/css`、`application/javascript`、`text/xml`、`application/xml`。
- **`/media/` 内部鉴权私有缓存**：通过 `internal` 子请求 `/_auth_check` 代理至 `http://127.0.0.1:8098/api/auth/media-check` 完成会话鉴权，使用 `alias /var/lib/mots-fr/media/;` 与 `autoindex off;`，并设置 `add_header Cache-Control "private, max-age=86400";`（**不加 `always`**，确保 `401 / 404 / 416` 不被长缓存，同时保留 Nginx 原生 `ETag`/`304` 与字节范围响应）。
- **静态资源缓存**：`/assets/` 与 `/fonts/` 设置 `public, max-age=31536000, immutable`；`/` 回退 `/index.html` 且设 `no-cache`。

### 4.6 配置每日备份（`mots-progress-v2`）

`deploy/mots-backup.sh` 已升级至 `mots-progress-v2` 格式：使用 `umask 077`、只读连接（`mode=ro`）与 SQLite `backup()` 内存快照，原子写入 `mots-progress-YYYYMMDD.json.gz`，导出 `WordMemory`、`ReviewLog`、`StarBook`、`StudyDaily` 四张表（若旧库尚未建 `StudyDaily` 表，自动兼容导出 `[]`），并清理 30 天前的历史归档（`-mtime +29 -delete`）。

先手动试跑确认权限与输出：

```bash
sudo /opt/mots-fr/deploy/mots-backup.sh
```

随后按需添加定时任务（例如 `/etc/cron.d/mots-fr-backup`，每日 UTC/本地凌晨执行）：

```cron
15 4 * * * root /opt/mots-fr/deploy/mots-backup.sh >/var/log/mots-backup.log 2>&1
```

## 5. VPS 已有部署零手工迁移升级

本次升级**无需手工执行任何 SQL 迁移脚本**（`server/vps_server.py` 启动时会自动建 `StudyDaily` 表与 `ReviewLog_slug_time_idx` 索引，保留原有全部学习进度）。请按以下步骤完成滚动升级：

1. **升级前备份**（旧脚本亦兼容执行）：

   ```bash
   sudo /opt/mots-fr/deploy/mots-backup.sh
   ```

2. **本地构建最新前端**：

   ```bash
   cd client && npm install && npm run build && cd ..
   ```

3. **同步后端代码、前端产物与升级后的备份脚本**（勿覆盖 `/var/lib/mots-fr/mots.db` 与 `/etc/default/mots-fr`）：
   - 将仓库 `server/` 同步至 `/opt/mots-fr/server/`
   - 将 `client/dist/*` 同步至 `/opt/mots-fr/dist/`
   - 将 `deploy/mots-backup.sh` 覆盖至 `/opt/mots-fr/deploy/mots-backup.sh` 并确保有执行权限（`chmod +x`）

4. **重启服务触发自动建表**：

   ```bash
   sudo systemctl restart mots-fr
   sudo systemctl status mots-fr
   ```

   服务启动后会自动幂等创建 `StudyDaily` 表及 `ReviewLog_slug_time_idx`（以及 `BookWord_word_idx`）索引。

5. **升级后验证**：
   - 浏览器硬刷新站点，确认桌面顶栏显示「今日 N」胶囊，点击可打开「学习统计 / 偏好设置」双页签面板并正常渲染 26 周热力图与趋势图。
   - 确认闪卡与例句播音正常、音频缺失/失败时能回退法语 TTS、评分预览符合新词 `10 分钟 / 2 天 / 4 天` 规则。
   - 执行一次新版备份脚本，确认输出文件内 `"format"` 为 `"mots-progress-v2"` 且包含 `"StudyDaily"` 字段：

   ```bash
   sudo /opt/mots-fr/deploy/mots-backup.sh
   sudo zcat "/var/backups/mots-fr/mots-progress-$(date +%Y%m%d).json.gz" | head -c 200
   ```

6. **Nginx 与 systemd 变更检查**：若现网已按本仓库 `deploy/nginx-mots.conf` 和 `deploy/mots-fr.service` 部署，本次升级无需修改或重载 Nginx / systemd 单元。

> 如需回退，只需将 `/opt/mots-fr/server/` 与 `/opt/mots-fr/dist/` 切回上一版本并 `sudo systemctl restart mots-fr`；新增的 `StudyDaily` 表与索引对旧版代码无破坏性影响。

## 6. 备用模板归档说明（`workers/` 未同步）

仓库内以下文件作为早期 Cloudflare Workers + D1 + R2 备用迁移模板保留，**未同步本次升级**（不含 `0002_study_daily.sql`、简化 FSRS 与东八区 `04:00` 换日、窗口函数去重统计、`todayDone` 及专注时长上报）：

- `workers/worker.ts`
- `workers/fsrs.ts`
- `wrangler.jsonc.example`
- `scripts/export_d1_sql.py`

如需将来切换至 Cloudflare 平台，请先参照 [架构与设计说明](architecture.md) 对齐上述数据表与 API 契约后再执行 D1 迁移与部署。
