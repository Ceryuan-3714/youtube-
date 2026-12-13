#!/bin/bash
# YouTube 每日采集入口（不依赖硬编码路径，自动定位 node）
DIR="$(cd "$(dirname "$0")" && pwd)"
LOG="$DIR/data/youtube-collect.log"
mkdir -p "$DIR/data"

echo "===== $(date '+%F %T') 开始 YouTube 采集 =====" >> "$LOG"

# 自动定位 node（支持 nvm / homebrew / 系统安装）
NODE_BIN="$(command -v node || true)"
for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.nvm/versions/node/"*/bin/node; do
  [ -z "$NODE_BIN" ] && [ -x "$c" ] && NODE_BIN="$c"
done
if [ -z "$NODE_BIN" ]; then
  echo "❌ 未找到 node，请先安装 Node.js >= 18" >> "$LOG"
  exit 1
fi
echo "使用 node: $NODE_BIN" >> "$LOG"

if ! curl -s --max-time 3 http://127.0.0.1:9222/json/version >/dev/null 2>&1; then
  echo "浏览器(9222)未运行，尝试启动…" >> "$LOG"
  "$NODE_BIN" "$DIR/start-browser.cjs" >> "$LOG" 2>&1
  sleep 3
fi

cd "$DIR" && "$NODE_BIN" collect-youtube.mjs >> "$LOG" 2>&1
"$NODE_BIN" export-youtube-csv.mjs >> "$LOG" 2>&1
echo "===== 完成 =====" >> "$LOG"
