#!/bin/bash
# 一键安装：检测 Node → 安装依赖 → 安装浏览器 → 初始化目录
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

echo "======================================"
echo " 视频爆款采集系统 · 一键安装"
echo "======================================"
echo

# 1. 检查 Node
NODE_BIN="$(command -v node || true)"
if [ -z "$NODE_BIN" ]; then
  for c in /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.nvm/versions/node/"*/bin/node; do
    [ -z "$NODE_BIN" ] && [ -x "$c" ] && NODE_BIN="$c"
  done
fi
if [ -z "$NODE_BIN" ]; then
  echo "❌ 未找到 Node.js"
  echo "   macOS:  brew install node"
  echo "   其他:   https://nodejs.org 下载 LTS 版本"
  exit 1
fi
echo "✅ Node.js: $($NODE_BIN -v)  ($NODE_BIN)"

# 2. 安装依赖
echo
echo "▶ 安装 npm 依赖…"
"$NODE_BIN" "$(dirname "$NODE_BIN")/npm" install --no-audit --no-fund 2>/dev/null \
  || npm install --no-audit --no-fund

# 3. 安装 Playwright 浏览器（可选，系统已有 Chrome 可跳过）
echo
echo "▶ 检查浏览器…"
CHROME_OK=0
for c in "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
         "/usr/bin/google-chrome" "/usr/bin/chromium" "/usr/bin/chromium-browser"; do
  [ -x "$c" ] && CHROME_OK=1 && echo "✅ 检测到浏览器: $c"
done
if [ "$CHROME_OK" = "0" ]; then
  echo "未检测到系统浏览器，安装 Playwright Chromium…"
  npx playwright install chromium
fi

# 4. 初始化目录
mkdir -p data downloads chrome-user-data
echo
echo "✅ 目录就绪: data/  downloads/  chrome-user-data/"
echo
echo "======================================"
echo " 安装完成！下一步："
echo "   1) ./start-browser.cjs    启动浏览器（首次登录用）"
echo "   2) node collect-youtube.mjs   跑一次采集"
echo "   3) node dashboard/server.cjs  启动看板"
echo "======================================"
