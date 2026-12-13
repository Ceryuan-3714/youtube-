// 找 ghost 相关、≤60秒、播放量 > 阈值的 YouTube Shorts
// 数据源：hashtag 的 shorts 列表页（自带播放量，无需逐条打开视频页）
// 用法：node find-ghost-shorts.mjs [--minViews 10000] [--tags ghost,ghoststories]
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { quietConnect } from './quiet-page.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(DIR, 'data');
fs.mkdirSync(DATA, { recursive: true });

const args = process.argv.slice(2);
const getArg = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const MIN_VIEWS = parseInt(getArg('--minViews', '10000'), 10);
const TAGS = (getArg('--tags', 'ghost,ghoststories,ghostedit,ghosttok,ghostvideo')).split(',');
const SCROLLS = parseInt(getArg('--scrolls', '12'), 10);

const jsonlPath = path.join(DATA, 'ghost-shorts.jsonl');
const outCsv = path.join(DATA, 'ghost-shorts.csv');

const known = new Map();
if (fs.existsSync(jsonlPath)) {
  for (const line of fs.readFileSync(jsonlPath, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { const r = JSON.parse(line); known.set(r.id, r); } catch {}
  }
}

function parseViews(s) {
  if (!s) return 0;
  const t = String(s).replace(/,/g, '');
  const m = t.match(/([\d.]+)\s*([KMB万亿千])?\s*(?:次观看|views?|观看)/i);
  if (!m) {
    const n = t.match(/([\d.]+)/);
    return n ? Math.round(parseFloat(n[1])) : 0;
  }
  const num = parseFloat(m[1]);
  const mult = { K: 1e3, M: 1e6, B: 1e9, '万': 1e4, '亿': 1e8, '千': 1e3 }[(m[2] || '').toUpperCase()] || 1;
  return isFinite(num) ? Math.round(num * mult) : 0;
}

let browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
await quietConnect(browser);   // 窗口推到屏幕外，不抢前台
let ctx = browser.contexts()[0];
let page = ctx.pages()[0] || await ctx.newPage();

async function ensurePage() {
  try { if (page && !page.isClosed()) { await page.evaluate(() => 1); return; } } catch {}
  try { await browser.close(); } catch {}
  browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
  await quietConnect(browser);
  ctx = browser.contexts()[0];
  page = ctx.pages()[0] || await ctx.newPage();
}

const found = new Map();

for (const tag of TAGS) {
  const url = 'https://www.youtube.com/hashtag/' + encodeURIComponent(tag) + '/shorts';
  console.log('\n▶ 抓取 #' + tag);
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    for (let i = 0; i < SCROLLS; i++) {
      await page.mouse.wheel(0, 2500);
      await page.waitForTimeout(1200);
    }
    const items = await page.evaluate(() => {
      const out = []; const seen = new Set();
      const walk = (o, d) => {
        if (!o || typeof o !== 'object' || d > 55) return;
        if (o.shortsLockupViewModel) {
          const v = o.shortsLockupViewModel;
          const id = (v.entityId || '').replace('shorts-shelf-item-', '')
            || v.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId;
          if (id && id.length === 11 && !seen.has(id)) {
            seen.add(id);
            let views = '';
            const parts = v.overlayMetadata?.secondRow?.metadataParts || [];
            for (const p of parts) {
              const txt = p?.text?.content || '';
              if (/观看|views?/i.test(txt)) views = txt;
            }
            const acc = v.accessibilityText || '';
            const title = acc.split(',')[0] || '';
            out.push({ id, viewsText: views, title });
          }
        }
        for (const k in o) { try { walk(o[k], d + 1); } catch {} }
      };
      walk(window.ytInitialData, 0);
      return out;
    });
    console.log('  #' + tag + ': 拿到 ' + items.length + ' 条');
    let hit = 0;
    for (const it of items) {
      if (known.has(it.id) || found.has(it.id)) continue;
      const views = parseViews(it.viewsText);
      if (!views || views < MIN_VIEWS) continue;
      found.set(it.id, {
        id: it.id,
        title: (it.title || '').substring(0, 200),
        views,
        viewsText: it.viewsText,
        duration: '<60s',
        isShorts: true,
        tag,
        url: 'https://www.youtube.com/shorts/' + it.id,
        collectedAt: new Date().toISOString(),
      });
      hit++;
      console.log('  ✅ ' + views.toLocaleString() + ' 播放 | ' + (it.title || '').substring(0, 55));
    }
    console.log('  #' + tag + ': 新增达标 ' + hit + ' 条');
  } catch (e) {
    console.log('  #' + tag + ': 失败 ' + String(e.message || e).substring(0, 60));
    try { await ensurePage(); } catch {}
  }
  await new Promise(r => setTimeout(r, 3000 + Math.random() * 3000));
}

try { await browser.close(); } catch {}

const results = [...found.values()].sort((a, b) => b.views - a.views);
if (results.length) {
  fs.appendFileSync(jsonlPath, results.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}

const allRows = fs.existsSync(jsonlPath)
  ? fs.readFileSync(jsonlPath, 'utf-8').split('\n').filter(Boolean)
      .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
      .sort((a, b) => (b.views ?? 0) - (a.views ?? 0))
  : [];
const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const csv = ['视频ID,标题,播放量,时长,链接,标签']
  .concat(allRows.map(r => [r.id, r.title, r.views, r.duration, r.url, r.tag].map(esc).join(',')))
  .join('\n');
fs.writeFileSync(outCsv, '\ufeff' + csv, 'utf-8');

console.log('\n✅ 本轮新增 ' + results.length + ' 条，累计 ' + allRows.length + ' 条');
console.log('📄 data/ghost-shorts.jsonl / data/ghost-shorts.csv');
