// data/youtube.jsonl → data/youtube.csv（按播放量倒序）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(DIR, 'data', 'youtube.jsonl');
if (!fs.existsSync(src)) { console.log('暂无 YouTube 数据'); process.exit(0); }

const rows = fs.readFileSync(src, 'utf-8').split('\n').filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const header = '视频ID,关键词,标题,频道,播放量,时长,发布时间,链接,采集时间';
const csv = [header].concat(
  rows.sort((a, b) => (b.views ?? 0) - (a.views ?? 0))
    .map(r => [r.id, r.keyword, r.title, r.channel, r.views, r.duration, r.publishedText, r.url, r.collectedAt].map(esc).join(','))
).join('\n');

fs.writeFileSync(path.join(DIR, 'data', 'youtube.csv'), '\ufeff' + csv, 'utf-8');
console.log(`已导出 ${rows.length} 条 → data/youtube.csv`);
