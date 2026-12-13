// YouTube 爆款收集器 — 关键词搜索 → ytInitialData 结构化提取
// 独立存储：data/youtube.jsonl（不碰抖音的 data/videos.jsonl）
// 用法：
//   node collect-youtube.mjs                → 跑 config-youtube.json 全部关键词
//   node collect-youtube.mjs ghost          → 只跑指定词
//   node collect-youtube.mjs --pending      → 只补采今日失败词
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { quietConnect } from './quiet-page.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(DIR, 'data');
fs.mkdirSync(DATA, { recursive: true });

const CONFIG_PATH = path.join(DIR, 'config-youtube.json');
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
const today = new Date().toISOString().slice(0, 10);
const TOP_N = config.topN ?? 30;

const jsonlPath = path.join(DATA, 'youtube.jsonl');
const pendingPath = path.join(DATA, 'youtube-pending.json');

// ---- 关键词参数 ----
let keywords;
if (process.argv[2] === '--pending') {
  let pending = [];
  try { pending = JSON.parse(fs.readFileSync(pendingPath, 'utf-8')); } catch {}
  keywords = pending.filter(p => p.date === today).map(p => p.config ?? { term: p.term });
  console.log(`⏳ 补采模式：今日待补 ${keywords.length} 个词:`, keywords.map(k => k.term).join(', ') || '(无)');
  if (!keywords.length) process.exit(0);
} else {
  keywords = process.argv[2] ? [{ term: process.argv[2] }] : config.keywords;
}
const kwList = keywords.map(k => (typeof k === 'string' ? { term: k } : k));

// ---- 历史去重 ----
const seen = new Map();
const knownIds = new Set();
if (fs.existsSync(jsonlPath)) {
  for (const line of fs.readFileSync(jsonlPath, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { knownIds.add(JSON.parse(line).id); } catch {}
  }
}

// ---- 待补采清单 ----
let pending = [];
try { pending = JSON.parse(fs.readFileSync(pendingPath, 'utf-8')).filter(p => p.date === today); } catch {}
const savePending = () => fs.writeFileSync(pendingPath, JSON.stringify(pending, null, 2));

// ---- 数字解析：支持 "566,450,665" / "1.2万" / "1.2M" / "K" ----
function parseCount(s) {
  if (!s) return null;
  const t = String(s).replace(/[^\d.,KMB万千亿]/gi, '');
  if (!t) return null;
  const m = t.match(/^([\d.,]+)\s*([KMB万亿千]?)$/i);
  if (!m) { const n = t.replace(/[^\d]/g, ''); return n ? parseInt(n, 10) : null; }
  const num = parseFloat(m[1].replace(/,/g, ''));
  if (!isFinite(num)) return null;
  const unit = (m[2] || '').toUpperCase();
  const mult = { 'K': 1e3, 'M': 1e6, 'B': 1e9, '万': 1e4, '亿': 1e8, '千': 1e3 }[unit] || 1;
  return Math.round(num * mult);
}

// ---- 相对发布时间 → YYYY-MM-DD ----
function parsePublishDate(text) {
  if (!text) return null;
  const now = Date.now();
  const s = String(text);
  const zh = [/(\d+)\s*天前/, /(\d+)\s*小时前/, /(\d+)\s*周前/, /(\d+)\s*个月前/, /(\d+)\s*年前/];
  if (/刚刚|just now/i.test(s)) return new Date(now).toISOString().slice(0, 10);
  if (/昨天|yesterday/i.test(s)) return new Date(now - 864e5).toISOString().slice(0, 10);
  let m;
  if ((m = s.match(/(\d+)\s*秒前/))) return new Date(now).toISOString().slice(0, 10);
  if ((m = s.match(/(\d+)\s*分钟前|(\d+)\s*minutes? ago/i))) return new Date(now).toISOString().slice(0, 10);
  if ((m = s.match(/(\d+)\s*小时前|(\d+)\s*hours? ago/i))) {
    const h = +(m[1] || m[2]); return new Date(now - h * 36e5).toISOString().slice(0, 10);
  }
  if ((m = s.match(/(\d+)\s*天前|(\d+)\s*days? ago/i))) {
    const d = +(m[1] || m[2]); return new Date(now - d * 864e5).toISOString().slice(0, 10);
  }
  if ((m = s.match(/(\d+)\s*周前|(\d+)\s*weeks? ago/i))) {
    const w = +(m[1] || m[2]); return new Date(now - w * 7 * 864e5).toISOString().slice(0, 10);
  }
  if ((m = s.match(/(\d+)\s*个月前|(\d+)\s*months? ago/i))) {
    const mo = +(m[1] || m[2]); return new Date(now - mo * 30 * 864e5).toISOString().slice(0, 10);
  }
  if ((m = s.match(/(\d+)\s*年前|(\d+)\s*years? ago/i))) {
    const y = +(m[1] || m[2]); return new Date(now - y * 365 * 864e5).toISOString().slice(0, 10);
  }
  return null;
}

// ---- 浏览器 ----
let browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
await quietConnect(browser);
let ctx = browser.contexts()[0];
let page = ctx.pages()[0] || await ctx.newPage();

async function ensurePage() {
  try {
    if (page && !page.isClosed()) { await page.evaluate(() => 1); return; }
  } catch {}
  try { await browser.close(); } catch {}
  browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
  await quietConnect(browser);
  ctx = browser.contexts()[0];
  page = ctx.pages()[0] || await ctx.newPage();
}

// YouTube 反爬特征
async function checkBlock() {
  try {
    return await page.evaluate(() => {
      const t = (document.body && document.body.innerText) || '';
      if (/unusual traffic|not a robot|detected unusual|confirm you.re not a robot/i.test(t)) return 'BLOCKED';
      if (/Sign in to confirm|请登录|登录以确认/.test(t) && t.length < 1200) return 'LOGIN';
      return null;
    });
  } catch { return null; }
}

async function loadSearch(kw) {
  const params = new URLSearchParams({ search_query: kw.term });
  // sp=CAI%3D 表示按上传日期排序
  if (kw.order === 'date') params.set('sp', 'CAI%3D');
  const url = 'https://www.youtube.com/results?' + params;

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) {
      console.log(`  ↻ 第 ${attempt} 次重试（新标签页，退避 ${attempt * 5}s）`);
      await page.waitForTimeout(attempt * 5000).catch(() => {});
      const old = page;
      try { page = await ctx.newPage(); } catch { await ensurePage(); }
      try { await old.close(); } catch {}
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    // 轮询等待 ytInitialData 就绪
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(2000);
      const blocked = await checkBlock();
      if (blocked) return blocked;                       // 🛑 立即返回
      const ready = await page.evaluate(() => !!(window.ytInitialData && document.querySelector('ytd-video-renderer, ytd-rich-item-renderer')));
      if (ready) return true;
    }
  }
  return false;
}

// 提取当前页面的视频列表
async function extractVideos() {
  return page.evaluate(() => {
    const out = [];
    const walk = (o, depth) => {
      if (!o || typeof o !== 'object' || depth > 40) return;
      const v = o.videoRenderer;
      if (v && v.videoId) {
        out.push({
          id: v.videoId,
          title: (v.title?.runs || []).map(r => r.text).join('') || v.title?.simpleText || '',
          channel: (v.ownerText?.runs || [])[0]?.text || (v.longBylineText?.runs || [])[0]?.text || '',
          views: v.viewCountText?.simpleText || (v.viewCountText?.runs || []).map(r => r.text).join('') || '',
          published: v.publishedTimeText?.simpleText || '',
          length: v.lengthText?.simpleText || '',
        });
      }
      for (const k in o) { try { walk(o[k], depth + 1); } catch {} }
    };
    walk(window.ytInitialData, 0);
    return out;
  });
}

// ---- 主循环 ----
let collected = 0, failCount = 0, successCount = 0;

for (let kwIdx = 0; kwIdx < kwList.length; kwIdx++) {
  const kw = kwList[kwIdx];
  if (kwIdx > 0) {
    const gap = 5000 + Math.floor(Math.random() * 5000); // 5-10s，YouTube 风控宽松
    console.log(`  ⏸ 间隔 ${(gap / 1000).toFixed(1)}s`);
    await new Promise(r => setTimeout(r, gap));
    if (kwIdx % 5 === 0) {
      try {
        const oldPage = page;
        page = await ctx.newPage();
        await oldPage.close();
        console.log('  ♻️ 已重建标签页');
      } catch (e) {
        console.log('  ♻️ 重建失败，走自愈:', String(e.message || e).substring(0, 40));
        try { await ensurePage(); } catch {}
      }
    }
  }

  console.log('▶ 搜索:', kw.term, kw.order === 'date' ? '(按上传日期)' : '');
  let ok = false;
  try {
    await ensurePage();
    ok = await loadSearch(kw);
    if (ok === 'BLOCKED' || ok === 'LOGIN') {
      const rest = kwList.slice(kwIdx);
      for (const k of rest) {
        if (!pending.some(p => p.term === k.term)) pending.push({ term: k.term, date: today, config: k });
      }
      savePending();
      try { await browser.close(); } catch {}
      console.log(`\n🛑 ${ok === 'BLOCKED' ? 'YouTube 触发反爬验证' : '需要登录'}，已立即停止采集。`);
      console.log(`未完成的词已记入待补采清单: ${rest.map(k => k.term).join(', ')}`);
      console.log('👉 请在浏览器窗口手动通过验证后告诉我。');
      process.exit(2);
    }
    if (!ok) console.log('  ⚠️ 结果未渲染，跳过');
  } catch (e) {
    console.log(`  ⚠️ 该词采集出错(${String(e.message || e).substring(0, 60)})，自愈后继续`);
    try { await ensurePage(); } catch {}
  }

  if (!ok) {
    if (!pending.some(p => p.term === kw.term)) pending.push({ term: kw.term, date: today, config: kw });
    savePending();
    failCount++;
    if (kwIdx >= 2 && failCount / (kwIdx + 1) > 0.4) {
      try { await browser.close(); } catch {}
      console.log(`\n🛑 熔断：${failCount}/${kwIdx + 1} 个词失败，已停止。剩余词已记入待补采。`);
      process.exit(3);
    }
    continue;
  }
  successCount++;
  pending = pending.filter(p => p.term !== kw.term);
  savePending();

  // 滚动加载更多
  try {
    for (let s = 0; s < 3; s++) {
      await page.mouse.wheel(0, 2000);
      await page.waitForTimeout(1500);
    }
  } catch {}

  let list = [];
  try { list = await extractVideos(); } catch (e) {
    console.log('  ⚠️ 提取失败:', String(e.message || e).substring(0, 50));
  }
  console.log(`  📋 提取到 ${list.length} 个视频`);

  for (const v of list) {
    if (collected >= TOP_N) break;
    if (!v.id || knownIds.has(v.id) || seen.has(v.id)) continue;

    const publishedAt = parsePublishDate(v.published);
    // maxAgeDays 过滤
    if (kw.maxAgeDays && publishedAt) {
      const age = (Date.now() - new Date(publishedAt)) / 864e5;
      if (age > kw.maxAgeDays) continue;
    }

    const rec = {
      id: v.id,
      keyword: kw.term,
      title: (v.title || '').substring(0, 200),
      channel: v.channel || '',
      views: parseCount(v.views),
      duration: v.length || '',
      publishedText: v.published || '',
      publishedAt,
      url: 'https://www.youtube.com/watch?v=' + v.id,
      collectedAt: new Date().toISOString(),
    };
    seen.set(v.id, rec);
    collected++;
    console.log(`  ${collected}. [${v.id}] ${rec.views ?? '?'} 播放 ${rec.duration} ${rec.publishedText} | ${rec.title.substring(0, 45)}`);
  }
}

try { await browser.close(); } catch {}

const fresh = [...seen.values()].filter(r => !knownIds.has(r.id));
if (fresh.length) {
  fs.appendFileSync(jsonlPath, fresh.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}
console.log(`\n✅ 本轮新增 ${fresh.length} 条，YouTube 历史总计 ${knownIds.size + fresh.length} 条`);