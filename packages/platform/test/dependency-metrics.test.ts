// 외부 제공자 호출 지표(docs/observability.md §5 '외부 의존 신호', ADR-0049·0653). SEV2 경보와 관제 '본인확인·사람 확인' 위젯이 이 수를 읽는다.
import { beforeEach, expect, test } from 'vitest';
import { DEPENDENCY_METRICS, measureDependency } from '../src/index.js';

beforeEach(() => {
  DEPENDENCY_METRICS.requests.reset();
  DEPENDENCY_METRICS.duration.reset();
});

const counts = async () =>
  Object.fromEntries(
    (await DEPENDENCY_METRICS.requests.get()).values.map(({ labels, value }) => {
      const { dependency, outcome }: Partial<Record<string, string | number>> = labels;
      return [`${dependency}:${outcome}`, value];
    }),
  );
const failWith = (err: unknown) => async () => {
  throw err;
};

test('ADR-0653 성공·제공자 오류·시간 초과를 갈라 세고, 결과와 오류를 그대로 돌려준다', async () => {
  expect(await measureDependency('human-check', async () => 'answer')).toBe('answer');
  const broken = new Error('503');
  await expect(measureDependency('human-check', failWith(broken))).rejects.toBe(broken);
  await expect(measureDependency('human-check', failWith(new DOMException('late', 'TimeoutError')))).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(await counts()).toEqual({ 'human-check:ok': 1, 'human-check:error': 1, 'human-check:timeout': 1 });
  const observed = (await DEPENDENCY_METRICS.duration.get()).values.find((v) => v.metricName === 'dependency_request_duration_seconds_count');
  expect(observed?.value).toBe(3);
});

test('ADR-0653 이용자 탓인 오류는 제공자가 답한 것이라 실패로 세지 않는다', async () => {
  await expect(measureDependency('identity-provider', failWith(new RangeError('잘못된 값')), (err) => !(err instanceof RangeError))).rejects.toBeInstanceOf(RangeError);
  expect(await counts()).toEqual({ 'identity-provider:ok': 1 });
});
