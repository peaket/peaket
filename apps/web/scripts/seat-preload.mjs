// 좌석 화면 자산 목록 seat-preload.json을 만든다(BUILD_ORDER HOT-352, ADR-0216 결정 3·5, ADR-0475, docs/frontend.md §5.1).
// 대기실이 차례 전에 받아 HTTP 캐시에 둘 자산이다: 공통 런타임, 좌석 경로의 첫 화면 JS·CSS, 첫 그림까지 기다리는 늦은 묶음과 좌석맵 Worker.
// 늦은 묶음은 매니페스트에 이름이 없어, 첫 화면 JS에 적힌 파일 이름에서 찾는다. 첫 그림이 기다리지 않는 묶음은 담지 않는다(ADR-0475 결정 2).
// next.config.ts compiler.runAfterProductionCompile에서 부른다. 결과 <distDir>/seat-preload.json을 배포가 www `/_q/seat-preload.json`으로 올린다(빌드마다 바뀌므로 CDN은 다시 확인, docs/devops.md).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const SEATS_ENTRY = /\/app\/\(request\)\/booking\/\[eventId\]\/seats\/page$/;
/** 대기실 preloadAssets가 받는 꼴(apps/web/queue-room/src/live/preload.ts) */
const ASSET = /^static\/[A-Za-z0-9._~/-]+\.(?:js|css)$/;

/**
 * 첫 그림이 기다리는 늦은 묶음이 내보내는 이름(ADR-0475 결정 1). 차례는 좌석 화면이 부르는 차례다(src/_pages/seats/ui/SeatsLive.tsx).
 * 그 화면이 첫 그림 전에 기다리는 import()를 더하거나 빼면 여기도 고친다
 */
const AWAITED_EXPORTS = ['openPurchaseSession', 'createBooking', 'browserApiClient', 'createBehaviorTracker', 'startPurchasePresence', 'createSeatMap'];
/** 첫 화면 JS가 늦은 묶음을 적는 꼴: Promise.all(["static/chunks/….js", …].map(…)) */
const LATE_GROUP = /Promise\.all\(\[("static\/[^\]]+")\]\.map\(/g;
/** 첫 화면 JS가 Worker를 적는 꼴: "static/chunks/turbopack-worker-….js",["static/chunks/….js", …] */
const WORKER = /("static\/chunks\/turbopack-worker[^"]*\.js"),\[("static\/[^\]]+")\]/g;

const entryOf = (table, what) => {
  const key = Object.keys(table).find((k) => SEATS_ENTRY.test(k));
  if (!key) throw new Error(`매니페스트 ${what}에서 좌석 화면 경로를 찾지 못했다(경로가 바뀌었으면 SEATS_ENTRY를 고친다)`);
  return table[key];
};

/** 정규식이 잡은 파일 이름 글줄들을 배열로 바꾼다. 똑같이 적힌 것은 하나로 본다 */
const fileLists = (source, pattern) => {
  const written = [...source.matchAll(pattern)].map(([, ...names]) => names.join(','));
  return [...new Set(written)].map((names) => JSON.parse(`[${names}]`));
};

/**
 * 파일이 그 이름을 내보내는지. 내보내는 이름은 글줄로 남는다: `"이름",0,값`, `"이름",()=>값`, `"이름,변수,이름,변수"`.
 * 이름을 쓰기만 하는 파일(`{이름:f}`, `y.이름()`)에는 글줄이 없다
 */
const exportsName = (code, name) => new RegExp(`"(?:[\\w$]+,)*${name}(?:,[\\w$]+)*"`).test(code);

/**
 * 첫 화면 JS → 첫 그림까지 기다리는 늦은 묶음과 좌석맵 Worker의 파일. 하나로 찾지 못하면 던져 빌드를 멈춘다(ADR-0475 결정 3)
 * @param {{ entryFiles: string[], read: (path: string) => string }} o 첫 화면 JS 경로와, 빌드 폴더 기준 경로의 내용을 읽는 함수
 */
export function latePreloadFrom({ entryFiles, read }) {
  const firstScreen = entryFiles.map(read).join('\n');
  const groups = fileLists(firstScreen, LATE_GROUP).map((files) => ({ files, codes: files.filter((f) => f.endsWith('.js')).map(read) }));
  const awaited = AWAITED_EXPORTS.flatMap((name) => {
    const found = groups.filter(({ codes }) => codes.some((code) => exportsName(code, name)));
    if (found.length !== 1) {
      throw new Error(
        `좌석 화면 첫 JS에서 ${name}을 내보내는 늦은 묶음이 하나여야 하는데 ${found.length}개다(늦은 묶음 ${groups.length}개를 봤다). ` +
          '이름이 바뀌었으면 scripts/seat-preload.mjs의 AWAITED_EXPORTS를, 빌드 도구가 묶음을 적는 꼴이 바뀌었으면 LATE_GROUP과 exportsName을 고친다',
      );
    }
    return found[0].files;
  });
  const workers = fileLists(firstScreen, WORKER);
  if (workers.length !== 1) {
    throw new Error(`좌석 화면 첫 JS에서 좌석맵 Worker가 하나여야 하는데 ${workers.length}개다. 빌드 도구가 Worker를 적는 꼴이 바뀌었으면 scripts/seat-preload.mjs의 WORKER를 고친다`);
  }
  return [...awaited, ...workers[0]];
}

/** 매니페스트와 늦은 파일 → { v: 1, assets }. 파일 차례는 런타임 → JS → CSS → 늦은 파일, 겹치면 한 번만 */
export function seatPreloadFrom({ rootMainFiles, entryJSFiles, entryCSSFiles, lateFiles = [] }) {
  const css = entryOf(entryCSSFiles, 'entryCSSFiles').filter((f) => !f.inlined).map((f) => f.path);
  const files = [...rootMainFiles, ...entryOf(entryJSFiles, 'entryJSFiles'), ...css, ...lateFiles];
  const ok = files.filter((f) => ASSET.test(f) && !f.split('/').includes('..'));
  return { v: 1, assets: [...new Set(ok)].map((f) => `/_next/${f}`) };
}

/** 빌드 폴더의 좌석 경로 매니페스트와 첫 화면 JS에서 목록을 만들어 쓴다 */
export function writeSeatPreload({ distDir }) {
  const dir = join(distDir, 'server', 'app', '(request)', 'booking', '[eventId]', 'seats');
  const { rootMainFiles } = JSON.parse(readFileSync(join(dir, 'page', 'build-manifest.json'), 'utf8'));
  // 빌드 산출물(자기 빌드가 만든 파일)을 빈 샌드박스에서 읽는다. 그 파일은 전역 표에 값을 넣기만 한다
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(join(dir, 'page_client-reference-manifest.js'), 'utf8'), sandbox);
  const manifest = Object.values(sandbox.__RSC_MANIFEST ?? {})[0];
  if (!manifest) throw new Error('좌석 화면 매니페스트가 비었다');
  const { entryJSFiles, entryCSSFiles } = manifest;
  const lateFiles = latePreloadFrom({
    entryFiles: [...rootMainFiles, ...entryOf(entryJSFiles, 'entryJSFiles')],
    read: (path) => readFileSync(join(distDir, path), 'utf8'),
  });
  const list = seatPreloadFrom({ rootMainFiles, entryJSFiles, entryCSSFiles, lateFiles });
  writeFileSync(join(distDir, 'seat-preload.json'), `${JSON.stringify(list)}\n`);
  return { assets: list.assets.length };
}
