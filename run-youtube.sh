#!/bin/bash
# YouTube 每日采集入口
DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="$DIR/data/youtube-collect.log"
mkdir -p "$DIR/data"

echo "===== $(date '+%F %T') 开始 YouTube 采集 =====" >> "$LOG"

if ! curl -s --max-time 3 http://127.0.0.1:9222/json/version >/dev/null 2>&1; then
  echo "⚠️ 浏览器(9222)未运行，本轮跳过。" >> "$LOG"
  exit 1
fi

cd "$DIR" && /usr/local/bin/node collect-youtube.mjs >> "$LOG" 2>&1
/usr/local/bin/node export-youtube-csv.mjs >> "$LOG" 2>&1
echo "===== 完成 =====" >> "$LOG"
