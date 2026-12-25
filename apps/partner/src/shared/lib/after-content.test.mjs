import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

let copy = 0;
let idle;
let frames;
const load = () => import(`./after-content.ts?n=${(copy += 1)}`);
/** 약속이 풀렸는가 */
const settled = (p) => Promise.race([p.then(() => true), new Promise((r) => setImmediate(() => r(false)))]);
const run = (list) => list.splice(0).forEach((f) => f());

beforeEach(() => {
  idle = [];
  frames = [];
  globalThis.requestIdleCallback = (f) => idle.push(f);
  globalThis.requestAnimationFrame = (f) => frames.push(f);
});
afterEach(() => {
  delete globalThis.requestIdleCallback;
  delete globalThis.requestAnimationFrame;
});

test('F-07-12 급하지 않은 셸의 값은 한가해진 뒤 그림이 한 번 나갈 때까지 기다리고, 그다음부터는 바로 부른다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { afterContent } = await load();
  const first = afterContent();
  const together = afterContent();
  assert.equal(idle.length, 1, '여럿이 불러도 한 번만 기다린다');
  run(idle);
  assert.equal(await settled(first), false, '한가해도 아직 그리지 않았다');
  run(frames);
  assert.equal(await settled(first), false, '지금 그리는 프레임이다');
  run(frames);
  t.mock.timers.tick(299);
  assert.equal(await settled(first), false, '그린 직후에는 틈을 둔다');
  t.mock.timers.tick(1);
  assert.deepEqual(await Promise.all([settled(first), settled(together), settled(afterContent())]), [true, true, true]);
  assert.equal(idle.length, 0, '다시 기다리지 않는다');
});

test('F-07-12 계속 바쁘거나 숨긴 탭이라 그리지 않아도 1초 뒤에는 부른다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { afterContent } = await load();
  const first = afterContent();
  t.mock.timers.tick(999);
  assert.equal(await settled(first), false);
  t.mock.timers.tick(1);
  assert.equal(await settled(first), true);
});

test('F-07-12 한가한 때를 알리지 않는 브라우저에서는 바로 부른다', async () => {
  delete globalThis.requestIdleCallback;
  const { afterContent } = await load();
  assert.equal(await settled(afterContent()), true);
});
