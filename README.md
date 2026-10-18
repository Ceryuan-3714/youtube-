# 抖音爆款收集器（libTV）

类似 AppGrowing 的定时爆款素材收集：基于 Playwright CDP 操控常驻 Chromium，
定时搜索抖音关键词，采集视频链接、标题、点赞数，去重后存 JSONL + CSV。

## 文件说明
- `start-browser.cjs` — 启动常驻浏览器（CDP 9222），登录态存 `chrome-user-data/`
- `collect.mjs` — 采集脚本（搜索 → 卡片解析 → 点击取视频ID → 去重入库）
- `export-csv.mjs` — JSONL → CSV（按点赞倒序）
- `run-daily.sh` — 每日采集入口（采集 + 导出，日志写 `data/collect.log`）
- `config.json` — 关键词列表、每词采集条数
- `data/videos.jsonl` / `data/videos.csv` — 数据

## 日常使用
```bash
# 1. 打开浏览器（首次需扫码登录抖音；之后登录态一直保留）
node start-browser.cjs

# 2. 手动采集一次
./run-daily.sh

# 3. 看数据
open data/videos.csv
```

## 设置每天自动采集（每天 10:00）
```bash
cp com.local.douyin-hot-collector.plist ~/Library/LaunchAgents/
launchctl load ~/Library/LaunchAgents/com.local.douyin-hot-collector.plist
```
> 注意：launchd 定时只跑采集（需要浏览器已在运行）。建议浏览器开机自启，
> 或把「浏览器 + 采集」都交给 launchd（把 RunAtLoad 打开亦可手动测试）。

## 注意事项
- 遇到验证码：collect.mjs 会暂停最多 3 分钟等人工在浏览器窗口里通过验证
- 不要 pkill 浏览器进程，否则登录态丢失
- 加关键词：编辑 config.json 的 keywords 数组即可
