// 抖音爆款看板服务 — 读取 data/videos.jsonl 实时展示 + 视频下载
// 用法: node dashboard/server.cjs  → http://127.0.0.1:4366
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DATA_SOURCES = {
  douyin: path.join(ROOT, 'data', 'videos.jsonl'),
  youtube: path.join(ROOT, 'data', 'youtube.jsonl'),
  shorts: path.join(ROOT, 'data', 'ghost-shorts.jsonl'),
};
const DATA = DATA_SOURCES.douyin; // 兼容旧代码路径
const DOWNLOADS = path.join(ROOT, 'downloads');
const PORT = 4366;
fs.mkdirSync(DOWNLOADS, { recursive: true });

// ---------- 下载任务管理 ----------
// jobs: id -> { status: downloading|done|error, file, size, error }
const jobs = new Map();

function loadData(source) {
  const file = DATA_SOURCES[source] || DATA_SOURCES.douyin;
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf-8').split('\n').filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

// 按指标排序（抖音=like，YouTube=views）
function sortByMetric(rows, source) {
  const key = (source === 'youtube' || source === 'shorts') ? 'views' : 'like';
  return rows.sort((a, b) => (b[key] ?? 0) - (a[key] ?? 0));
}

async function downloadVideo(id) {
  const job = jobs.get(id);
  let browser = null;
  try {
    // 1. CDP 打开视频页，监听网络响应拦截真实 CDN 视频地址（video.src 是 blob 取不到）
    const { chromium } = await import('playwright');
    browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
    const ctx = browser.contexts()[0];
    const page = ctx.pages().find(p => !p.url().includes('/search/')) || await ctx.newPage();

    const media = [];
    const handler = resp => {
      try {
        const ct = resp.headers()['content-type'] || '';
        if (ct.includes('video/mp4') && resp.url().includes('douyinvod.com')) {
          const u = resp.url();
          if (!media.includes(u)) media.push(u);
        }
      } catch {}
    };
    page.on('response', handler);
    await page.goto('https://www.douyin.com/video/' + id, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(9000);
    page.off('response', handler);
    await browser.close(); browser = null; // 断开 CDP，浏览器保持运行

    if (!media.length) throw new Error('未拦截到视频流（可能需要登录/验证码）');

    // 2. 把每条媒体流都拉下来，用 ffprobe 判断是视频轨还是音轨
    const { execFileSync } = await import('child_process');
    const tmpDir = fs.mkdtempSync(path.join(DOWNLOADS, `.tmp-${id}-`));
    const tracks = []; // { file, hasVideo, hasAudio, size }
    let lastErr = '无可用地址';
    for (const u of [...new Set(media)]) {
      try {
        const resp = await fetch(u, { headers: { 'Referer': 'https://www.douyin.com/' } });
        if (!resp.ok) { lastErr = 'HTTP ' + resp.status; continue; }
        const b = Buffer.from(await resp.arrayBuffer());
        if (b.length < 100000) { lastErr = '文件过小(' + b.length + 'B)'; continue; }
        const file = path.join(tmpDir, `t${tracks.length}.mp4`);
        fs.writeFileSync(file, b);
        let hasVideo = false, hasAudio = false;
        try {
          const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file], { encoding: 'utf-8' });
          hasVideo = /video/.test(out);
          hasAudio = /audio/.test(out);
        } catch { continue; }
        tracks.push({ file, hasVideo, hasAudio, size: b.length });
        lastErr = '全部为单轨';
        // 音视频双轨齐了就停
        if (tracks.some(t => t.hasVideo) && tracks.some(t => t.hasAudio)) break;
      } catch (e) { lastErr = String(e.message || e); }
    }
    if (!tracks.length) { fs.rmSync(tmpDir, { recursive: true, force: true }); throw new Error(lastErr); }

    // 3. 合成：有双轨文件直接用；否则 video轨+audio轨 ffmpeg 合并
    const finalPath = path.join(DOWNLOADS, `${id}.mp4`);
    const both = tracks.find(t => t.hasVideo && t.hasAudio);
    if (both) {
      fs.copyFileSync(both.file, finalPath);
    } else {
      const v = tracks.find(t => t.hasVideo);
      const a = tracks.find(t => t.hasAudio);
      if (!v) { fs.rmSync(tmpDir, { recursive: true, force: true }); throw new Error('只拦截到音轨，无视频画面'); }
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', v.file, ...(a ? ['-i', a.file] : []), '-c', 'copy', ...(a ? [] : '-an'.split(' ')), finalPath]);
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    job.status = 'done';
    job.file = `${id}.mp4`;
    job.size = fs.statSync(finalPath).size;
    console.log(`[download] ${id} 完成 ${(job.size / 1048576).toFixed(1)}MB（轨数: ${tracks.length}）`);
  } catch (e) {
    job.status = 'error';
    job.error = String(e.message || e).substring(0, 200);
    console.error(`[download] ${id} 失败:`, job.error);
    if (browser) { try { await browser.close(); } catch {} }
  }
}

// ---------- HTTP ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');

  if (url.pathname === '/api/videos') {
    const srcParam = url.searchParams.get('source');
    const source = DATA_SOURCES[srcParam] ? srcParam : 'douyin';
    let rows = loadData(source);
    rows = sortByMetric(rows, source);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    // YouTube 无下载功能
    res.end(JSON.stringify(source === 'douyin' ? rows.map(r => ({ ...r, dl: jobs.get(r.id) || null })) : rows));
    return;
  }

  // POST /api/download?id=xxx → 启动下载任务
  if (url.pathname === '/api/download' && req.method === 'POST') {
    const id = url.searchParams.get('id');
    if (!id || !/^\d{15,20}$/.test(id)) { res.writeHead(400); res.end('bad id'); return; }
    const file = path.join(DOWNLOADS, `${id}.mp4`);
    if (fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'done', file: `${id}.mp4` }));
      return;
    }
    if (!jobs.has(id) || jobs.get(id).status === 'error') {
      jobs.set(id, { status: 'downloading' });
      downloadVideo(id); // 异步执行，前端轮询状态
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(jobs.get(id)));
    return;
  }

  // GET /api/download?id=xxx → 查询任务状态
  if (url.pathname === '/api/download' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(jobs.get(url.searchParams.get('id')) || { status: 'none' }));
    return;
  }

  // 已下载文件
  if (url.pathname.startsWith('/files/')) {
    const name = path.basename(url.pathname); // 防目录穿越
    const file = path.join(DOWNLOADS, name);
    if (fs.existsSync(file)) {
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Content-Disposition': `attachment; filename="${name}"`,
      });
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404); res.end('not found');
    return;
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    return;
  }

  res.writeHead(404); res.end('not found');
});

const HOST = process.env.HOST || '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log(`✅ 看板已启动: http://127.0.0.1:${PORT}  (监听 ${HOST})`);
  if (HOST === '0.0.0.0') {
    const os = require('os');
    const ips = Object.values(os.networkInterfaces()).flat()
      .filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
    ips.forEach(ip => console.log(`   局域网访问: http://${ip}:${PORT}`));
  }
});
