// HTML에 실린 같은 출처 `/_next/static/` 스크립트 태그에 빌드 SRI 표의 integrity를 채운다(ADR-0547, ASVS v5.0.0-3.6.1, docs/frontend.md §5.14.2).
// Next.js는 시작 덩어리에만 integrity를 달고, 클라이언트 참조가 HTML에 넣는 태그에는 달지 않는다(ADR-0326 맥락).
// - 값은 같은 빌드의 표(<산출 폴더>/server/subresource-integrity-manifest.json)에서만 온다. 표에 없는 주소와 이미 값이 있는 태그는 건드리지 않는다
//   (없는 것은 CSP 시험 `[ASVS v5.0.0-3.6.1]`이 실패로 알린다).
// - 같은 덩어리의 미리 받기 링크(`<link rel="preload" as="script">`)에도 같은 값을 단다. 스크립트에만 달면 브라우저가 미리 받은 것을 쓰지 못하고 두 번 받는다.
// - 흘려 보내며 고친다: HTML을 모으지 않고, 조각 끝에 걸린 태그 하나만 다음 조각까지 쥔다. 글자는 latin1로 다뤄 바이트가 그대로 남는다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';

export const SRI_MANIFEST_FILE = 'server/subresource-integrity-manifest.json';
const CHUNK_PREFIX = '/_next/';
const SRI = /^sha256-[A-Za-z0-9+/]{43}=$/;
/** 조각 끝에 걸린 태그로 쥐고 있을 상한. 넘으면 우리가 고칠 태그가 아니라고 보고 내보낸다 */
const MAX_HELD = 4096;

/**
 * 빌드 SRI 표를 읽는다. 없거나 비었거나 꼴이 틀리면 던진다(integrity 없이 조용히 뜨지 않는다).
 * @param {string} distDir 산출 폴더
 * @returns {Map<string, string>} `static/chunks/…js` → `sha256-…`
 */
export function readSriManifest(distDir) {
  const file = join(distDir, SRI_MANIFEST_FILE);
  let entries;
  try {
    entries = Object.entries(JSON.parse(readFileSync(file, 'utf8')));
  } catch (e) {
    throw new Error(`빌드 SRI 표를 읽지 못했다(${file}): ${e instanceof Error ? e.message : String(e)}`);
  }
  if (entries.length === 0) throw new Error(`빌드 SRI 표가 비었다(${file})`);
  for (const [k, v] of entries) if (!SRI.test(String(v))) throw new Error(`빌드 SRI 표 값이 sha256-… 꼴이 아니다: ${k}`);
  return new Map(entries);
}

const attr = (attrs, name) => new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(attrs)?.[1];

/** 태그 하나가 온전히 든 글의 script·link 태그에 integrity를 채운다 */
export function addIntegrity(html, manifest) {
  return html.replace(/<(script|link)(\s[^>]*?)(\/?)>/gi, (tag, name, attrs, slash) => {
    if (/\sintegrity=/i.test(attrs)) return tag;
    const script = name.toLowerCase() === 'script';
    if (!script && !(attr(attrs, 'rel') === 'modulepreload' || (attr(attrs, 'rel') === 'preload' && attr(attrs, 'as') === 'script'))) return tag;
    const path = (attr(attrs, script ? 'src' : 'href') ?? '').split(/[?#]/)[0];
    const value = path.startsWith(CHUNK_PREFIX) ? manifest.get(path.slice(CHUNK_PREFIX.length)) : undefined;
    return value ? `<${name}${attrs} integrity="${value}"${slash}>` : tag;
  });
}

/** 글 끝에 걸린, 아직 닫히지 않은 script·link 태그의 시작 자리(없으면 글 길이) */
function openTagAt(s) {
  const at = s.lastIndexOf('<');
  if (at === -1 || s.length - at > MAX_HELD || s.indexOf('>', at) !== -1) return s.length;
  const head = s.slice(at, at + 8).toLowerCase();
  return ['<script', '<link'].some((t) => t.startsWith(head) || head.startsWith(t)) ? at : s.length;
}

/** 흘러가는 HTML에 integrity를 채우는 변환 흐름 */
export function integrityStream(manifest) {
  let held = '';
  return new Transform({
    transform(chunk, _enc, done) {
      const s = held + chunk.toString('latin1');
      const at = openTagAt(s);
      held = s.slice(at);
      done(null, Buffer.from(addIntegrity(s.slice(0, at), manifest), 'latin1'));
    },
    flush(done) {
      done(null, Buffer.from(held, 'latin1'));
    },
  });
}
