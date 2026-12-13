// 启动常驻浏览器（CDP 9222，登录态存 chrome-user-data/）
// 关键参数说明（避免自动化时窗口抢最前台）：
//   --window-position=-2400,-2400  窗口移到屏幕外
//   --no-startup-window            静默启动
//   --disable-backgrounding-occluded-windows / --disable-renderer-backgrounding
//   --disable-features=...         阻止窗口被激活到前台
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');

const DIR = __dirname;
const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...(() => {
    const base = path.join(process.env.HOME || '', 'Library/Caches/ms-playwright');
    try {
      return fs.readdirSync(base)
        .filter(d => d.startsWith('chromium-'))
        .map(d => path.join(base, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'));
    } catch { return []; }
  })(),
];
const CHROME = process.env.CHROME_PATH || CANDIDATES.find(p => fs.existsSync(p));
if (!CHROME) { console.error('未找到 Chrome'); process.exit(1); }

function cdpAlive() {
  return new Promise(resolve => {
    http.get('http://127.0.0.1:9222/json/version', res => { res.resume(); resolve(true); })
      .on('error', () => resolve(false));
  });
}

(async () => {
  if (await cdpAlive()) { console.log('浏览器已在运行 (9222)'); return; }

  const args = [
    '--remote-debugging-port=9222',
    `--user-data-dir=${path.join(DIR, 'chrome-user-data')}`,

    // ---- 不抢焦点 / 后台运行相关 ----
    '--window-position=-2400,-2400',        // 窗口移到屏幕外
    '--window-size=1280,800',
    '--no-startup-window',                   // 启动时不弹主窗口
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-ipc-flooding-protection',
    '--no-focus-on-navigate',                // 导航不抢焦点

    // ---- 环境兼容 ----
    '--disable-blink-features=AutomationControlled',
    '--no-first-run',
    '--no-default-browser-check',
    '--no-sandbox',
    '--use-mock-keychain',                   // 不碰系统钥匙串
    '--password-store=basic',

    'https://www.youtube.com',
  ];

  const child = spawn(CHROME, args, { detached: true, stdio: 'ignore' });
  child.unref();

  for (let i = 0; i < 30; i++) {
    await new Promise(r => setTimeout(r, 1000));
    if (await cdpAlive()) {
      // 启动后强制把窗口推到屏幕外（Chrome 会恢复上次窗口位置）
      try {
        const { chromium } = require('playwright');
        const b = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 60000 });
        const ctx = b.contexts()[0];
        const page = ctx.pages()[0] || await ctx.newPage();
        const session = await ctx.newCDPSession(page);
        const { windowId } = await session.send('Browser.getWindowForTarget');
        await session.send('Browser.setWindowBounds', {
          windowId,
          bounds: { left: -5000, top: -5000, width: 1280, height: 800, windowState: 'normal' },
        });
        await b.close();
        console.log('✅ 浏览器已启动（窗口已移到屏幕外），CDP 就绪');
      } catch (e) {
        console.log('✅ 浏览器已启动，CDP 就绪（窗口位置修正失败，不影响采集）');
      }
      return;
    }
  }
  console.error('启动超时');
  process.exit(1);
})();
