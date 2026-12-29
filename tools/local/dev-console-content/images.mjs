// 더미 포스터: 글자와 색만으로 그린 그림을 core-svc의 공개 이미지 자리(.cache/peaket-dev/core-images/public/production/<이미지 ID>)에 만든다.
// 기존 이미지 파일은 쓰지 않는다. 이미 있는 파일은 다시 만들지 않는다.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { uid } from './lib.mjs';

const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
/** 제목을 열 글자쯤에서 끊는다 */
function lines(title) {
  const out = [''];
  for (const word of title.split(' ')) {
    if (`${out.at(-1)} ${word}`.trim().length > 10 && out.at(-1) !== '') out.push(word);
    else out[out.length - 1] = `${out.at(-1)} ${word}`.trim();
  }
  return out;
}

function posterSvg(e) {
  const [dark, light] = e.poster;
  const title = lines(e.title);
  const text = title.map((t, i) => `<text x="96" y="${1090 + i * 150}" font-size="128" font-weight="700" fill="${light}">${escape(t)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1706" font-family="Malgun Gothic, Apple SD Gothic Neo, Noto Sans CJK KR, sans-serif">
<rect width="1280" height="1706" fill="${dark}"/><circle cx="900" cy="520" r="330" fill="${light}"/><circle cx="1010" cy="440" r="300" fill="${dark}"/>
<rect x="96" y="920" width="160" height="12" fill="${light}"/>${text}
<text x="96" y="1590" font-size="44" fill="${light}">${escape(e.artists.map((a) => a.name).join(' · '))}</text><text x="96" y="1650" font-size="34" fill="${light}" opacity="0.75">더미 포스터</text></svg>`;
}

const dirOf = (serverRoot, e) => join(serverRoot, '.cache', 'peaket-dev', 'core-images', 'public', 'production', uid('image', `${e.key}-poster`));

export async function writePosters(w, serverRoot) {
  const sharp = createRequire(join(serverRoot, 'services', 'core-svc', 'package.json'))('sharp');
  let made = 0;
  for (const e of w.events.filter((x) => x.poster)) {
    const dir = dirOf(serverRoot, e);
    mkdirSync(dir, { recursive: true });
    for (const width of [320, 640, 960, 1280]) {
      for (const format of ['webp', 'avif']) {
        const file = join(dir, `${width}.${format}`);
        if (existsSync(file)) continue;
        await sharp(Buffer.from(posterSvg(e))).resize({ width })[format]({ quality: 60 }).toFile(file);
        made += 1;
      }
    }
  }
  return made;
}

export function removePosters(w, serverRoot) {
  for (const e of w.events.filter((x) => x.poster)) rmSync(dirOf(serverRoot, e), { recursive: true, force: true });
}
