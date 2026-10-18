// data/videos.jsonl → data/videos.csv（按点赞倒序，Excel/Numbers 可直接打开）
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(DIR, 'data', 'videos.jsonl');
if (!fs.existsSync(src)) { console.log('暂无数据'); process.exit(0); }

const rows = fs.readFileSync(src, 'utf-8').split('\n').filter(Boolean)
  .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
const header = '视频ID,关键词,标题,时长,点赞,链接,采集时间';
const csv = [header].concat(
  rows.sort((a, b) => (b.like ?? 0) - (a.like ?? 0))
    .map(r => [r.id, r.keyword, r.title, r.duration, r.like, r.url, r.collectedAt].map(esc).join(','))
).join('\n');

fs.writeFileSync(path.join(DIR, 'data', 'videos.csv'), '\ufeff' + csv, 'utf-8');
console.log(`已导出 ${rows.length} 条 → data/videos.csv`);
