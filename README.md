# video-trend-collector

YouTube / 抖音 爆款视频采集与趋势看板。

通过 Playwright + Chrome DevTools Protocol 驱动真实浏览器采集公开数据，本地文件存储，内置 Web 看板，可接入 **DeepSeek Harness** 实现 AI 驱动的自动化采集。

> 数据仅存本地（`data/` 已在 `.gitignore`），仓库只含代码。

---

## 目录

- [功能特性](#功能特性)
- [环境要求](#环境要求)
- [部署教程](#部署教程)
- [使用说明](#使用说明)
- [看板](#看板)
- [配置说明](#配置说明)
- [接入 DeepSeek Harness](#接入-deepseek-harness)
- [自动化任务（定时采集）](#自动化任务定时采集)
- [数据采集原理](#数据采集原理)
- [故障排查](#故障排查)
- [隐私与合规](#隐私与合规)

---

## 功能特性

| 能力 | 说明 |
|---|---|
| **多源采集** | YouTube 关键词搜索、YouTube Shorts（hashtag）、抖音搜索 |
| **结构化数据** | 视频 ID、标题、频道、播放量/点赞、发布时间、时长、链接 |
| **自动去重** | 跨轮次 ID 去重，只入库新视频 |
| **Web 看板** | 多数据源切换、搜索、筛选、按播放量/增速排序、导出 CSV |
| **静默运行** | 浏览器窗口移到屏幕外，自动化不抢焦点、不打扰工作 |
| **抗风控** | 随机延时、失败重试、熔断保护、标签页定期重建、断线自愈 |
| **登录墙检测** | 遇验证码/登录墙立即停止并提示，绝不盲目刷新 |
| **AI 可编排** | 可作为 DeepSeek Harness 的自动化任务被调用 |

---

## 环境要求

| 依赖 | 版本 | 说明 |
|---|---|---|
| Node.js | >= 18 | 推荐 20 LTS |
| Chrome | 任意较新版本 | 或 Playwright 自带 Chromium |
| 操作系统 | macOS / Linux | Windows 需调整路径 |

```bash
# 检查环境
node -v          # 应 >= v18
```

---

## 部署教程

### 方式一：一键安装（推荐）

```bash
# 1. 克隆
git clone https://github.com/Ceryuan-3714/youtube-.git
cd youtube-

# 2. 一键安装（自动装依赖 + 检测浏览器 + 建目录）
chmod +x setup.sh
./setup.sh

# 3. 启动浏览器（常驻，供后续采集使用）
node start-browser.cjs

# 4. 跑一次采集
node collect-youtube.mjs

# 5. 启动看板
node dashboard/server.cjs
```

打开 http://127.0.0.1:4366 即可看到数据。

### 方式二：手动安装

```bash
git clone https://github.com/Ceryuan-3714/youtube-.git
cd youtube-

npm install
npx playwright install chromium    # 若系统已有 Chrome 可跳过

mkdir -p data downloads chrome-user-data
```

### 验证部署

```bash
# 浏览器是否启动成功（应返回 Chrome 版本 JSON）
curl -s http://127.0.0.1:9222/json/version

# 看板是否正常（应返回数据数组）
curl -s http://127.0.0.1:4366/api/videos
```

### 开机自启（可选）

**看板自启（macOS）** — 让看板服务常驻：

```bash
cat > ~/Library/LaunchAgents/com.local.video-dashboard.plist << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.local.video-dashboard</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string><string>-lc</string>
    <string>cd "$HOME/youtube-" && node dashboard/server.cjs</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict>
</plist>
PLIST
launchctl load ~/Library/LaunchAgents/com.local.video-dashboard.plist
```

---

## 使用说明

### 常用命令

| 命令 | 作用 |
|---|---|
| `node start-browser.cjs` | 启动常驻浏览器（CDP 9222） |
| `node collect-youtube.mjs` | 按配置采集 YouTube |
| `node collect-youtube.mjs ghost` | 只采单个关键词 |
| `node collect-youtube.mjs --pending` | 只补采失败词 |
| `node collect.mjs` | 采集抖音（需登录） |
| `node find-ghost-shorts.mjs` | 抓取 hashtag Shorts（≤60秒） |
| `node export-youtube-csv.mjs` | 导出 CSV |
| `node dashboard/server.cjs` | 启动看板 |
| `bash run-youtube.sh` | 定时任务入口（采集+导出） |

### 首次登录（仅抖音需要）

YouTube 公开搜索**无需登录**。抖音需要：

```bash
node start-browser.cjs     # 启动后浏览器窗口会出现
# 在窗口中扫码登录抖音，登录态保存在 chrome-user-data/
```

登录态持久化，之后无需重复登录。

---

## 看板

启动后访问 http://127.0.0.1:4366

| 地址 | 数据源 |
|---|---|
| `http://127.0.0.1:4366` | 抖音 |
| `http://127.0.0.1:4366/?source=youtube` | YouTube |
| `http://127.0.0.1:4366/?source=shorts` | Ghost Shorts |

**功能**：统计卡片、标题搜索、关键词筛选、排序（播放量/点赞/增速🔥/时间）、CSV 导出、60 秒自动刷新。

**局域网访问**：默认监听 `0.0.0.0`，同事可用 `http://你的内网IP:4366` 打开。只允许本机访问则设置：

```bash
HOST=127.0.0.1 node dashboard/server.cjs
```

---

## 配置说明

### YouTube：`config-youtube.json`

```json
{
  "topN": 30,
  "keywords": [
    { "term": "ghost", "order": "date", "maxAgeDays": 30 },
    { "term": "ghost caught on camera", "order": "date", "maxAgeDays": 30 }
  ]
}
```

| 字段 | 说明 |
|---|---|
| `topN` | 每个关键词最多采集条数 |
| `term` | 搜索关键词 |
| `order` | `"date"` 按上传日期排序（找最新内容） |
| `maxAgeDays` | 只保留最近 N 天发布的内容 |

### 抖音：`config.json`

```json
{
  "topN": 25,
  "keywords": [
    { "term": "AI视频生成", "order": 1, "maxAgeDays": 7 }
  ]
}
```

> ⚠️ 抖音**不要用** `publish_time` 参数（会导致页面渲染失败），用 `maxAgeDays` 在采集端过滤。

---

## 接入 DeepSeek Harness

本项目可作为 **DeepSeek Harness（DSH）** 的自动化任务被执行——由 AI 负责判断、排错、汇报，脚本负责实际采集。

### 整体架构

```
┌─────────────────────────────────────────────┐
│  DeepSeek Harness（AI 调度层）               │
│  ├─ 定时提醒（schedule）                     │
│  ├─ 执行 shell 命令                          │
│  └─ 分析日志、汇报结果、处理异常              │
└──────────────────┬──────────────────────────┘
                   │ 调用
                   ▼
┌─────────────────────────────────────────────┐
│  采集脚本层                                  │
│  collect-youtube.mjs / collect.mjs          │
│  └─ Playwright → CDP 9222 → 浏览器           │
└──────────────────┬──────────────────────────┘
                   │ 写入
                   ▼
              data/*.jsonl  →  看板读取
```

### 第一步：让 DSH 认识这个项目

在 DSH 会话中，把**项目路径**告诉 AI，或让 AI 自行读取。推荐先让 AI 读 `README.md` 和 `config-youtube.json` 了解结构：

```
请阅读 /path/to/youtube-/README.md 和 config-youtube.json，
了解这个采集项目的使用方式
```

### 第二步：给 AI 一份任务说明

在 DSH 中创建自动化任务时，**prompt 要写清楚完整执行链路**（AI 每次都是全新上下文，必须自包含）：

```
【YouTube 爆款采集·每日任务】

1) 检查浏览器 CDP：
   curl http://127.0.0.1:9222/json/version
   若离线，用后台任务启动浏览器：
   node "/path/to/youtube-/start-browser.cjs"
   等待 CDP 就绪（轮询该接口直到返回 JSON）

2) 执行采集：
   cd "/path/to/youtube-" && bash run-youtube.sh

3) 读取结果并汇报：
   - 采集日志：data/youtube-collect.log（看末尾 "本轮新增 N 条"）
   - 数据文件：data/youtube.jsonl
   - 汇报：本轮新增条数 + 播放量 Top 3 视频

4) 异常处理：
   - 日志出现 "需要登录" / "触发反爬验证" → 立即停止，提醒用户手动处理
   - 日志出现 "熔断" → 停止，说明失败率过高，建议 15-30 分钟后重试

5) 约束：
   - 数据只存本地，不要 push 到远程仓库
   - 不做视频下载
```

### 第三步：让 AI 知道怎么"收集视频数据"

核心逻辑（AI 不需要重新发明，只需调用现成脚本）：

| 目标 | 做法 |
|---|---|
| 采常规视频 | 改 `config-youtube.json` 的 `keywords` → 跑 `collect-youtube.mjs` |
| 采短视频 | 跑 `find-ghost-shorts.mjs --tags 标签1,标签2` |
| 采抖音 | 需先登录 → 跑 `collect.mjs` |
| 加新关键词 | 编辑配置文件的 `keywords` 数组，加 `{ "term": "xxx", "order": "date", "maxAgeDays": 30 }` |

### 第四步：验证 AI 能驱动

在 DSH 里发一句话测试：

```
运行 youtube- 项目的采集，完成后告诉我新增了多少条
```

AI 应自动完成：检查环境 → 启动浏览器 → 执行采集 → 读日志 → 汇报。

---

## 自动化任务（定时采集）

### 方式一：DSH 定时任务（推荐，AI 全程托管）

在 DSH 中使用定时任务能力，设置每天固定时间触发，prompt 直接使用上面的[任务说明](#第二步给-ai-一份任务说明)。

**优点**：AI 能看日志、判断异常、处理失败重试、向你汇报。

### 方式二：系统 cron（macOS/Linux）

```bash
crontab -e
```

添加（每天 10:00）：

```cron
0 10 * * * cd /path/to/youtube- && /bin/bash run-youtube.sh >> /tmp/yt-cron.log 2>&1
```

**注意**：cron 的 `PATH` 很干净，`run-youtube.sh` 已内置 node 自动定位，无需额外配置。

### 方式三：launchd（macOS）

```bash
cp com.local.douyin-hot-collector.plist ~/Library/LaunchAgents/
# 编辑其中路径为你的项目绝对路径
launchctl load ~/Library/LaunchAgents/com.local.douyin-hot-collector.plist
```

### 定时任务必须满足的前提

| 条件 | 说明 |
|---|---|
| 浏览器在运行 | `run-youtube.sh` 会自动尝试启动，但首次登录场景需手动 |
| 电脑未休眠 | 休眠时 cron/launchd 不触发 |
| 看板独立运行 | 采集与看板解耦，看板停了数据照样会采集入库 |

---

## 数据采集原理

### 为什么用"浏览器"而不是直接调 API

| 平台 | 障碍 | 本项目方案 |
|---|---|---|
| YouTube | 无公开搜索 API（有配额和 Key 限制） | 解析页面内嵌 `ytInitialData` JSON |
| 抖音 | API 有 `a_bogus`/`X-Bogus` 签名 + 设备指纹 | 真实浏览器渲染 + 点击卡片取 `modal_id` |

让真实浏览器自己去算签名、带 Cookie，我们只负责读取结果——稳定且不需要逆向算法。

### YouTube 采集流程

```
打开 https://www.youtube.com/results?search_query=ghost&sp=CAI%3D
    ↓ （sp=CAI%3D 表示按上传日期排序）
等待 ytInitialData 加载
    ↓
递归遍历 ytInitialData 找 videoRenderer
    ↓
提取 videoId / title / viewCountText / publishedTimeText / lengthText
    ↓
按 maxAgeDays 过滤 → 去重 → 写入 data/youtube.jsonl
```

### YouTube Shorts 采集流程

Shorts 列表页（`youtube.com/hashtag/ghost/shorts`）自带播放量，**无需逐条打开视频页**（避免触发验证）：

```
打开 https://www.youtube.com/hashtag/{tag}/shorts
    ↓
遍历 shortsLockupViewModel
    ↓
id ← entityId 去掉 "shorts-shelf-item-" 前缀
播放量 ← overlayMetadata.secondRow.metadataParts[].text.content
    ↓
过滤（播放量 > 阈值）→ 写入 data/ghost-shorts.jsonl
```

### 抖音采集流程

```
打开 https://www.douyin.com/search/{关键词}?type=general&order=1
    ↓
轮询等待虚拟列表渲染（文本长度 > 800）
    ↓
页面内去重 + 打 data-collector-idx 标记
    ↓
逐个点击卡片 → 从 URL 提取 modal_id → 得到视频 ID
    ↓
写入 data/videos.jsonl
```

### 稳定性机制

| 机制 | 作用 |
|---|---|
| 随机延时 5-10s | 模拟真人节奏，降低风控触发 |
| 3 次重试 | 换新标签页 + 指数退避 |
| 熔断（失败率 >40%） | 主动停止，避免加重封禁 |
| 每 5 词重建标签页 | 防止长时间复用导致渲染崩溃 |
| `ensurePage()` 自愈 | 断线自动重连 CDP |
| 登录墙检测 | 发现即停止，不盲目刷新 |

---

## 故障排查

| 现象 | 原因 | 解决 |
|---|---|---|
| `connectOverCDP ECONNREFUSED` | 浏览器未启动 | `node start-browser.cjs` |
| `Target page closed` | 标签页崩溃 | 已内置自愈；提高重建频率 |
| 结果全部"未渲染" | 风控限流 | 等 15-30 分钟，或降低频率 |
| `需要登录` | 登录态失效 | 启动浏览器手动登录 |
| 看板打不开 | 服务未启动 | `node dashboard/server.cjs` |
| `node: command not found` | cron 环境 PATH 问题 | 用 `run-youtube.sh`（已内置定位） |
| 窗口跑到前台 | Chrome 恢复上次窗口位置 | 已内置 CDP 强制移屏 |

查看日志：

```bash
tail -50 data/youtube-collect.log      # 采集日志
tail -20 data/dashboard.log            # 看板日志
```

---

## 隐私与合规

- 仅采集**公开可见**页面数据，不获取任何私密内容
- **登录态**（`chrome-user-data/`）与**采集数据**（`data/`）已加入 `.gitignore`，永不入库
- 采集频率已限速，请遵守目标平台的使用条款
- 数据仅供个人研究/分析，注意内容版权
- 本项目默认**不上传数据到任何服务器**，所有数据留在本地

---

## License

MIT
