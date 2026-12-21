// CMP-069 MediaUploader의 포스터 표시(계획 WI-09, ADR-0507). 상세 이미지만 받는 칸은 첫 줄도 포스터가 아니다.
// DOM 없이 부품을 부른다: react의 훅 넷만 상태를 기억하는 작은 실행부로 바꾸고, 그려진 요소의 onClick을 눌러 본다(콘솔 connected-notice 시험과 같은 방식).
// 초점 이동(useEffect)은 여기서 돌지 않는다.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

const REACT = `
const cells = []; let at = 0;
export const begin = (fresh) => { at = 0; if (fresh) cells.length = 0; };
export const useState = (init) => { const i = at++; if (!(i in cells)) cells[i] = typeof init === 'function' ? init() : init;
  return [cells[i], (v) => { cells[i] = typeof v === 'function' ? v(cells[i]) : v; }]; };
export const useRef = (v) => { const i = at++; return (cells[i] ??= { current: v }); };
export const useId = () => 'u' + at++;
export const useEffect = () => {};`;
register(
  `data:text/javascript,${encodeURIComponent(`
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ts = createRequire(${JSON.stringify(new URL('../../config/package.json', import.meta.url).href)})('typescript');
const REACT = ${JSON.stringify(REACT)};
export const resolve = (s, c, n) => (s === 'react' && c.parentURL?.endsWith('.tsx') || s === 'test:react' ? { url: 'test:react', format: 'module', shortCircuit: true } : n(s, c));
export const load = (u, c, n) => {
  if (u === 'test:react') return { format: 'module', source: REACT, shortCircuit: true };
  if (!u.endsWith('.tsx')) return n(u, c);
  const fileName = fileURLToPath(u);
  const { outputText } = ts.transpileModule(readFileSync(fileName, 'utf8'), { fileName, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  return { format: 'module', source: outputText, shortCircuit: true };
};`)}`,
);
const { begin } = await import('test:react');
const { MediaUploader } = await import('../src/components/MediaUploader/MediaUploader.tsx');

const items = (n) => Array.from({ length: n }, (_, i) => ({ id: `m${i}`, fileName: `${i}.png`, status: 'done', alt: `글 ${i}` }));
/** 그린 요소를 앞에서부터 모두 편다 */
const flat = (node) => (Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' ? [node, ...flat(node.props?.children)] : []);
const text = (node) => (Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : typeof node === 'string' || typeof node === 'number' ? String(node) : '');
function mount(props) {
  let fresh = true;
  const draw = () => {
    begin(fresh);
    fresh = false;
    return flat(MediaUploader(props));
  };
  return {
    badges: () => draw().filter((e) => e.type === 'li').map((li) => text(flat(li).find((e) => /^badge( badge-primary)?$/.test(e.props?.className ?? '')))),
    status: () => text(draw().find((e) => e.props?.role === 'status')),
    button: (label) => draw().find((e) => e.type === 'button' && (e.props['aria-label'] ?? text(e).trim()) === label),
  };
}

test('WI-09 ⑩ 기본은 지금처럼 첫 줄이 포스터이고, 맨 위로 옮기면 이제 포스터라고 알린다', () => {
  const m = mount({ items: items(3) });
  assert.deepEqual(m.badges(), ['포스터', '상세', '상세']);
  m.button('1.png 위로 이동').props.onClick();
  assert.equal(m.status(), '1.png을(를) 1번째로 옮겼습니다. 이제 포스터입니다');
  assert.deepEqual(m.badges(), ['포스터', '상세', '상세']);
});

test('WI-09 ⑪ posterFirst={false}면 모든 줄이 상세이고, 맨 위로 옮겨도 포스터라고 알리지 않는다', () => {
  const moved = [];
  for (const o of [{}, { onPick() {}, onMove: (...a) => moved.push(a) }]) {
    const m = mount({ items: items(3), posterFirst: false, ...o });
    assert.deepEqual(m.badges(), ['상세', '상세', '상세']);
    m.button('1.png 위로 이동').props.onClick();
    assert.equal(m.status(), '1.png을(를) 1번째로 옮겼습니다');
  }
  assert.deepEqual(moved, [['m1', 'up']]);
});

test('WI-09 ⑫ 고를 수 있는 장수는 기본이 포스터 1장 + maxDetail장이고, posterFirst={false}면 maxDetail장이다', () => {
  const closed = (n, o = {}) => Boolean(mount({ items: items(n), maxDetail: 10, onPick() {}, ...o }).button('파일 선택').props.disabled);
  assert.deepEqual([closed(10), closed(11)], [false, true]);
  assert.deepEqual([closed(9, { posterFirst: false }), closed(10, { posterFirst: false })], [false, true]);
});
