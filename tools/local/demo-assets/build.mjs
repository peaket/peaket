#!/usr/bin/env node
// 시연용 이미지 만들기: 공연 포스터·공연 상세 이미지·배너·공연장·굿즈 그림.
// 공연 목록(apps/web/scripts/mock-api/demo-catalog.mjs)의 글과 CC0 사진(photos/, 출처 photos.json)을 HTML로 짜고 Chromium으로 찍는다.
// 나오는 곳: apps/web/scripts/mock-api/assets/<이름>.webp(가짜 API가 낸다, 운영 이미지에 들지 않는다)와 apps/web/public/shop/(굿즈 띠 배경, 화면이 쓰는 정적 그림).
// 쓰는 법: node tools/local/demo-assets/build.mjs [이름 앞머리 …]   예) build.mjs poster-lumen goods-
// 필요한 것: tools/web-checks의 Playwright(다른 폴더에 깔았으면 PEAKET_PLAYWRIGHT_DIR)와 sharp(core-svc).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ARTIST_LIST, BANNER_KEYS, GOODS_LIST, PRODUCTION_LIST, VENUES } from '../../../apps/web/scripts/mock-api/demo-catalog.mjs';
import { goodsSvg } from './goods.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
const OUT = join(ROOT, 'apps', 'web', 'scripts', 'mock-api', 'assets');
const PUBLIC_SHOP = join(ROOT, 'apps', 'web', 'public', 'shop');
const PHOTOS = join(HERE, 'photos');
const sharp = createRequire(join(ROOT, 'services', 'core-svc', 'package.json'))('sharp');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const photoUrl = (name) => pathToFileURL(join(PHOTOS, `${name}.webp`)).href;
const fontUrl = pathToFileURL(createRequire(join(ROOT, 'apps', 'web', 'package.json')).resolve('pretendard/dist/web/variable/woff2/PretendardVariable.woff2')).href;

const BASE_CSS = `
@font-face{font-family:P;src:url(${fontUrl}) format("woff2");font-weight:45 920}
*{box-sizing:border-box;margin:0;padding:0}
html,body{background:#fff}
body{font-family:P,sans-serif;word-break:keep-all;-webkit-font-smoothing:antialiased}
.shot{position:relative;overflow:hidden;isolation:isolate}
.ph{position:absolute;inset:0;background-size:cover;background-position:center}
.tint{position:absolute;inset:0;mix-blend-mode:soft-light}
.cap{letter-spacing:.2em;font-weight:700;text-transform:uppercase}
`;

/** 'A: B'를 큰 제목과 작은 제목으로 나눈다. 장르 머리말(뮤지컬·연극)은 작은 제목으로 올린다 */
export function splitTitle(title) {
  const lead = /^(어린이 뮤지컬|뮤지컬|연극|스탠드업 코미디|오페라 갈라:|발레 갈라|LP 감상회|피아노 독주회|크리스마스)\s+(.+)$/.exec(title);
  if (lead) return { over: lead[1].replace(/:$/, ''), main: lead[2], under: '' };
  const [main, under = ''] = title.split(/:\s+|\s+-\s+/);
  return { over: '', main, under };
}

const artistNames = (p) => p.artists.map((k) => ARTIST_LIST.find((a) => a.key === k).name).join(' · ');

/** 포스터 960×1280. 짜임(look) 다섯 */
function posterHtml(p) {
  const t = splitTitle(p.title);
  const size = Math.max(74, Math.min(150, Math.floor(1180 / Math.max(...t.main.split(' ').map((w) => [...w].length), 4.6) / 1.22)));
  const over = [t.over, t.under].filter(Boolean).join(' ');
  const foot = `<div class="foot"><b>${esc(artistNames(p))}</b><span>${esc(VENUES[p.venue].name)}</span></div>`;
  const title = `<h1 style="font-size:${size}px">${esc(t.main)}</h1>`;
  const layouts = {
    bottom: `<div class="ph" style="background-image:url(${photoUrl(p.photo)})"></div><div class="tint" style="background:${p.tint};opacity:.45"></div>
      <div class="ph" style="background:linear-gradient(180deg,rgba(0,0,0,.35) 0,transparent 26%,transparent 42%,rgba(0,0,0,.86) 100%)"></div>
      <div class="in" style="justify-content:space-between"><div class="cap" style="font-size:26px;color:${p.tint}">${esc(p.en)}</div>
      <div><p class="over">${esc(over)}</p>${title}<p class="line">${esc(p.line)}</p>${foot}</div></div>`,
    center: `<div class="ph" style="background-image:url(${photoUrl(p.photo)})"></div><div class="tint" style="background:${p.tint};opacity:.4"></div>
      <div class="ph" style="background:radial-gradient(90% 60% at 50% 50%,rgba(0,0,0,.58),rgba(0,0,0,.18) 70%,rgba(0,0,0,.6) 100%)"></div>
      <div class="in" style="align-items:center;text-align:center;justify-content:space-between"><div class="cap" style="font-size:25px;color:${p.tint}">${esc(p.en)}</div>
      <div><p class="over">${esc(over)}</p>${title}<i style="display:block;width:84px;height:5px;background:${p.tint};margin:34px auto"></i><p class="line">${esc(p.line)}</p></div>${foot}</div>`,
    side: `<div class="ph" style="left:150px;background-image:url(${photoUrl(p.photo)})"></div><div class="ph" style="left:150px;background:linear-gradient(180deg,rgba(0,0,0,.1) 30%,rgba(0,0,0,.78))"></div>
      <div style="position:absolute;inset:0 auto 0 0;width:150px;background:${p.tint}"></div>
      <div class="cap" style="position:absolute;left:0;top:0;width:150px;height:1280px;writing-mode:vertical-rl;transform:rotate(180deg);display:flex;align-items:center;justify-content:center;font-size:46px;letter-spacing:.12em;font-weight:900;color:#15161a;white-space:nowrap">${esc(p.en)}</div>
      <div class="in" style="padding-left:206px;justify-content:flex-end"><p class="over">${esc(over)}</p>${title.replace(`${size}px`, `${Math.floor(size * 0.84)}px`)}<p class="line">${esc(p.line)}</p>${foot}</div>`,
    top: `<div style="position:absolute;inset:0;background:${p.dark ? '#f6f1ea' : '#fff7ee'}"></div>
      <div class="ph" style="top:500px;background-image:url(${photoUrl(p.photo)});border-radius:480px 480px 0 0;left:64px;right:64px"></div>
      <div class="in dark" style="justify-content:flex-start"><div class="cap" style="font-size:24px;color:${p.tint}">${esc(p.en)}</div><p class="over" style="margin-top:26px">${esc(over)}</p>${title.replace(`${size}px`, `${Math.min(size, 112)}px`)}<p class="line" style="margin-top:20px">${esc(p.line)}</p></div>
      <div style="position:absolute;left:64px;right:64px;bottom:0;padding:120px 48px 52px;background:linear-gradient(transparent,rgba(0,0,0,.7));color:#fff">${foot}</div>`,
    poster: `<div class="ph" style="background-image:url(${photoUrl(p.photo)})"></div><div class="tint" style="background:${p.tint};opacity:.65"></div>
      <div class="ph" style="background:linear-gradient(180deg,rgba(0,0,0,.2),rgba(0,0,0,.72))"></div>
      <div class="in" style="justify-content:space-between"><div style="font-size:${Math.min(200, Math.floor(1120 / Math.max(...p.en.split(' ').map((w) => w.length))))}px;font-weight:900;line-height:.86;letter-spacing:-.04em;color:${p.tint}">${p.en.split(' ').map(esc).join('<br>')}</div>
      <div style="border-top:4px solid ${p.tint};padding-top:34px">${title.replace(`${size}px`, `${Math.min(size, 92)}px`)}<p class="line">${esc(p.line)}</p>${foot}</div></div>`,
  };
  return `<style>.shot{width:960px;height:1280px;background:#0b0c10;color:#fff}.in{position:absolute;inset:0;padding:72px 68px 62px;display:flex;flex-direction:column}
    .in.dark{color:#1a1c20}h1{font-weight:900;line-height:1.04;letter-spacing:-.045em}.over{font-size:38px;font-weight:700;letter-spacing:-.02em;margin-bottom:12px;min-height:0}.over:empty{display:none}
    .line{font-size:32px;font-weight:500;line-height:1.42;margin-top:26px;opacity:.92}.foot{display:flex;justify-content:space-between;gap:24px;width:100%;margin-top:44px;padding-top:24px;border-top:2px solid rgba(255,255,255,.34);font-size:27px}</style>
    <div class="shot">${layouts[p.look]}</div>`;
}

/** 공연 상세 이미지 960×(내용만큼). 휴대폰 폭으로 줄여도 읽히게 본문을 36px 이상으로 둔다 */
function detailHtml(p) {
  const v = VENUES[p.venue];
  const t = splitTitle(p.title);
  const facts = [['공연 시간', `약 ${p.run}분`], ['관람 연령', p.age], ['공연장', v.name], ['좌석', `약 ${v.seats.toLocaleString('ko-KR')}석`]];
  return `<style>.shot{width:960px;background:#fff;color:#1a1c20}section{padding:92px 72px}h2{font-size:54px;font-weight:800;letter-spacing:-.035em;margin-bottom:40px}
    .num{font-size:25px;color:#6a6f78;margin-bottom:14px}.body{font-size:37px;line-height:1.72;color:#3a3f47}.body+.body{margin-top:30px}</style>
    <div class="shot">
      <div style="position:relative;height:980px;background:#0b0c10;color:#fff"><div class="ph" style="background-image:url(${photoUrl(p.photo)})"></div><div class="tint" style="background:${p.tint};opacity:.4"></div><div class="ph" style="background:linear-gradient(180deg,rgba(0,0,0,.15) 30%,rgba(0,0,0,.86))"></div>
        <div style="position:absolute;left:72px;right:72px;bottom:80px"><p class="cap" style="font-size:26px;color:${p.tint};margin-bottom:24px">${esc(p.en)}</p><p style="font-size:38px;font-weight:700">${esc([t.over, t.under].filter(Boolean).join(' '))}</p>
        <p style="font-size:98px;font-weight:900;letter-spacing:-.045em;line-height:1.06">${esc(t.main)}</p></div></div>
      <section style="text-align:center;padding-bottom:40px"><p style="font-size:56px;font-weight:800;letter-spacing:-.035em;line-height:1.36">${esc(p.line)}</p></section>
      <section style="padding-top:40px"><h2>공연 소개</h2>${p.about.map((x) => `<p class="body">${esc(x)}</p>`).join('')}</section>
      <section style="background:#15171c;color:#fff"><h2>프로그램</h2><ol style="list-style:none">${p.setlist.map((s, i) => `<li style="display:flex;gap:36px;align-items:baseline;padding:28px 0;border-top:1px solid rgba(255,255,255,.18)"><span style="font-size:32px;font-weight:700;color:${p.dark ? '#ffb1c6' : p.tint};width:56px">${i + 1}</span><span style="font-size:42px;font-weight:600">${esc(s)}</span></li>`).join('')}</ol></section>
      <section><h2>관람 정보</h2><div style="display:grid;grid-template-columns:1fr 1fr;border-top:3px solid #1a1c20">${facts.map(([k, x]) => `<div style="padding:34px 0;border-bottom:1px solid #dcdee3"><p class="num">${k}</p><p style="font-size:42px;font-weight:700">${esc(x)}</p></div>`).join('')}</div></section>
      <div style="height:540px;background:url(${photoUrl(v.photo)}) center/cover"></div>
      <section><h2>오시는 길</h2><p class="body"><b style="color:#1a1c20">${esc(v.name)}</b><br>${esc(v.address)}</p><p class="body">${esc(v.subway)}입니다. 공연 날에는 주차장이 붐비니 대중교통을 이용해 주세요.</p></section>
      <section style="background:#f3f4f5"><h2>꼭 확인해 주세요</h2><p class="body">공연 시작 1시간 전부터 입장합니다.</p><p class="body">입장할 때 휴대폰 티켓의 QR을 보여 주세요. 화면 캡처는 쓸 수 없습니다.</p><p class="body">음료는 뚜껑이 있는 용기만 들고 들어갈 수 있습니다.</p></section>
    </div>`;
}

const bannerHtml = (p) => `<style>.shot{width:1600px;height:516px;background:#0b0c10}</style><div class="shot"><div class="ph" style="background-image:url(${photoUrl(p.photo)});background-position:center 45%"></div><div class="tint" style="background:${p.tint};opacity:.35"></div></div>`;
const venueHtml = (v) => `<style>.shot{width:1200px;height:800px}</style><div class="shot"><div class="ph" style="background-image:url(${photoUrl(v.photo)})"></div></div>`;
const goodsHtml = (g) => `<style>.shot{width:800px;height:800px}svg{display:block}</style><div class="shot">${goodsSvg(g, 800)}</div>`;
const bandGoods = ['lumen-lightstick', 'redzone-tshirt', 'bampop-lp', 'swan-tote', 'rain-umbrella'];
const bandHtml = () => `<style>.shot{width:1600px;height:420px;background:#14141f}</style><div class="shot"><div class="ph" style="background-image:url(${photoUrl('stage-rays')});filter:blur(6px);transform:scale(1.06);opacity:.75"></div><div class="ph" style="background:linear-gradient(90deg,rgba(20,20,31,.94) 0,rgba(20,20,31,.6) 45%,rgba(20,20,31,.1))"></div>
  <div style="position:absolute;right:56px;top:0;bottom:0;display:flex;align-items:center;gap:22px">${bandGoods.map((k, i) => `<div style="width:196px;height:196px;border-radius:26px;overflow:hidden;transform:translateY(${i % 2 ? 26 : -26}px) rotate(${i % 2 ? 4 : -4}deg);box-shadow:0 18px 44px rgba(0,0,0,.45)">${goodsSvg(GOODS_LIST.find((g) => g.key === k), 196)}</div>`).join('')}</div></div>`;

/** 만들 그림 목록: 이름 → HTML·나올 곳·화질 */
export function jobs() {
  const at = (name, html, quality, dir = OUT, width) => ({ name, html, quality, file: join(dir, `${name}.webp`), width });
  return [
    ...PRODUCTION_LIST.map((p) => at(`poster-${p.key}`, posterHtml(p), 74)),
    ...PRODUCTION_LIST.map((p) => at(`detail-${p.key}`, detailHtml(p), 62, OUT, 820)),
    ...BANNER_KEYS.map((k) => at(`banner-${k}`, bannerHtml(PRODUCTION_LIST.find((p) => p.key === k)), 74)),
    ...Object.values(VENUES).map((v) => at(v.photo, venueHtml(v), 72)),
    ...GOODS_LIST.map((g) => at(`goods-${g.key}`, goodsHtml(g), 76)),
    at('band', bandHtml(), 76, PUBLIC_SHOP),
  ];
}

function loadPlaywright() {
  for (const dir of [process.env.PEAKET_PLAYWRIGHT_DIR, join(ROOT, 'tools', 'web-checks')].filter(Boolean)) {
    if (existsSync(join(dir, 'node_modules'))) return createRequire(join(dir, 'package.json'))('@playwright/test');
  }
  throw new Error('Playwright가 없다: tools/web-checks에서 pnpm install을 하거나 PEAKET_PLAYWRIGHT_DIR을 준다');
}

async function main(prefixes) {
  const list = jobs().filter((j) => prefixes.length === 0 || prefixes.some((x) => j.name.startsWith(x)));
  mkdirSync(OUT, { recursive: true });
  mkdirSync(PUBLIC_SHOP, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'peaket-assets-'));
  const browser = await loadPlaywright().chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 1400 } });
    for (const j of list) {
      const html = join(tmp, 'page.html');
      writeFileSync(html, `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${BASE_CSS}</style><body>${j.html}</body></html>`);
      await page.goto(pathToFileURL(html).href, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      const png = await page.locator('.shot').screenshot({ type: 'png' });
      await (j.width ? sharp(png).resize({ width: j.width }) : sharp(png)).webp({ quality: j.quality, effort: 6 }).toFile(j.file);
    }
  } finally {
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`그림 ${list.length}장을 만들었다`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
