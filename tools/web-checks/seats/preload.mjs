// 좌석맵 랩의 미리 받기 목록(F-08-1-preload, F-08-1 T1, LCH-200, 판정 FE-T10).
// 제품은 대기실에서 /_q/seat-preload.json(공통 런타임+좌석 경로 첫 화면 JS·CSS)을 받아 그 파일만 미리 받는다
// (docs/frontend.md §5.1 '차례와 입장', docs/devops.md §6.6, ADR-0216·ADR-0446).
// 랩은 같은 뜻의 목록을 빌드한 index.html의 첫 화면 태그에서 만든다. 늦게 싣는 묶음(좌석맵 패키지 청크)·Worker·
// 스냅샷·좌석 화면 HTML은 제품도 미리 받지 않으므로 목록에 넣지 않는다(계획 §5.2).
// 이 파일은 의존 없는 순수 함수·상수만 둔다(서버·시험·랩이 함께 읽고, 시험은 없으면 '함수가 없다'로 실패한다).
export const PRELOAD_LIST_URL = '/_q/seat-preload.json';
export const WARM_PAGE_URL = '/__seats/warm';

/** 첫 화면에서 미리 받는 태그: 모듈 미리 읽기(modulepreload)와 스타일시트 */
const LINK_RELS = new Set(['modulepreload', 'stylesheet']);

const attrOf = (attrs, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3]) : null;
};

/**
 * 태그의 주소를 목록에 넣을 수 있는 경로로 바꾼다. 같은 출처의 `/`로 시작하고 `..`이 없으며 `.js`·`.css`만 남긴다.
 * `https://…`·`//…`(프로토콜 상대)·쿼리/해시가 붙은 주소·다른 형식은 버린다(계획 §5.2).
 * @param {string | null} raw
 * @returns {string | null}
 */
function listablePath(raw) {
  const value = String(raw ?? '').trim();
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (value.includes('\\') || value.includes('..')) return null;
  if (/[?#]/.test(value)) return null;
  if (!/\.(?:js|css)$/i.test(value)) return null;
  return value;
}

/**
 * 빌드한 index.html에서 미리 받을 첫 화면 JS·CSS 목록을 만든다(계획 §5.2).
 * `<script src>`·`<link rel="modulepreload">`·`<link rel="stylesheet">`를 문서 차례대로 보고, 중복은 한 번만 담는다.
 * 첫 화면 스크립트(.js)가 하나도 없으면 빈 목록으로 조용히 빈 캐시를 재지 않도록 던진다.
 * @param {string} html
 * @returns {string[]}
 */
export function seatPreloadAssets(html) {
  const source = String(html ?? '');
  const assets = [];
  const seen = new Set();
  let scripts = 0;
  for (const m of source.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const [, tag, attrs] = m;
    let href = null;
    if (tag.toLowerCase() === 'script') href = attrOf(attrs, 'src');
    else {
      const rel = String(attrOf(attrs, 'rel') ?? '')
        .toLowerCase()
        .split(/\s+/);
      if (rel.some((r) => LINK_RELS.has(r))) href = attrOf(attrs, 'href');
    }
    const path = listablePath(href);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    assets.push(path);
    if (path.toLowerCase().endsWith('.js')) scripts++;
  }
  if (scripts === 0) throw new Error('index.html의 첫 화면 스크립트(.js)를 찾지 못해 미리 받기 목록을 만들 수 없다');
  return assets;
}
