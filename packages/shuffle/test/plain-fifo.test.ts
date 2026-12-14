// 순수 선착순(로비 셔플도 묶음도 끈 회차)을 켜는 시험 값의 판정(ADR-0459 결정 6·7, docs/features/queue-admission.md §1 '정렬 설정 두 값').
// local·ci에서 글자 1일 때만 켜지고, 그 밖의 환경에서는 이름이 있기만 해도 시작을 거절한다.
import { expect, test } from 'vitest';
import { PLAIN_FIFO_ENV, plainFifoFromEnv } from '../src/index.js';

const NAME = 'PEAKET_TEST_PLAIN_FIFO';
const envOf = (peaketEnv: string | undefined, value?: string): Record<string, string | undefined> => ({
  ...(peaketEnv === undefined ? {} : { PEAKET_ENV: peaketEnv }),
  ...(value === undefined ? {} : { [NAME]: value }),
});

test('MSR-040 ⑫ 순수 선착순 시험 값은 local·ci에서 1일 때만 켜진다', () => {
  expect(PLAIN_FIFO_ENV).toBe(NAME);
  for (const env of ['local', 'ci']) {
    expect(plainFifoFromEnv(envOf(env)), `${env} 이름 없음`).toBe(false);
    // 이름만 있고 값이 undefined인 것은 이름이 없는 것과 같다(process.env에는 이런 칸이 없다)
    expect(plainFifoFromEnv({ PEAKET_ENV: env, [NAME]: undefined }), `${env} undefined`).toBe(false);
    expect(plainFifoFromEnv(envOf(env, '')), `${env} 빈 글자`).toBe(false);
    expect(plainFifoFromEnv(envOf(env, '1')), `${env} 1`).toBe(true);
    for (const bad of ['0', 'true', 'yes', ' 1', '1 ', '11', 'on']) {
      expect(() => plainFifoFromEnv(envOf(env, bad)), `${env} '${bad}'`).toThrow(NAME);
    }
  }
});

test('MSR-040 ⑫ 그 밖의 환경은 이름이 있기만 해도 거절하고 오류 글에 이름과 지금 환경이 든다', () => {
  for (const env of ['demo', 'staging', 'prod', 'LOCAL', 'CI', 'production', 'local ', 'test', '']) {
    expect(plainFifoFromEnv(envOf(env)), `'${env}' 이름 없음`).toBe(false);
    for (const value of ['1', '0', '', 'true', ' 1']) {
      expect(() => plainFifoFromEnv(envOf(env, value)), `'${env}' 값 '${value}'`).toThrow(NAME);
      if (env !== '') expect(() => plainFifoFromEnv(envOf(env, value)), `'${env}' 값 '${value}'의 환경 이름`).toThrow(env.trim());
    }
  }
  // PEAKET_ENV가 빠지면 운영으로 본다
  expect(plainFifoFromEnv({})).toBe(false);
  for (const value of ['1', '0', '']) expect(() => plainFifoFromEnv(envOf(undefined, value)), `환경 없음 값 '${value}'`).toThrow(NAME);
});
