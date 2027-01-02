// 녹화 조각을 잘라 아래에 설명 띠를 붙이고 하나의 mp4로 잇는다. 화면을 가리지 않게 설명은 화면 밖 띠에만 쓴다.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FRAME = Object.freeze({ width: 1440, height: 900, bar: 84 });
const FPS = 15;
const PARALLEL_CUTS = 3;
const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err = (err + d).slice(-4_000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} 실패(${code}): ${err}`))));
  });
}

const barHtml = (scenario, step, total) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:${FRAME.width}px;height:${FRAME.bar}px;background:#14161c;color:#fff;font-family:'Malgun Gothic',sans-serif;display:flex;align-items:center;gap:18px;padding:0 24px;box-sizing:border-box}
.no{font-size:20px;color:#9aa4b8;white-space:nowrap}.who{background:${step.ok ? '#2f6df6' : '#d23b3b'};border-radius:6px;padding:5px 12px;font-size:20px;font-weight:700;white-space:nowrap}
.t{font-size:24px;line-height:1.25;flex:1}.s{font-size:15px;color:#9aa4b8;max-width:300px;text-align:right}</style>
<span class="no">${step.no}/${total}</span><span class="who">${escapeHtml(step.actor)}${step.ok ? '' : ' · 실패'}</span><span class="t">${escapeHtml(step.title)}</span><span class="s">${escapeHtml(scenario.title)}</span>`;

/** 단계마다 설명 띠 그림 한 장 */
export async function renderCaptions({ browser, scenario, steps, outDir }) {
  const dir = join(outDir, 'raw', 'bars');
  mkdirSync(dir, { recursive: true });
  const context = await browser.newContext({ viewport: { width: FRAME.width, height: FRAME.bar } });
  const page = await context.newPage();
  const paths = [];
  for (const step of steps) {
    await page.setContent(barHtml(scenario, step, steps.length));
    const path = join(dir, `${step.no}.png`);
    await page.screenshot({ path });
    paths.push(path);
  }
  await context.close();
  return paths;
}

/** 단계 순서대로 그 사람의 화면을 잘라 잇는다. 휴대폰 화면은 가운데에 두고 옆을 채운다 */
export async function stitch({ steps, sources, captions, outDir, name }) {
  const dir = join(outDir, 'raw', 'parts');
  mkdirSync(dir, { recursive: true });
  const jobs = steps.map((step, i) => ({ step, source: sources.get(step.actor), bar: captions[i], path: join(dir, `${String(step.no).padStart(3, '0')}.mp4`) })).filter((j) => j.source !== undefined);
  const cut = async ({ step, source, bar, path }) => {
    const seconds = Math.max(0.6, (step.endMs - step.startMs) / 1_000);
    const filter = `[0:v]fps=${FPS},scale=${FRAME.width}:${FRAME.height}:force_original_aspect_ratio=decrease,pad=${FRAME.width}:${FRAME.height}:(ow-iw)/2:(oh-ih)/2:color=0x2a2e38,setsar=1[v];[v][1:v]vstack,format=yuv420p[o]`;
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(step.startMs / 1_000), '-t', String(seconds), '-i', source.path, '-i', bar, '-filter_complex', filter, '-map', '[o]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-threads', '2', '-r', String(FPS), path]);
  };
  const queue = [...jobs];
  await Promise.all(Array.from({ length: PARALLEL_CUTS }, async () => { for (let j = queue.shift(); j !== undefined; j = queue.shift()) await cut(j); }));
  const list = join(dir, 'list.txt');
  writeFileSync(list, jobs.map((j) => `file '${j.path.replaceAll('\\', '/')}'`).join('\n'));
  const out = join(outDir, `${name}.mp4`);
  rmSync(out, { force: true });
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
  return out;
}
