// 순수 선착순(로비 셔플도 오픈 직후 묶음도 끈 회차)을 켜는 시험 값의 판정(ADR-0459 결정 6·7, docs/features/queue-admission.md §1 '정렬 설정 두 값').
// queue-svc와 admission-ctrl이 같은 회차를 같게 읽어야 하므로 판정은 여기 하나다. 비교 측정(MSR-040)의 기준선이고 운영 구성이 아니다.

/** 시험 값의 이름. 공용 차트와 입장 정책(peaket-pod-baseline)도 이 이름을 막는다(ADR-0459 결정 8) */
export const PLAIN_FIFO_ENV = 'PEAKET_TEST_PLAIN_FIFO';
const PLAIN_FIFO_ENVS = ['local', 'ci'];

/** 켜졌으면 true. local·ci가 아니면 값과 상관없이 이름이 있기만 해도 던진다(값을 잘못 읽어 운영이 조용히 켜지지 않게) */
export function plainFifoFromEnv(env: Record<string, string | undefined>): boolean {
  const raw = env[PLAIN_FIFO_ENV];
  if (raw === undefined) return false;
  if (!PLAIN_FIFO_ENVS.includes(env.PEAKET_ENV ?? '')) throw new Error(`${PLAIN_FIFO_ENV}는 local·ci에서만 둔다. 빈 글자나 0이어도 지운다(지금 PEAKET_ENV: '${env.PEAKET_ENV ?? ''}', ADR-0459)`);
  if (raw !== '' && raw !== '1') throw new Error(`${PLAIN_FIFO_ENV}는 1이나 빈 글자만 받는다: '${raw}'(지금 PEAKET_ENV: '${env.PEAKET_ENV}', ADR-0459)`);
  return raw === '1';
}
