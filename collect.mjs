// 抖音爆款收集器（libTV）
// 原理：常驻 Chromium(CDP 9222) → 搜索页渲染 → 解析卡片文本(时长/点赞/描述)
//       → 逐卡点击取 modal_id → 去重写入 data/videos.jsonl
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(DIR, 'data');
fs.mkdirSync(DATA, { recursive: true });

const config = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf-8'));
// 用法：
//   node collect.mjs                → 跑 config.json 全部关键词
//   node collect.mjs 关键词         → 只跑指定词
//   node collect.mjs --pending      → 只补采 data/pending_keywords.json 里的失败词（带原筛选配置）
const DATA_DIR = path.join(DIR, 'data');
let keywords;
if (process.argv[2] === '--pending') {
  let pending = [];
  try { pending = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'pending_keywords.json'), 'utf-8')); } catch {}
  const today = new Date().toISOString().slice(0, 10);
  keywords = pending.filter(p => p.date === today).map(p => p.config ?? { term: p.term });
  console.log(`⏳ 补采模式：今日待补 ${keywords.length} 个词:`, keywords.map(k => k.term).join(', ') || '(无)');
  if (!keywords.length) process.exit(0);
} else {
  keywords = process.argv[2] ? [process.argv[2]] : config.keywords;
}
// 关键词支持字符串或对象 { term, publish_time(1/7/182), order(0综合/1最新) }
const kwList = keywords.map(k => (typeof k === 'string' ? { term: k } : k));
const TOP_N = config.topN ?? 20;

const jsonlPath = path.join(DATA, 'videos.jsonl');
const seen = new Map(); // id -> record（本次会话内）
const knownIds = new Set(); // 历史已采集
if (fs.existsSync(jsonlPath)) {
  for (const line of fs.readFileSync(jsonlPath, 'utf-8').split('\n')) {
    if (!line.trim()) continue;
    try { knownIds.add(JSON.parse(line).id); } catch {}
  }
}

function parseCount(s) {
  if (!s) return null;
  const m = s.match(/([\d.]+)\s*万/);
  if (m) return Math.round(parseFloat(m[1]) * 10000);
  const n = s.replace(/[^\d]/g, '');
  return n ? parseInt(n, 10) : null;
}

let browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
let ctx = browser.contexts()[0];
let page = ctx.pages()[0] || await ctx.newPage();

// 登录墙/验证码特征
const LOGIN_WALL = /扫码登录|登录后即可搜索|验证码登录|点击验证/;
const CAPTCHA = /验证码|拖动滑块|安全验证/;

async function checkLoginWall() {
  try {
    return await page.evaluate(() => {
      const t = document.body.innerText || '';
      if (/扫码登录|登录后即可搜索/.test(t)) return 'LOGIN';
      if (/验证码|拖动滑块|安全验证/.test(t) && t.length < 600) return 'CAPTCHA';
      return null;
    });
  } catch { return null; }
}

// 返回: true=渲染成功 false=渲染失败 'NEED_LOGIN'=要登录(立即停) 'CAPTCHA'=要过验证(立即停)
async function loadSearch(kw) {
  const params = new URLSearchParams({ type: 'general' });
  if (kw.publish_time) params.set('publish_time', String(kw.publish_time));
  if (kw.order != null) params.set('order', String(kw.order));
  const url = 'https://www.douyin.com/search/' + encodeURIComponent(kw.term) + '?' + params;

  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) {
      console.log(`  ↻ 第 ${attempt} 次重试（新标签页，退避 ${attempt * 8}s）`);
      await page.waitForTimeout(attempt * 8000).catch(() => {});
      const old = page;
      page = await ctx.newPage();          // 先开新页
      try { await old.close(); } catch {}  // 再关旧页，避免上下文抖动
    }
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    // 轮询等待结果渲染；每次都先看是否登录墙/验证码
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(2500);
      const wall = await checkLoginWall();
      if (wall) return wall;                    // 🛑 立即返回，不再刷新
      const len = await page.evaluate(() => document.body.innerText.length);
      if (len > 800) return true;
    }
  }
  return false;
}

// 从卡片文本解析发布时间（"3天前"/"12小时前"/"昨天"/"9月5日"）
function parsePublishDate(text) {
  const now = Date.now();
  const d = text.match(/(\d+)\s*天前/);
  if (d) return new Date(now - (+d[1]) * 864e5).toISOString().slice(0, 10);
  const h = text.match(/(\d+)\s*小时前/);
  if (h) return new Date(now - (+h[1]) * 36e5).toISOString().slice(0, 10);
  if (/刚刚/.test(text)) return new Date(now).toISOString().slice(0, 10);
  if (/昨天/.test(text)) return new Date(now - 864e5).toISOString().slice(0, 10);
  const md = text.match(/(\d{1,2})月(\d{1,2})日/);
  if (md) {
    const t = new Date(now);
    t.setMonth(+md[1] - 1, +md[2]);
    if (t > now) t.setFullYear(t.getFullYear() - 1);
    return t.toISOString().slice(0, 10);
  }
  return null;
}

let collected = 0;
let failCount = 0;
let successCount = 0;

// 连接/页面自愈：崩了就重连 CDP + 新页面，继续下一个词
async function ensurePage() {
  try {
    if (page && !page.isClosed()) {
      await page.evaluate(() => 1); // 探活
      return;
    }
  } catch {}
  try { await browser.close(); } catch {}
  browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 120000 });
  ctx = browser.contexts()[0];
  page = ctx.pages()[0] || await ctx.newPage();
}

// ---- 失败词滚动补采：成功的词从 pending 清单移除，失败的记入 ----
const pendingPath = path.join(DATA, 'pending_keywords.json');
const today = new Date().toISOString().slice(0, 10);
let pending = [];
try { pending = JSON.parse(fs.readFileSync(pendingPath, 'utf-8')); } catch {}
pending = pending.filter(p => p.date === today); // 只保留今天的

function savePending() {
  fs.writeFileSync(pendingPath, JSON.stringify(pending, null, 2));
}

for (let kwIdx = 0; kwIdx < kwList.length; kwIdx++) {
  const kw = kwList[kwIdx];
  // 词间随机延时 8-16 秒，降低风控触发概率
  if (kwIdx > 0) {
    const gap = 8000 + Math.floor(Math.random() * 8000);
    console.log(`  ⏸ 间隔 ${(gap / 1000).toFixed(1)}s`);
    await new Promise(r => setTimeout(r, gap));
    // 每 5 个词重建一次页面，避免标签页长时间复用后卡死
    if (kwIdx % 5 === 0) {
      try {
        const oldPage = page;
        page = await ctx.newPage();
        await oldPage.close();
        console.log('  ♻️ 已重建标签页');
      } catch (e) {
        console.log('  ♻️ 重建标签页失败，走自愈:', String(e.message || e).substring(0, 40));
        try { await ensurePage(); } catch {}
      }
    }
  }
  console.log('▶ 搜索:', kw.term, kw.publish_time ? `(发布:${kw.publish_time}天内)` : '', kw.order == 1 ? '(最新发布)' : '');
  let ok = false;
  try {
    await ensurePage();
    ok = await loadSearch(kw);
    // 🛑 登录墙/验证码：立即停止全部采集，把剩余词全部记入待补采
    if (ok === 'NEED_LOGIN' || ok === 'CAPTCHA') {
      const rest = kwList.slice(kwList.indexOf(kw)).map(k => k);
      for (const k of rest) {
        if (!pending.some(p => p.term === k.term)) pending.push({ term: k.term, date: today, config: k });
      }
      savePending();
      try { await browser.close(); } catch {}
      console.log(`\n🛑 ${ok === 'NEED_LOGIN' ? '需要扫码登录' : '出现验证码'}，已立即停止采集。`);
      console.log(`未完成的词已记入待补采清单: ${rest.map(k => k.term).join(', ')}`);
      console.log('👉 请在浏览器窗口完成登录/验证后告诉我，或明天自动补采。');
      process.exit(2);
    }
    if (!ok) console.log('  ⚠️ 结果未渲染，跳过');
  } catch (e) {
    console.log(`  ⚠️ 该词采集出错(${String(e.message || e).substring(0, 60)})，自愈后继续下一个词`);
    try { await ensurePage(); } catch {}
  }

  if (!ok) {
    // 记入今日待补采清单
    if (!pending.some(p => p.term === kw.term)) pending.push({ term: kw.term, date: today, config: kw });
    savePending();
    failCount++;
    // 熔断：失败率过高说明被风控，立即停止避免加重限制
    if (kwIdx >= 2 && failCount / (kwIdx + 1) > 0.4) {
      try { await browser.close(); } catch {}
      console.log(`\n🛑 风控熔断：${failCount}/${kwIdx + 1} 个词未渲染，已停止。剩余词已记入待补采清单。`);
      console.log('👉 建议等待 15-30 分钟后重跑（node collect.mjs --pending）。');
      process.exit(3);
    }
    continue;
  }
  successCount++;
  pending = pending.filter(p => p.term !== kw.term); // 成功则移出待补采
  savePending();

  for (let i = 0; i < TOP_N; i++) {
    try {
      // 卡片去重 + 打标记（页面内完成）
      const cardTexts = await page.evaluate(() => {
        const all = Array.from(document.querySelectorAll('div')).filter(e => {
          const t = e.innerText || '';
          return /^0?\d{1,2}:\d{2}\n[\d.]+万?\n/.test(t) && t.length > 30 && t.length < 1500;
        });
        const map = {};
        for (const e of all) {
          const key = e.innerText.split('\n').slice(2).join(' ').substring(0, 40);
          if (!map[key] || map[key].innerText.length > e.innerText.length) map[key] = e;
        }
        const list = Object.values(map);
        list.forEach((e, idx) => e.setAttribute('data-collector-idx', String(idx)));
        return list.map(e => e.innerText);
      });

      if (i >= cardTexts.length) break; // 没有更多卡片

      const lines = cardTexts[i].split('\n').map(s => s.trim()).filter(Boolean);
      const duration = lines[0] || '';
      const like = parseCount(lines[1] || '');
      const title = lines.slice(2).join(' ').split('#')[0].trim().substring(0, 120) || lines.slice(2).join(' ').substring(0, 120);
      const publishedAt = parsePublishDate(cardTexts[i]);

      // 点击该卡片取 modal_id
      try {
        await page.click(`[data-collector-idx="${i}"]`, { force: true, timeout: 5000 });
        await page.waitForTimeout(3000);
      } catch { continue; }

      const m = page.url().match(/modal_id=(\d+)/);
      if (!m) continue;
      const id = m[1];
      if (seen.has(id)) continue;

      // maxAgeDays：按解析出的发布日期过滤旧内容
      if (kw.maxAgeDays && publishedAt) {
        const ageDays = (Date.now() - new Date(publishedAt)) / 864e5;
        if (ageDays > kw.maxAgeDays) continue;
      }

      const rec = {
        id,
        keyword: kw.term,
        title,
        duration,
        like,
        publishedAt,
        url: 'https://www.douyin.com/video/' + id,
        collectedAt: new Date().toISOString(),
      };
      seen.set(id, rec);
      collected++;
      console.log(`  ${collected}. [${id}] 赞${like ?? '?'} ${duration} ${title.substring(0, 40)}`);
      await page.waitForTimeout(1500);
    } catch (e) {
      console.log(`  ⚠️ 卡片${i}处理出错，跳过: ${String(e.message || e).substring(0, 50)}`);
      try { await ensurePage(); } catch {}
    }
  }
}

try { await browser.close(); } catch {} // 只断开 CDP，浏览器保持运行

// 追加写入（含历史去重）
const fresh = [...seen.values()].filter(r => !knownIds.has(r.id));
if (fresh.length) {
  fs.appendFileSync(jsonlPath, fresh.map(r => JSON.stringify(r)).join('\n') + '\n', 'utf-8');
}
console.log(`\n✅ 本轮新增 ${fresh.length} 条，历史总计 ${knownIds.size + fresh.length} 条`);
