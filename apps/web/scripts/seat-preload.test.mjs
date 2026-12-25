// 좌석 화면 자산 목록(BUILD_ORDER HOT-352, ADR-0216 결정 3·5, docs/frontend.md §5.1): 대기실이 받는 모양과 규칙.
// 첫 그림까지 기다리는 늦은 묶음(ADR-0475, SEATMAP-preload-2026-12-17)도 여기서 본다. 고정 자료는 2026-12-16 운영 빌드의 첫 화면 JS와
// 늦은 파일에서 꼴만 옮겼다. 한 글자 변수·모듈 번호·파일 이름은 빌드마다 바뀌므로 두 벌(BUILDS)로 같은 시험을 돌린다.
// 새 함수는 이름으로 가져오지 않는다(없으면 파일 전체가 아니라 그 시험만 '함수가 없다'로 실패하게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as seatPreload from './seat-preload.mjs';
import { preloadAssets } from '../queue-room/src/live/preload.ts';

const { seatPreloadFrom, writeSeatPreload } = seatPreload;
const ROUTE = '[project]/apps/web/app/(request)/booking/[eventId]/seats/page';

test('SCR-008 목록은 공통 런타임·좌석 경로의 JS와 CSS를 /_next/static/ 주소로 한 번씩 담는다', () => {
  const out = seatPreloadFrom({
    rootMainFiles: ['static/chunks/a.js', 'static/chunks/b.js'],
    entryJSFiles: { [ROUTE]: ['static/chunks/b.js', 'static/chunks/c.js'], other: ['static/chunks/x.js'] },
    entryCSSFiles: { [ROUTE]: [{ path: 'static/chunks/s.css', inlined: false }], other: [{ path: 'static/chunks/y.css', inlined: false }] },
  });
  assert.deepEqual(out, { v: 1, assets: ['/_next/static/chunks/a.js', '/_next/static/chunks/b.js', '/_next/static/chunks/c.js', '/_next/static/chunks/s.css'] });
  // 대기실의 검사가 모두 받는다
  assert.deepEqual(preloadAssets(out), out.assets);
});

test('SCR-008 HTML에 끼워 넣은 CSS와 js·css가 아닌 파일, static 밖 경로는 뺀다', () => {
  const out = seatPreloadFrom({
    rootMainFiles: ['static/chunks/a.js.map', '../secret.js', 'static/../x.js'],
    entryJSFiles: { [ROUTE]: ['static/media/f.woff2'] },
    entryCSSFiles: { [ROUTE]: [{ path: 'static/chunks/in.css', inlined: true }] },
  });
  assert.deepEqual(out, { v: 1, assets: [] });
});

test('SCR-008 좌석 경로를 매니페스트에서 찾지 못하면 빌드를 멈춘다(빈 목록을 조용히 내지 않는다)', () => {
  assert.throws(() => seatPreloadFrom({ rootMainFiles: [], entryJSFiles: {}, entryCSSFiles: {} }), /좌석 화면 경로/);
});

// ---------------------------------------------------------------------------------------------
// 첫 그림까지 기다리는 늦은 묶음(ADR-0475 결정 1~3)

/** 첫 그림이 기다리는 묶음이 내보내는 이름 → 고정 자료의 묶음(docs/frontend.md §5.1: 구매 세션 열기·예매 흐름·API 클라이언트·행동 요약·구매 세션 알림(ADR-0496)·좌석맵 본체) */
const AWAITED = { openPurchaseSession: 'purchase', createBooking: 'booking', browserApiClient: 'api', createBehaviorTracker: 'tracker', startPurchasePresence: 'presence', createSeatMap: 'seatmap' };

/**
 * 빌드 두 벌. file은 역할 → 파일 이름, v는 줄인 변수 둘, n은 모듈 번호에 더하는 값, api는 browserApiClient를 내보내는 꼴이다
 * (같은 빌드 안에서도 값 `"이름",0,식`·읽는 함수 `"이름",()=>식`·쉼표로 이은 한 글줄이 섞여 있다).
 */
const BUILDS = [
  {
    name: '2026-12-16 빌드의 이름',
    v: ['s', 't'],
    n: 0,
    api: (e) => `"browserApiClient",0,function(){return d()?${e}:null}`,
    file: {
      main: '2jyzo7gx24hvt', runtime: 'turbopack-32g9idqqcaa90', shell: '2iyr_ledbg31c', loaders: '30tvwufajcq4h', page: '1w1hk66bkf6w3',
      purchase: '3wsc7ftagyq8a', booking: '0kiahxw6g9pi2', contract: '3zqom-8xn2w_e', http: '3z0sbwzr_oph0', api: '1knkz6lrbjqdb', tracker: '2k0m9vwtyjksp', presence: '3n0j0b_k-wmer',
      seatmap: '0mf4u4rapf1nt', schema: '430gmcz-5hqxs', engine: '323fhdc1r6fpv', worker: 'turbopack-worker-3u9zil6-2a08n', workerMain: '2kp_vua0s0l3-', workerBoot: 'turbopack-29mhcjraq95f7',
      seatList: '2vcun9l5fbcuz', autoWish: '3wdpuha4dpan8', catalog: '1r7b-w4-rj6ld', catalogQuery: '1v2_d1xrt6sgx', navigation: '2dfb30-gvu6sg', checkout: '4192fnvi9voou', proofMain: '2bsfq4oqbkz1s', proofBoot: 'turbopack-34y9429x5y2ol',
    },
  },
  {
    name: '이름이 모두 바뀐 빌드',
    v: ['r', 'e'],
    n: 1000,
    api: (e) => `"browserApiClient",()=>${e}.b`,
    file: {
      main: '0aa1b2c3d4e5f', runtime: 'turbopack-0zz9y8x7w6v5u', shell: '3m_-n1b2v3c4x', loaders: '1q-w2e3r4t5y_', page: '2z-x1c2v3b4n_',
      purchase: '0p9o8i7u6y5t4', booking: '3l_k2j1h0g9f8', contract: '1-a_s2d3f4g5h', http: '2m3n4b5v6c7x8', api: '0q1w2e3r4t5y6', tracker: '3_7u8i9o0p1a2', presence: '2p3r4s5n6c7e8',
      seatmap: '1s2d3f4g5h6j7', schema: '2k3l4z5x6c7v8', engine: '0b1n2m3q4w5e6', worker: 'turbopack-worker-0r1t2y3u4i5o6', workerMain: '3p4a5s6d7f8g9', workerBoot: 'turbopack-1h2j3k4l5z6x7',
      seatList: '2c3v4b5n6m7q8', autoWish: '0w1e2r3t4y5u6', catalog: '3i4o5p6a7s8d9', catalogQuery: '1f2g3h4j5k6l7', navigation: '2x3c4v5b6n7m8', checkout: '0e1r2t3y4u5i6', proofMain: '3o4p5a6s7d8f9', proofBoot: 'turbopack-1g2h3j4k5l6z7',
    },
  },
];

/** 화면이 첫 그림까지 받는 늦은 파일의 역할. 좌석맵 본체와 Worker는 schema·engine을, 예매 흐름과 API 클라이언트는 contract·http를 함께 쓴다 */
const AWAITED_ROLES = ['purchase', 'booking', 'contract', 'http', 'api', 'tracker', 'presence', 'seatmap', 'schema', 'engine', 'worker', 'workerMain', 'workerBoot'];
/** 첫 그림이 기다리지 않는 묶음에만 있는 파일: 좌석 목록·자동 배정 양식·회차 요약·문서 이동(ADR-0475 결정 2) */
const NOT_AWAITED_ROLES = ['seatList', 'autoWish', 'catalog', 'catalogQuery', 'navigation'];

/** 늦은 묶음 → [역할들, 부를 때의 번호, 본체 모듈 번호] */
const SHELL_GROUPS = { navigation: [['navigation'], 631735, 242556], api: [['api', 'contract', 'http'], 19918, 112064], catalog: [['catalog', 'catalogQuery', 'contract'], 405564, 53360] };
const SEAT_GROUPS = {
  booking: [['booking', 'contract', 'http'], 560868, 260762],
  autoWish: [['autoWish'], 204991, 586628],
  seatList: [['seatList'], 617634, 903866],
  tracker: [['tracker'], 735336, 784984],
  presence: [['presence'], 735338, 784986],
  purchase: [['purchase'], 690319, 983766],
  seatmap: [['seatmap', 'schema', 'engine'], 629718, 978521],
};

/** 다른 묶음이 이름을 쓰기만 하는 자리(결제·수락 화면의 묶음에서 옮김). 내보내지 않는다 */
const usesOnly = (b) => {
  const id = (n) => n + b.n;
  return `${id(414140)},e=>{"use strict";let g=async()=>{let[{PurchaseKeyError:m,openPurchaseSession:f},y]=await Promise.all([e.A(${id(690319)}),e.A(${id(19918)})]),k=y.browserApiClient();if(!k)return s("retry");await f({})};a&&e.A(${id(690319)}).then(({openPurchaseSession:e})=>e(a)).then(e=>e.end());let t=(0,n.createBehaviorTracker)(()=>performance.now()),{createSeatMap:Z}=h,{createBooking:R,readWish:L}=j;e.s(["sendOrder",0,g],${id(414141)})}`;
};

/**
 * 빌드 한 벌의 첫 화면 JS와 늦은 파일.
 * - drop: 첫 화면 JS에서 뺄 묶음, extra: 첫 화면 JS에 더할 묶음 [역할들, 번호, 번호], workers: Worker를 적을 횟수
 * - content: 파일 내용을 바꿀 역할 → (원문) → 새 내용
 */
function build(b, { drop = [], extra = [], workers = 1, content = {} } = {}) {
  const [v, w] = b.v;
  const id = (n) => n + b.n;
  const path = (role) => `static/chunks/${b.file[role]}.js`;
  const list = (roles) => roles.map((r) => JSON.stringify(path(r))).join(',');
  const chunk = (...modules) => `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,${modules.join(',')}]);\n\n`;
  // 첫 화면 JS가 늦은 묶음을 적는 꼴
  const group = ([roles, at, body]) => `${id(at)},${v}=>{${v}.v(${w}=>Promise.all([${list(roles)}].map(${w}=>${v}.l(${w}))).then(()=>${w}(${id(body)})))}`;
  const groups = (table) => Object.entries(table).filter(([k]) => !drop.includes(k)).map(([, g]) => group(g));
  // 첫 화면 JS가 Worker를 적는 꼴: 진입 파일과 그것이 받는 파일(공통 런타임은 첫 화면 목록에도 있다)
  const workerRefs = [
    `${id(10832)},${v}=>{${v}.v(${v}.r(${id(510914)}).f(${JSON.stringify(path('worker'))},[${list(['workerMain', 'schema', 'engine', 'workerBoot', 'runtime'])}]))}`,
    `${id(997774)},${v}=>{${v}.v(${v}.r(${id(510914)}).f(${JSON.stringify(path('worker'))},[${list(['proofMain', 'proofBoot', 'runtime'])}]))}`,
  ];
  const source = {
    main: chunk(`${id(139250)},${v}=>{"use strict";${v}.s(["jsx",0,1],${id(139250)})}`),
    runtime: '(()=>{let e=globalThis.TURBOPACK;e.forEach(X)})();\n',
    shell: chunk(...groups(SHELL_GROUPS), ...extra.map(group)),
    loaders: chunk(...groups(SEAT_GROUPS)),
    // 첫 화면 본문: 늦은 이름을 쓰고(구조 분해·호출), Worker 원본 주소와 Worker를 적는다
    page: chunk(
      `${id(942535)},${v}=>{"use strict";let o=async()=>{let{PurchaseKeyError:j,openPurchaseSession:M}=await ${v}.A(${id(690319)});let[{createBooking:R,readWish:L},O,{createBehaviorTracker:P,listenBehavior:B},{startPurchasePresence:V}]=await Promise.all([${v}.A(${id(560868)}),${v}.A(${id(19918)}),${v}.A(${id(735336)}),${v}.A(${id(735338)})]),N=O.browserApiClient(),{createSeatMap:Z}=await ${v}.A(${id(629718)})};${v}.A(${id(617634)}).then(e=>e.SeatList);${v}.A(${id(204991)}).then(e=>e.AutoWishForm);${v}.s(["SeatsLive",0,o],${id(942535)})}`,
      `${id(677643)},${v}=>{${v}.q("/_next/static/media/seatmap.worker.1fl7fa-8x8wrs.ts")}`,
      ...workerRefs.slice(0, workers),
    ),
    purchase: chunk(
      `${id(983766)},${v}=>{"use strict";${v}.S([${id(717013)},0,${id(922661)},"PURCHASE_KEY_BITS,D,PURCHASE_KEY_INFO,B,admissionClaims,Q",0,${id(597826)},"PurchaseKeyError,I,clearPurchaseSessions,g,openPurchaseSession,x,pageLocks,Q"])}`,
      `${id(597826)},${v}=>{"use strict";class w extends Error{}${v}.s(["I",0,w,"g",0,O,"x",0,D,"Q",0,S],${id(597826)})}`,
    ),
    booking: chunk(`${id(260762)},${v}=>{"use strict";var r=${v}.i(${id(57375)});${v}.s(["REHOLD_WAIT_MS",0,3e4,"autoFailureOf",0,E,"createBooking",0,function(e){let t=(0,r.f)(s,{input:{limit:e.limit}}).start();return t},"remainingMs",0,f],${id(260762)})}`),
    api: chunk(`${id(112064)},${v}=>{"use strict";let p=${v}.F;${v}.s([${b.api(w)},"ensureBrowserApi",0,p],${id(112064)})}`),
    tracker: chunk(`${id(784984)},${v}=>{"use strict";${v}.s(["createBehaviorTracker",0,function(e){let t=e(),n=0,r=Array(8).fill(0);return{summary:()=>r}},"listenBehavior",0,l],${id(784984)})}`),
    presence: chunk(`${id(784986)},${v}=>{"use strict";${v}.s(["startPurchasePresence",0,function(e){return()=>e.stop()},"readSessionEnd",0,q],${id(784986)})}`),
    seatmap: chunk(`${id(978521)},${v}=>{"use strict";function n(e,t){return t?new URL(e,t).href:e}${v}.s(["createSeatMap",0,function(e){let r=(e={...e,layoutUrl:n(e.layoutUrl)}).canvas.width;return{mode:"worker",width:r}}],${id(978521)})}`),
    contract: chunk(`${id(803440)},${v}=>{"use strict";let a={getEvent:{operationId:"getEvent",method:"GET",path:"/v1/events/{eventId}"}};${v}.s(["OPERATIONS",0,a],${id(803440)})}`),
    http: chunk(`${id(563261)},${v}=>{"use strict";${v}.s(["K",0,d],${id(563261)})}`),
    schema: chunk(`${id(377698)},${v}=>{"use strict";${v}.s(["discriminatedUnion",0,d],${id(377698)})}`),
    engine: chunk(`${id(816246)},${v}=>{"use strict";${v}.s(["p",0,p,"m",0,m],${id(816246)})}`),
    worker: '!function(){function r(r){throw console.error(r),Error(r)}void 0!==self.WorkerGlobalScope||r("Worker entrypoint must be loaded in a worker context")}();\n',
    workerMain: chunk(`${id(775066)},${v}=>{"use strict";${v}.i(${id(816246)}),${v}.s([])}`),
    workerBoot: `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,{otherChunks:[${list(['workerMain', 'schema', 'engine'])}],runtimeModuleIds:[${id(775066)}]}]);\n`,
    seatList: chunk(`${id(903866)},${v}=>{"use strict";${v}.s(["SeatList",0,function({sections:t,open:e}){return t}],${id(903866)})}`),
    autoWish: chunk(`${id(586628)},${v}=>{"use strict";${v}.s(["AutoWishForm",0,function({reason:e,tiers:s}){return s}],${id(586628)})}`),
    catalog: chunk(`${id(53360)},${v}=>{"use strict";${v}.s(["getEvent",0,b,"getFanSaleEligibility",0,R],${id(53360)})}`),
    catalogQuery: chunk(`${id(53361)},${v}=>{"use strict";${v}.s(["useQuery",0,b],${id(53361)})}`),
    navigation: chunk(`${id(242556)},${v}=>{"use strict";${v}.s(["watchDocumentNavigation",0,b],${id(242556)})}`),
    checkout: chunk(usesOnly(b)),
    proofMain: chunk(`${id(775067)},${v}=>{"use strict";${v}.s([])}`),
    proofBoot: chunk(`{otherChunks:[${list(['proofMain'])}],runtimeModuleIds:[${id(775067)}]}`),
  };
  for (const [role, change] of Object.entries(content)) {
    const next = change(source[role], b);
    assert.notEqual(next, source[role], `고정 자료의 ${role}을 바꾸지 못했다`);
    source[role] = next;
  }
  return {
    path,
    files: new Map(Object.entries(source).map(([role, text]) => [path(role), text])),
    manifest: {
      rootMainFiles: ['main', 'runtime'].map(path),
      entryJSFiles: { [ROUTE]: ['shell', 'loaders', 'page'].map(path), other: ['static/chunks/x.js'] },
      entryCSSFiles: { [ROUTE]: [{ path: 'static/chunks/28h2sswn4lmg0.css', inlined: false }] },
    },
  };
}

/** 첫 화면 JS에서 찾은 늦은 묶음의 파일(아직 첫 화면 목록과 합치지 않은 값) */
function lateOf({ manifest, files }) {
  assert.equal(typeof seatPreload.latePreloadFrom, 'function', 'scripts/seat-preload.mjs에 latePreloadFrom이 없다');
  return seatPreload.latePreloadFrom({
    entryFiles: [...manifest.rootMainFiles, ...manifest.entryJSFiles[ROUTE]],
    read: (path) => {
      assert.ok(files.has(path), `빌드에 없는 파일을 읽는다: ${path}`);
      return files.get(path);
    },
  });
}

/** 대기실이 받는 목록: 첫 화면 목록 뒤에 늦은 묶음 */
const listOf = (built) => seatPreloadFrom({ ...built.manifest, lateFiles: lateOf(built) });
const urls = (built, roles) => roles.map((r) => `/_next/${built.path(r)}`).sort();

for (const b of BUILDS) {
  test(`SCR-008 FE-T10 첫 그림까지 기다리는 묶음 다섯과 Worker가 받는 파일을 첫 화면 목록 뒤에 한 번씩 더한다(${b.name})`, () => {
    const built = build(b);
    const first = seatPreloadFrom(built.manifest).assets;
    const out = listOf(built);
    assert.equal(out.v, 1);
    assert.deepEqual(out.assets.slice(0, first.length), first, '지금 목록의 차례가 바뀌었다');
    // 늦은 파일끼리의 차례는 정하지 않는다. 함께 쓰는 파일과 첫 화면 목록에 있는 런타임은 한 번만 남는다
    assert.deepEqual(out.assets.slice(first.length).sort(), urls(built, AWAITED_ROLES));
    // 대기실의 검사가 모두 받는다
    assert.deepEqual(preloadAssets(out), out.assets);
  });

  test(`SCR-008 첫 그림이 기다리지 않는 묶음(좌석 목록·자동 배정 양식·회차 요약)의 파일은 담지 않는다(${b.name})`, () => {
    const built = build(b);
    const { assets } = listOf(built);
    assert.deepEqual(urls(built, NOT_AWAITED_ROLES).filter((u) => assets.includes(u)), []);
    // 회차 요약과 API 클라이언트가 함께 쓰는 파일은 남는다(묶음째 빼지 않는다)
    assert.ok(assets.includes(`/_next/${built.path('contract')}`));
  });

  test(`SCR-008 이름을 쓰기만 하고 내보내지 않는 늦은 묶음은 그 이름의 묶음으로 보지 않는다(${b.name})`, () => {
    const built = build(b, { extra: [[['checkout'], 836315, 414140]] });
    assert.deepEqual(listOf(built).assets, listOf(build(b)).assets);
  });

  test(`SCR-008 기다리는 묶음을 첫 화면 JS에서 찾지 못하면 어느 이름인지 적고 던진다(${b.name})`, () => {
    for (const [name, group] of Object.entries(AWAITED)) {
      // 묶음이 첫 화면 JS에 없다
      const gone = build(b, { drop: [group] });
      assert.throws(() => lateOf(gone), new RegExp(name), `${group} 묶음이 없다`);
      // 묶음은 있는데 이름을 내보내지 않는다(이름이 바뀌었다)
      const renamed = build(b, { content: { [group]: (s) => s.replaceAll(name, `${name}V2`) } });
      assert.throws(() => lateOf(renamed), new RegExp(name), `${name}을 내보내는 묶음이 없다`);
    }
  });

  test(`SCR-008 같은 이름을 내보내는 묶음이 둘이면 어느 이름인지 적고 던진다(${b.name})`, () => {
    const { files, path } = build(b);
    for (const [name, group] of Object.entries(AWAITED)) {
      // 첫 그림과 상관없는 묶음(checkout 자리)이 같은 이름을 같은 꼴로 내보낸다
      const twin = files.get(path(group));
      const built = build(b, { extra: [[['checkout'], 836315, 414140]], content: { checkout: () => twin } });
      assert.throws(() => lateOf(built), new RegExp(name), `${name}을 내보내는 묶음이 둘이다`);
    }
  });

  test(`SCR-008 첫 화면 JS의 Worker가 없거나 둘이면 던진다(${b.name})`, () => {
    for (const workers of [0, 2]) assert.throws(() => lateOf(build(b, { workers })), /Worker/, `Worker ${workers}개`);
  });
}

test('SCR-008 늦은 파일도 같은 경로 검사를 거친다: static 밖 경로·상위 경로·다른 형식은 빼고 겹친 파일은 한 번만 담는다', () => {
  const out = seatPreloadFrom({
    rootMainFiles: ['static/chunks/a.js'],
    entryJSFiles: { [ROUTE]: ['static/chunks/c.js'] },
    entryCSSFiles: { [ROUTE]: [{ path: 'static/chunks/s.css', inlined: false }] },
    lateFiles: ['static/chunks/a.js', 'static/chunks/late.js', '../secret.js', 'static/../x.js', 'static/chunks/late.js.map', 'server/app/page.js', 'https://x.example/y.js', 'static/chunks/late.js', 'static/chunks/b~1._-.js'],
  });
  assert.deepEqual(out, { v: 1, assets: ['a.js', 'c.js', 's.css', 'late.js', 'b~1._-.js'].map((f) => `/_next/static/chunks/${f}`) });
  assert.deepEqual(preloadAssets(out), out.assets);
});

/** 고정 자료를 빌드 산출 폴더 꼴로 쓴다 */
function writeDist({ manifest, files }) {
  const dist = mkdtempSync(join(tmpdir(), 'seat-preload-'));
  const dir = join(dist, 'server', 'app', '(request)', 'booking', '[eventId]', 'seats');
  mkdirSync(join(dir, 'page'), { recursive: true });
  writeFileSync(join(dir, 'page', 'build-manifest.json'), JSON.stringify({ rootMainFiles: manifest.rootMainFiles }));
  const { entryJSFiles, entryCSSFiles } = manifest;
  writeFileSync(join(dir, 'page_client-reference-manifest.js'), `globalThis.__RSC_MANIFEST = (globalThis.__RSC_MANIFEST || {});\nglobalThis.__RSC_MANIFEST["/(request)/booking/[eventId]/seats/page"] = ${JSON.stringify({ entryJSFiles, entryCSSFiles })};\n`);
  for (const [path, text] of files) {
    const abs = join(dist, ...path.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  return dist;
}

test('SCR-008 빌드 산출 폴더의 매니페스트에서 seat-preload.json을 쓴다', () => {
  for (const b of BUILDS) {
    const built = build(b);
    const dist = writeDist(built);
    try {
      const r = writeSeatPreload({ distDir: dist });
      const out = JSON.parse(readFileSync(join(dist, 'seat-preload.json'), 'utf8'));
      const first = [...['main', 'runtime', 'shell', 'loaders', 'page'].map((role) => `/_next/${built.path(role)}`), '/_next/static/chunks/28h2sswn4lmg0.css'];
      assert.deepEqual({ v: out.v, first: out.assets.slice(0, first.length) }, { v: 1, first });
      // 첫 그림까지 기다리는 늦은 묶음(ADR-0475)
      assert.deepEqual(out.assets.slice(first.length).sort(), urls(built, AWAITED_ROLES), b.name);
      assert.equal(r.assets, first.length + AWAITED_ROLES.length);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }
});

test('SCR-008 기다리는 묶음을 찾지 못한 빌드는 목록을 쓰지 않고 멈춘다(조용히 빠진 목록을 내지 않는다)', () => {
  for (const [options, message] of [[{ drop: ['seatmap'] }, /createSeatMap/], [{ workers: 0 }, /Worker/]]) {
    const dist = writeDist(build(BUILDS[0], options));
    try {
      assert.throws(() => writeSeatPreload({ distDir: dist }), message);
      assert.equal(existsSync(join(dist, 'seat-preload.json')), false);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  }
});
