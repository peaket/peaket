// F-07-9 implementation-review follow-up (IR-04, IR-05) behavioural tests for ConnectedPage.
// Loads the actual ConnectedPage.tsx with a minimal test React hook runtime and a fake ops API so the
// notice and pendingSellerChange state transitions are exercised without a browser or Docker.
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const ROOT = new URL('../../../../../../', import.meta.url);
const SRC = new URL('../../../', import.meta.url);
const CONSOLE_PKG = fileURLToPath(new URL('../../../../package.json', import.meta.url));

const dataModule = (source) => `data:text/javascript;base64,${Buffer.from(source, 'utf8').toString('base64')}`;

const HOOK_SOURCE = `
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let cfg;
let esbuild;

export function initialize(data) {
  cfg = data;
  const req = createRequire(cfg.consolePkg);
  esbuild = createRequire(req.resolve('esbuild-loader'))('esbuild');
}

const firstExisting = (base) => {
  for (const ext of ['', '.ts', '.tsx', '.mts', '/index.ts', '/index.tsx']) {
    const u = new URL(base.replace(/\\/$/, '') + ext);
    if (ext === '' && !/\\.[a-z]+$/i.test(u.pathname)) continue;
    if (existsSync(fileURLToPath(u))) return u.href;
  }
  return undefined;
};

export async function resolve(spec, ctx, next) {
  if (cfg.mocks[spec]) return { url: cfg.mocks[spec], shortCircuit: true };
  if (spec.startsWith('@/')) {
    const hit = firstExisting(new URL(spec.slice(2), cfg.src).href);
    if (hit) return next(hit, ctx);
  }
  if (spec.startsWith('.') && ctx.parentURL?.startsWith('file:') && !/\\.(m?js|json)$/i.test(spec)) {
    const hit = firstExisting(new URL(spec, ctx.parentURL).href);
    if (hit) return next(hit, ctx);
  }
  return next(spec, ctx);
}

export async function load(url, ctx, next) {
  if (url.startsWith(cfg.root) && /\\.(tsx?|mts)$/.test(url) && !url.includes('/node_modules/')) {
    const path = fileURLToPath(url);
    const { code } = await esbuild.transform(readFileSync(path, 'utf8'), {
      loader: path.endsWith('x') ? 'tsx' : 'ts',
      format: 'esm',
      jsx: 'automatic',
      target: 'es2022',
      sourcefile: path,
    });
    return { format: 'module', source: code, shortCircuit: true };
  }
  return next(url, ctx);
}
`;

register(dataModule(HOOK_SOURCE), import.meta.url, {
  data: {
    root: ROOT.href,
    src: SRC.href,
    consolePkg: CONSOLE_PKG,
    mocks: {
      react: dataModule(`
        const r = () => globalThis.__partnersReact;
        export const useState = (...a) => r().useState(...a);
        export const useRef = (...a) => r().useRef(...a);
        export const useEffect = (...a) => r().useEffect(...a);
        export const useMemo = (...a) => r().useMemo(...a);
        export const useCallback = (...a) => r().useCallback(...a);
      `),
      'react/jsx-runtime': dataModule(`
        export const Fragment = Symbol.for('peaket.test.fragment');
        export const jsx = (type, props) => globalThis.__partnersJsx(type, props);
        export const jsxs = (type, props) => globalThis.__partnersJsx(type, props);
        export const jsxDEV = (type, props) => globalThis.__partnersJsx(type, props);
      `),
      '@peaket/ds/Field': dataModule(`
        export function FieldError(props) {
          return { type: 'span', props: { children: props.children } };
        }
      `),
      '@peaket/ds/Select': dataModule(`
        export function Select(props) {
          return {
            type: 'label',
            props: {
              children: [
                { type: 'span', props: { children: props.label } },
                {
                  type: 'select',
                  props: {
                    id: props.id,
                    value: props.value ?? '',
                    onChange: props.onChange,
                    children: (props.options ?? []).map((o) => ({ type: 'option', props: { value: o.value, children: o.label } })),
                  },
                },
                props.error ? { type: 'span', props: { children: props.error } } : null,
              ],
            },
          };
        }
      `),
      '@peaket/ds/TextArea': dataModule(`
        export function TextArea(props) {
          return {
            type: 'label',
            props: {
              children: [
                { type: 'span', props: { children: props.label } },
                {
                  type: 'textarea',
                  props: {
                    id: props.id,
                    value: props.value ?? '',
                    onChange: props.onChange,
                    rows: props.rows,
                    maxLength: props.maxLength,
                  },
                },
                props.hint ? { type: 'span', props: { children: props.hint } } : null,
                props.error ? { type: 'span', props: { children: props.error } } : null,
              ],
            },
          };
        }
      `),
      '@peaket/api-client/endpoints/ops': dataModule(`
        const api = () => globalThis.__partnersFakeApi;
        export const listOpsPromoters = (...a) => api().listOpsPromoters(...a);
        export const getOpsPromoter = (...a) => api().getOpsPromoter(...a);
        export const listOpsPromoterContractTerms = (...a) => api().listOpsPromoterContractTerms(...a);
        export const createOpsPromoterSellerProfileChangeDecision = (...a) => api().createOpsPromoterSellerProfileChangeDecision(...a);
        export const createOpsPromoter = (...a) => api().createOpsPromoter(...a);
        export const createOpsPromoterContractTermChange = (...a) => api().createOpsPromoterContractTermChange(...a);
      `),
      '@/features/preview-host': dataModule(`export const useChosenRole = () => 'operator';`),
      '@/features/screen-access': dataModule(`
        export function NoAccess() {
          return { type: 'div', props: { children: 'no access' } };
        }
      `),
      '@/shared/api': dataModule(`
        export const ensureConsoleApi = () => true;
        export const opsApiAvailable = () => true;
      `),
      '@/shared/lib/layout': dataModule(`export const useLayout = () => 'desktop';`),
    },
  },
});

globalThis.__partnersJsx = (type, props) => ({ type, props: props ?? {} });

const FRAGMENT = Symbol.for('peaket.test.fragment');

const CONTRACT = {
  commissionRateBp: 1000,
  guaranteeRateBp: 1000,
  guaranteeKind: 'DEPOSIT',
  validFrom: '2026-10-01T00:00:00.000Z',
  validUntil: null,
  approvalId: null,
};

const SELLER = {
  legalName: '(주)피켓공연',
  representative: '대표자',
  address: '서울 어딘가 1',
  phone: '02-0000-0000',
  email: 'seller@example.test',
  businessRegNo: '123-45-67890',
  mailOrderReportNo: '2026-서울-0001',
};

const PENDING_A = {
  requestId: 'request-a',
  status: 'IN_REVIEW',
  fields: ['representative'],
  requestedAt: '2026-10-15T01:00:00.000Z',
  identityReviewRequired: true,
  changes: [{ field: 'representative', newValue: '새 대표자' }],
  evidenceRef: '등기부 123',
};

const promoter = (promoterId, legalName) => ({ promoterId, legalName, commissionRateBp: 1000, guaranteeRateBp: 1000, contractChangePending: false });

const detailOf = (promoterId, legalName, extra = {}) => ({
  promoterId,
  legalName,
  contract: CONTRACT,
  pendingContractApprovalId: null,
  seller: { ...SELLER, legalName },
  pendingSellerChange: null,
  verifiedAt: '2026-10-01T00:00:00.000Z',
  payoutAccount: null,
  pgRegistration: { tossSellers: [], portonePartnerRegistered: false },
  ...extra,
});

const noop = () => undefined;

function createRuntime() {
  const hooks = [];
  let cursor = 0;
  let dirty = true;
  let component = null;
  let tree = null;
  let effectQueue = [];

  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

  const react = {
    useState(initial) {
      const i = cursor++;
      if (!hooks[i]) {
        const entry = { value: typeof initial === 'function' ? initial() : initial };
        entry.set = (next) => {
          const value = typeof next === 'function' ? next(entry.value) : next;
          if (!Object.is(entry.value, value)) {
            entry.value = value;
            dirty = true;
          }
        };
        hooks[i] = entry;
      }
      return [hooks[i].value, hooks[i].set];
    },
    useRef(initial) {
      const i = cursor++;
      if (!hooks[i]) hooks[i] = { ref: { current: initial } };
      return hooks[i].ref;
    },
    useMemo(factory, deps) {
      const i = cursor++;
      const entry = hooks[i];
      if (!entry || !sameDeps(entry.deps, deps)) {
        const value = factory();
        hooks[i] = { deps, value };
        return value;
      }
      return entry.value;
    },
    useCallback(fn, deps) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(effect, deps) {
      const i = cursor++;
      effectQueue.push({ i, effect, deps });
    },
  };

  function runRender() {
    cursor = 0;
    effectQueue = [];
    dirty = false;
    const element = component();
    for (const { i, effect, deps } of effectQueue) {
      const entry = hooks[i] ?? {};
      if (!entry.effect || !sameDeps(entry.effect.deps, deps)) {
        if (typeof entry.effect?.cleanup === 'function') entry.effect.cleanup();
        entry.effect = { deps, cleanup: undefined };
        const cleanup = effect();
        if (typeof cleanup === 'function') entry.effect.cleanup = cleanup;
        hooks[i] = entry;
      }
    }
    tree = toTree(element);
  }

  function render() {
    let guard = 0;
    do {
      runRender();
      if (guard++ > 100) throw new Error('render loop did not settle');
    } while (dirty);
    return tree;
  }

  async function settle(rounds = 12) {
    for (let i = 0; i < rounds; i++) {
      if (dirty) render();
      await new Promise((resolve) => setImmediate(resolve));
    }
    if (dirty) render();
  }

  function currentTree() {
    if (dirty || tree === null) render();
    return tree;
  }

  const labelOf = (node) => textOfTree(node).replace(/\s+/g, ' ').trim();

  async function clickText(label) {
    const treeNow = currentTree();
    const matches = collect(treeNow, (n) => n.type === 'button' && labelOf(n) === label);
    assert.equal(matches.length, 1, `button '${label}' count ${matches.length}`);
    const handler = matches[0].props.onClick;
    assert.equal(typeof handler, 'function', `button '${label}' has no onClick`);
    const result = handler({ preventDefault: noop, stopPropagation: noop });
    if (result && typeof result.then === 'function') await result;
    await settle();
  }

  async function fireChange(predicate, value, label) {
    const treeNow = currentTree();
    const matches = collect(treeNow, (n) => typeof n.type === 'string' && predicate(n));
    assert.equal(matches.length, 1, `${label} count ${matches.length}`);
    const handler = matches[0].props.onChange;
    assert.equal(typeof handler, 'function', `${label} has no onChange`);
    handler({ target: { value } });
    await settle();
  }

  return {
    react,
    setComponent(fn) {
      component = fn;
    },
    render,
    settle,
    tree: currentTree,
    text: () => textOfTree(currentTree()),
    bannerTexts: () =>
      collect(currentTree(), (n) => n.props?.role === 'status' && typeof n.props?.className === 'string' && /\bbanner\b/.test(n.props.className)).map((n) =>
        textOfTree(n),
      ),
    hasButton: (label) => collect(currentTree(), (n) => n.type === 'button' && labelOf(n) === label).length > 0,
    clickText,
    fireChange,
  };
}

function toTree(node) {
  if (node === null || node === undefined || node === false || node === true) return null;
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(toTree);
  if (typeof node === 'object' && node.type) {
    if (node.type === FRAGMENT) return toTree(node.props?.children);
    if (typeof node.type === 'function') return toTree(node.type(node.props ?? {}));
    return { type: node.type, props: node.props ?? {}, children: toTree(node.props?.children) };
  }
  return null;
}

function textOfTree(node) {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOfTree).join(' ');
  return textOfTree(node.children);
}

function collect(node, predicate, out = []) {
  if (node === null || node === undefined) return out;
  if (Array.isArray(node)) {
    for (const child of node) collect(child, predicate, out);
    return out;
  }
  if (typeof node === 'string') return out;
  if (predicate(node)) out.push(node);
  collect(node.children, predicate, out);
  return out;
}

let bootedComponent = null;

async function boot(api) {
  globalThis.__partnersFakeApi = api;
  const rt = createRuntime();
  globalThis.__partnersReact = rt.react;
  if (!bootedComponent) bootedComponent = (await import('./ConnectedPage.tsx')).ConnectedPage;
  rt.setComponent(bootedComponent);
  rt.render();
  await rt.settle();
  return rt;
}

const baseApi = (promoters, details, overrides = {}) => ({
  async listOpsPromoters() {
    return { data: { items: promoters, nextCursor: null } };
  },
  async getOpsPromoter(id) {
    return { data: details.get(id) ?? detailOf(id, id) };
  },
  async listOpsPromoterContractTerms() {
    return { data: { items: [CONTRACT], nextCursor: null } };
  },
  async createOpsPromoterSellerProfileChangeDecision(promoterId, requestId, body) {
    return {
      data: {
        promoterId,
        requestId,
        status: body.decision,
        decidedAt: '2026-10-16T05:20:00.000Z',
        reason: body.reason,
        reasonCategory: body.reasonCategory ?? null,
      },
    };
  },
  async createOpsPromoter() {
    throw new Error('unexpected createOpsPromoter');
  },
  async createOpsPromoterContractTermChange() {
    throw new Error('unexpected createOpsPromoterContractTermChange');
  },
  ...overrides,
});

const textOfBanner = (text) => text.replace(/\s+/g, ' ').trim();

test('F-07-9 IR-04 승인 뒤 상세 다시 읽기가 503이어도 그 요청을 비우고 알림에 다시 읽기 실패 글을 붙인다', async () => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })]]);
  let detailCalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      detailCalls++;
      if (id === 'promoter-a' && detailCalls === 1) return { data: details.get('promoter-a') };
      throw { status: 503, type: 'dependency-unavailable' };
    },
  });
  const rt = await boot(api);
  assert.match(rt.text(), /가 파트너/);

  await rt.clickText('판매자 정보');
  assert.match(rt.text(), /검토 중인 변경 요청/);
  await rt.clickText('승인');
  await rt.fireChange((n) => n.type === 'textarea' && n.props.id === 'seller-review-reason', '증빙을 확인했습니다.', 'internal reason');
  await rt.clickText('승인하기');

  const text = rt.text();
  assert.match(text, /판매자 정보 변경 요청을 승인했습니다\./);
  assert.match(text, /바뀐 정보를 다시 읽지 못했습니다/);
  assert.doesNotMatch(text, /검토 중인 변경 요청/);
  assert.match(text, /검토할 판매자 정보 변경 요청이 없습니다\./);
  assert.equal(rt.hasButton('승인'), false, '승인 단추가 남아 있다');
  assert.equal(rt.hasButton('반려'), false, '반려 단추가 남아 있다');
  assert.match(text, /seller@example\.test/, '같은 파트너의 나머지 상세가 사라졌다');
  assert.match(rt.bannerTexts().map(textOfBanner).join(' '), /바뀐 정보를 다시 읽지 못했습니다/);
});

test('F-07-9 IR-04 다른 사람이 먼저 결정한 409 알림 뒤 상세 다시 읽기가 503이어도 그 알림을 유지하고 다시 읽기 실패 글을 붙인다', async () => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })]]);
  let detailCalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      detailCalls++;
      if (id === 'promoter-a' && detailCalls === 1) return { data: details.get('promoter-a') };
      throw { status: 503, type: 'dependency-unavailable' };
    },
    async createOpsPromoterSellerProfileChangeDecision() {
      throw { status: 409, type: 'seller-change-decided', extensions: { decidedStatus: 'REJECTED', decidedReasonCategory: 'REGISTRY_MISMATCH' } };
    },
  });
  const rt = await boot(api);

  await rt.clickText('판매자 정보');
  await rt.clickText('반려');
  await rt.fireChange((n) => n.type === 'select' && n.props.id === 'seller-review-category', 'OTHER', 'rejection category');
  await rt.fireChange((n) => n.type === 'textarea' && n.props.id === 'seller-review-reason', '증빙이 다릅니다.', 'internal reason');
  await rt.clickText('반려하기');

  const text = rt.text();
  assert.match(text, /이미 반려된 요청입니다/);
  assert.match(text, /등록 정보와 다름/);
  assert.match(text, /바뀐 정보를 다시 읽지 못했습니다/);
  assert.doesNotMatch(text, /검토 중인 변경 요청/);
  assert.match(text, /검토할 판매자 정보 변경 요청이 없습니다\./);
  assert.match(rt.bannerTexts().map(textOfBanner).join(' '), /이미 반려된 요청입니다/);
});

test('F-07-9 IR-05 다른 파트너를 고르면 앞 파트너의 알림을 비운다', async () => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([
    ['promoter-a', detailOf('promoter-a', '가 파트너', { pendingSellerChange: PENDING_A })],
    ['promoter-b', detailOf('promoter-b', '나 파트너')],
  ]);
  let detailACalls = 0;
  const api = baseApi(promoters, details, {
    async getOpsPromoter(id) {
      if (id === 'promoter-a') {
        detailACalls++;
        return { data: detailACalls === 1 ? details.get('promoter-a') : detailOf('promoter-a', '가 파트너') };
      }
      return { data: details.get(id) };
    },
  });
  const rt = await boot(api);

  await rt.clickText('판매자 정보');
  await rt.clickText('승인');
  await rt.fireChange((n) => n.type === 'textarea' && n.props.id === 'seller-review-reason', '증빙을 확인했습니다.', 'internal reason');
  await rt.clickText('승인하기');
  assert.ok(rt.bannerTexts().some((t) => t.includes('판매자 정보 변경 요청을 승인했습니다.')), '앞 파트너의 결정 알림이 없다');

  await rt.clickText('나 파트너');
  const after = rt.text();
  assert.doesNotMatch(after, /판매자 정보 변경 요청을 승인했습니다\./);
  assert.equal(rt.bannerTexts().some((t) => t.includes('판매자 정보 변경 요청을 승인했습니다.')), false, '앞 파트너의 알림이 남아 있다');
  assert.match(after, /나 파트너/);
});

test('F-07-9 IR-05 파트너사 등록 성공 글은 새 파트너를 고를 때 남긴다', async () => {
  const promoters = [promoter('promoter-a', '가 파트너'), promoter('promoter-b', '나 파트너')];
  const details = new Map([
    ['promoter-a', detailOf('promoter-a', '가 파트너')],
    ['promoter-b', detailOf('promoter-b', '나 파트너')],
  ]);
  const api = baseApi(promoters, details, {
    async createOpsPromoter(body) {
      const created = detailOf('promoter-c', body.legalName);
      promoters.push(promoter('promoter-c', body.legalName));
      details.set('promoter-c', created);
      return { data: created };
    },
  });
  const rt = await boot(api);

  await rt.clickText('파트너사 등록');
  await rt.fireChange(
    (n) => n.type === 'input' && findEnclosingLabelText(rt.tree(), n) === '상호',
    '(주)새파트너',
    'create legal name',
  );
  await rt.clickText('등록');

  const text = rt.text();
  assert.ok(rt.bannerTexts().some((t) => t.includes('파트너사와 첫 계약을 등록했습니다.')), '등록 성공 알림이 사라졌다');
  assert.match(text, /\(주\)새파트너/);
});

function findEnclosingLabelText(tree, target) {
  const walk = (node, labelText = null) => {
    if (!node || typeof node === 'string') return undefined;
    if (Array.isArray(node)) {
      for (const child of node) {
        const found = walk(child, labelText);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    if (node === target) return labelText;
    const nextLabel = node.type === 'label' ? textOfTree(node).replace(/\s+/g, ' ').trim() : labelText;
    return walk(node.children, nextLabel);
  };
  return walk(tree);
}
