#!/bin/bash
# 每日采集入口（launchd / 手动均可）：采集 → 导出 CSV
DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="$DIR/data/collect.log"
mkdir -p "$DIR/data"

echo "===== $(date '+%F %T') 开始采集 =====" >> "$LOG"

if ! curl -s --max-time 3 http://127.0.0.1:9222/json/version >/dev/null 2>&1; then
  echo "⚠️ 浏览器(9222)未运行，本轮跳过。请先执行 node start-browser.cjs" >> "$LOG"
  exit 1
fi

cd "$DIR" && node collect.mjs >> "$LOG" 2>&1
node export-csv.mjs >> "$LOG" 2>&1
echo "===== 完成 =====" >> "$LOG"
