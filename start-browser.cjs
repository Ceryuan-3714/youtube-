// 启动常驻浏览器（CDP 9222，登录态存 chrome-user-data/）
// 注意：请在终端手动执行 ./start-browser.sh，浏览器需要 GUI 窗口用于扫码/过验证码
const { execSync, spawn } = require('child_process');
const path = require('path');
const http = require('http');

const DIR = __dirname;
const CHROME = process.env.CHROME_PATH || execSync(
  `ls -d "$HOME/Library/Caches/ms-playwright/"chromium-*/chrome-mac*/"Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" 2>/dev/null | tail -1`,
  { encoding: 'utf-8' }
).trim();

if (!CHROME) { console.error('未找到 Playwright Chromium，请先 npm i -D playwright && npx playwright install chromium'); process.exit(1); }

function cdpAlive() {
  return new Promise(resolve => {
    http.get('http://127.0.0.1:9222/json/version', res => { res.resume(); resolve(true); })
      .on('error', () => resolve(false));
  });
}

(async () => {
  if (await cdpAlive()) { console.log('浏览器已在运行 (9222)'); return; }
  const child = spawn(CHROME, [
    '--remote-debugging-port=9222',
    `--user-data-dir=${path.join(DIR, 'chrome-user-data')}`,
    '--disable-blink-features=AutomationControlled',
    '--no-first-run', '--no-default-browser-check',
    'https://www.douyin.com',
  ], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 1000));
    if (await cdpAlive()) { console.log('✅ Chromium 已启动，CDP 就绪。首次使用请扫码登录抖音。'); return; }
  }
  console.error('启动超时');
  process.exit(1);
})();
