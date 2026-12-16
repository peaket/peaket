// 좌석맵 랩의 미리 받기 목록(F-08-1-preload, F-08-1 T1, LCH-200, 판정 FE-T10).
// 제품은 대기실에서 /_q/seat-preload.json을 받아 그 파일만 미리 받는다: 공통 런타임, 좌석 경로 첫 화면 JS·CSS,
// 첫 그림까지 기다리는 늦은 묶음과 좌석맵 Worker(docs/frontend.md §5.1 '차례와 입장', docs/devops.md §6.6, ADR-0216·ADR-0446·ADR-0475).
// 랩은 같은 뜻의 목록을 Vite 빌드에서 만든다: index.html의 첫 화면 태그(seatPreloadAssets)와 첫 화면 JS에 적힌 늦은 파일(lateSeatAssets).
// 제품과 다른 점: 랩 페이지에는 구매 세션·예매 흐름·API 클라이언트·행동 요약 묶음이 없고, Vite Worker는 파일 하나라 딸린 파일이 없다.
// 스냅샷과 좌석 화면 HTML은 제품도 미리 받지 않으므로 목록에 넣지 않는다.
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

/** 첫 화면 JS가 늦은 묶음을 부르는 꼴: import('./src-….js') */
const LATE_IMPORT = /\bimport\(\s*(["'`])([^"'`]+)\1\s*\)/g;
/** 첫 화면 JS가 Worker를 만드는 꼴: new Worker(new URL('/assets/worker-….js', …)) */
const WORKER = /\bnew Worker\(\s*new URL\(\s*(["'`])([^"'`]+)\1/g;
/** 묶음이 좌석맵 본체를 내보내는 꼴: export{Pl as createSeatMap} */
const EXPORTS_SEAT_MAP = /\bexport\s*\{[^}]*\bcreateSeatMap\s*[,}]/;
/** 상대 주소를 풀 때만 쓰는 출처 */
const ORIGIN = 'http://lab.invalid';

/**
 * 빌드한 첫 화면 JS에서 첫 그림까지 기다리는 늦은 파일(좌석맵 패키지 청크와 Worker 스크립트)을 찾는다(ADR-0475 결정 5).
 * 제품 목록(apps/web/scripts/seat-preload.mjs)처럼 정확히 하나씩이 아니면 던진다.
 * @param {{ entryFiles: string[], read: (path: string) => string }} o 첫 화면 JS 경로(`/assets/….js`)와 그 내용을 읽는 함수
 * @returns {string[]}
 */
export function lateSeatAssets({ entryFiles, read }) {
  /** 첫 화면 JS마다 그 꼴로 적힌 주소를 모은다. 상대 주소는 적힌 파일 기준으로 푼다 */
  const pathsWritten = (pattern) => {
    const urls = entryFiles.flatMap((file) => [...read(file).matchAll(pattern)].map((m) => new URL(m[2], `${ORIGIN}${file}`)));
    const paths = urls.filter((url) => url.origin === ORIGIN).map((url) => listablePath(url.pathname));
    return [...new Set(paths)].filter((path) => path !== null);
  };
  const onlyOne = (paths, what, pattern) => {
    if (paths.length === 1) return paths[0];
    throw new Error(`랩의 첫 화면 JS에서 ${what} 하나여야 하는데 ${paths.length}개다. Vite가 적는 꼴이 바뀌었으면 seats/preload.mjs의 ${pattern} 고친다`);
  };
  const seatMaps = pathsWritten(LATE_IMPORT).filter((path) => EXPORTS_SEAT_MAP.test(read(path)));
  return [
    onlyOne(seatMaps, 'createSeatMap을 내보내는 늦은 묶음이', 'LATE_IMPORT와 EXPORTS_SEAT_MAP을'),
    onlyOne(pathsWritten(WORKER), '좌석맵 Worker가', 'WORKER를'),
  ];
}
