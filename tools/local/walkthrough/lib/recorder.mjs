// 사용자 흐름 영상 촬영기(로컬 서버 전용). 사람마다 브라우저 하나를 띄워 녹화하고, 단계마다 그때 움직인 사람의 화면만 잘라 이어 붙인다.
// 함께 남기는 것: 단계별 성공·실패, 단계 끝 화면, 지나간 주소, 부른 API 동작, 5xx 응답, 화면 오류.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderCaptions, stitch } from './video.mjs';

export const SCREEN = Object.freeze({ desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 }, tablet: { width: 1024, height: 768 } });
/** 한 단계를 사람이 읽을 수 있게 끝에 머무는 시간 */
const DWELL_MS = 900;
const STEP_TIMEOUT_MS = 60_000;
/** 불러오는 표시가 사라지기를 기다리는 한도. 계속 도는 표시(실시간 연결 등)가 있는 화면은 여기서 그만 기다린다 */
const SETTLE_MS = 8_000;
const isLoading = () => {
  const shown = (e) => e.getClientRects().length > 0;
  return [...document.querySelectorAll('[aria-busy="true"], .skeleton, [class*="skeleton"]')].some(shown) || /불러오(고 있|는 중)/.test(document.body?.innerText ?? '');
};
async function settle(page) {
  await page.waitForFunction(`!(${isLoading})()`, undefined, { timeout: SETTLE_MS, polling: 200 }).catch(() => {});
}

/** 누르는 곳이 보이게 하는 점. 화면의 눌림과 읽기에는 끼어들지 않는다 */
function showPointer() {
  const attach = () => {
    if (!document.documentElement || document.getElementById('walkthrough-pointer')) return;
    const dot = document.createElement('div');
    dot.id = 'walkthrough-pointer';
    dot.setAttribute('aria-hidden', 'true');
    Object.assign(dot.style, { position: 'fixed', left: '-40px', top: '-40px', width: '22px', height: '22px', marginLeft: '-11px', marginTop: '-11px', borderRadius: '50%', background: 'rgba(255,64,64,.45)', border: '2px solid #fff', boxShadow: '0 0 0 1px rgba(0,0,0,.4)', pointerEvents: 'none', zIndex: '2147483647', transition: 'transform .15s' });
    document.documentElement.append(dot);
    addEventListener('mousemove', (e) => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
    addEventListener('mousedown', () => { dot.style.transform = 'scale(1.8)'; }, true);
    addEventListener('mouseup', () => { dot.style.transform = ''; }, true);
  };
  // Next 개발 서버의 상태 표시는 제품 화면이 아니라 감춘다
  const hideDevBadge = () => { for (const e of document.querySelectorAll('nextjs-portal')) e.style.display = 'none'; };
  const ready = () => { attach(); hideDevBadge(); new MutationObserver(hideDevBadge).observe(document.documentElement, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready); else ready();
}

/**
 * 영상에 읽히면 안 되는 것과 제품 화면이 아닌 것. 인증 앱 QR은 글자가 아니어도 시드를 담고 있어 흐린다.
 * 화면 상태 고르기는 개발 서버에만 있는 판이다
 */
const VIDEO_CSS = `
  [alt="인증 앱 등록 QR"], [aria-label^="인증 앱 등록 QR"], [aria-label="복구 코드"], [data-walkthrough-secret] { filter: blur(9px) !important; }
  [aria-label="퍼블리싱 상태 고르기"] { display: none !important; }
`;
function addStyle(css) {
  const add = () => { const e = document.createElement('style'); e.textContent = css; document.head.append(e); };
  if (document.head) add(); else addEventListener('DOMContentLoaded', add);
}

/** 메일 링크의 일회용 토큰은 주소의 # 뒤에 온다. 결과 파일에 남기지 않는다 */
const withoutToken = (url) => url.replace(/#token=.*$/, '#token=(지움)');

export class Recorder {
  #browser;
  #actors = new Map();
  #steps = [];
  #adjustments = [];
  #outDir;
  #scenario;

  /**
   * @param {object} o
   * @param {import('playwright-core').Browser} o.browser
   * @param {{ id: string, title: string, app: string }} o.scenario
   * @param {string} o.outDir
   */
  constructor({ browser, scenario, outDir }) {
    this.#browser = browser;
    this.#scenario = scenario;
    this.#outDir = join(outDir, scenario.id);
    rmSync(this.#outDir, { recursive: true, force: true });
    mkdirSync(join(this.#outDir, 'shots'), { recursive: true });
  }

  /** 나오는 사람 하나. 쿠키로 로그인한 상태에서 시작하거나 화면에서 로그인한다 */
  async actor(name, { size = SCREEN.desktop, cookies = [], context: contextOptions = {}, prepare } = {}) {
    const context = await this.#browser.newContext({
      viewport: size, locale: 'ko-KR', timezoneId: 'Asia/Seoul', ...contextOptions,
      recordVideo: { dir: join(this.#outDir, 'raw'), size },
    });
    if (cookies.length > 0) await context.addCookies(cookies);
    await context.addInitScript(showPointer);
    await context.addInitScript(addStyle, VIDEO_CSS);
    const startedAt = Date.now();
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const actor = { name, size, context, page, startedAt, requests: [], serverErrors: [], pageErrors: [], urls: new Set() };
    const watch = (p) => {
      p.on('response', (r) => {
        const { pathname } = new URL(r.url());
        if (!pathname.startsWith('/v1/')) return;
        actor.requests.push({ method: r.request().method(), path: pathname, status: r.status() });
        if (r.status() >= 500) actor.serverErrors.push({ step: this.#steps.length, method: r.request().method(), path: pathname, status: r.status() });
      });
      p.on('pageerror', (e) => actor.pageErrors.push({ step: this.#steps.length, message: e.message }));
      p.on('framenavigated', (f) => { if (f === p.mainFrame()) actor.urls.add(withoutToken(f.url())); });
    };
    watch(page);
    context.on('page', watch);
    await prepare?.(actor);
    this.#actors.set(name, actor);
    return actor;
  }

  /** 이 흐름이 만든 회차·주문의 로컬 DB를 고쳤다. 영상만 보고는 알 수 없어 결과 파일에 남긴다. 흐름 도구의 결과표와 같은 이름이다 */
  adjusted(what) {
    this.#adjustments.push(what);
    console.log(`  DB를 고침: ${what}`);
  }

  /**
   * 그 사람이 연 새 창(본인확인 기관 창 등). open이 창을 열고, 돌려준 것으로 step을 쓰면 그 창이 영상에 나온다
   * @param {() => Promise<unknown>} open
   */
  async popup(actor, name, open) {
    const [page] = await Promise.all([actor.context.waitForEvent('page'), open()]);
    page.setDefaultTimeout(15_000);
    const popup = { ...actor, name: `${actor.name} · ${name}`, page, startedAt: Date.now(), requests: [], serverErrors: [], pageErrors: [], urls: new Set() };
    this.#actors.set(popup.name, popup);
    return popup;
  }

  /**
   * 한 단계. 실패하면 화면을 남기고 기록한 뒤 던진다. 이어서 볼 수 있는 단계는 optional로 둔다
   * @param {{ name: string, page: import('playwright-core').Page }} actor
   * covers는 이 단계가 보여 준 기능의 ID다(features/<앱>.json). 단계가 통과했을 때만 대조표에 든다
   */
  async step(actor, title, act, { dwellMs = DWELL_MS, optional = false, covers = [] } = {}) {
    const step = { no: this.#steps.length + 1, actor: actor.name, title, covers, startMs: Date.now() - actor.startedAt };
    let failure;
    let timer;
    try {
      const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`단계가 ${STEP_TIMEOUT_MS / 1_000}초 안에 끝나지 않았습니다`)), STEP_TIMEOUT_MS); });
      await Promise.race([act(actor.page), limit]);
      await settle(actor.page);
    } catch (e) {
      failure = e;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((done) => setTimeout(done, dwellMs));
    step.endMs = Date.now() - actor.startedAt;
    step.ok = failure === undefined;
    step.url = withoutToken(actor.page.url());
    if (failure !== undefined) step.error = String(failure.message ?? failure).slice(0, 600);
    step.shot = `shots/${String(step.no).padStart(2, '0')}.png`;
    await actor.page.screenshot({ path: join(this.#outDir, step.shot) }).catch(() => { delete step.shot; });
    this.#steps.push(step);
    console.log(`${step.ok ? '통과' : '실패'} ${this.#scenario.id} ${step.no}. [${actor.name}] ${title}${step.ok ? '' : ` — ${step.error.split('\n')[0]}`}`);
    if (failure !== undefined && !optional) throw failure;
    return step.ok;
  }

  /** 녹화를 끝내고 영상과 결과를 쓴다. 중간에 실패했어도 거기까지의 영상을 만든다 */
  async finish() {
    const actors = [...this.#actors.values()];
    const sources = new Map();
    for (const a of actors) {
      const video = a.page.video();
      await a.context.close();
      if (video) sources.set(a.name, { path: await video.path(), size: a.size });
    }
    const result = {
      ...this.#scenario, recordedAt: new Date().toISOString(), ok: this.#steps.length > 0 && this.#steps.every((s) => s.ok), steps: this.#steps, adjustments: this.#adjustments,
      requests: actors.flatMap((a) => a.requests), serverErrors: actors.flatMap((a) => a.serverErrors.map((e) => ({ actor: a.name, ...e }))),
      pageErrors: actors.flatMap((a) => a.pageErrors.map((e) => ({ actor: a.name, ...e }))), urls: [...new Set(actors.flatMap((a) => [...a.urls]))],
    };
    writeFileSync(join(this.#outDir, 'result.json'), JSON.stringify(result, null, 1));
    if (this.#steps.length > 0) {
      const captions = await renderCaptions({ browser: this.#browser, scenario: this.#scenario, steps: this.#steps, outDir: this.#outDir });
      result.video = await stitch({ steps: this.#steps, sources, captions, outDir: this.#outDir, name: this.#scenario.id });
      rmSync(join(this.#outDir, 'raw'), { recursive: true, force: true });
      writeFileSync(join(this.#outDir, 'result.json'), JSON.stringify(result, null, 1));
    }
    return result;
  }
}
