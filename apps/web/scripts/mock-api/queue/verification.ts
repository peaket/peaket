// 추가 검증(SCR-009, ADR-0259)의 규칙: 상태 읽기, 제출, 이의. HTTP도 MSW도 모른다
import { randomUUID } from 'node:crypto';
import { reject } from '../shared/rejection.ts';
import type { QueueOptions } from './options.ts';

const GRACE_MS = 15 * 60_000;

type Appeal = { appealId: string; receivedAt: string; text: string };
type VerificationRecord = {
  state: 'VERIFYING' | 'PASSED' | 'BLOCKED';
  reason: string;
  appeal: Appeal | null;
  via: 'CHALLENGE' | 'APPEAL' | null;
  /** 차례가 지난 뒤에 통과했다: 입장 확정이 차례를 기다리지 않는다 */
  afterTurn: boolean;
  passedAt: number;
  /** 첫 제출에 본인확인 재통과를 요구했다 */
  askedReverify: boolean;
};
export type Verification = ReturnType<typeof createVerification>;

/** 추가 검증 기록은 회차마다 하나다(이 가짜 API의 손님은 한 사람이다). CS 결과는 옵션 queueVerify가 정한다 */
export function createVerification({ now, options }: { now: () => number; options: QueueOptions }) {
  let record: VerificationRecord | undefined;
  const fresh = (reason: string): VerificationRecord => ({ state: 'VERIFYING', reason, appeal: null, via: null, afterTurn: false, passedAt: 0, askedReverify: false });

  function pass(r: VerificationRecord, via: 'CHALLENGE' | 'APPEAL', afterTurn: boolean) {
    Object.assign(r, { state: 'PASSED', via, afterTurn, passedAt: now() });
  }

  function current(): VerificationRecord {
    record ??= fresh('RAPID_REQUESTS');
    if (options.queueVerify === 'accepted' || options.queueVerify === 'accepted-after') {
      if (record.state !== 'PASSED') pass(record, 'APPEAL', options.queueVerify === 'accepted-after');
      record.appeal ??= { appealId: randomUUID(), receivedAt: new Date(now()).toISOString(), text: '' };
    } else if (options.queueVerify === 'rejected') record.state = 'BLOCKED';
    return record;
  }

  const graceUntil = (r: VerificationRecord) => (r.state === 'PASSED' && r.afterTurn ? new Date(r.passedAt + GRACE_MS).toISOString() : null);

  return {
    start(reason: string) {
      record = fresh(reason);
    },

    /** 추가 검증을 시작한 적이 있거나 옵션이 켰으면 그 기록 */
    ifStarted: () => (record || options.queueAdmit === 'verifying' || options.queueVerify === 'rejected' ? current() : undefined),

    view() {
      const r = current();
      return { state: r.state, verificationReason: r.reason, passedVia: r.state === 'PASSED' ? r.via : null, graceUntil: graceUntil(r), appeal: r.appeal };
    },

    /** 이미 통과했으면 그 결과. 막힌 대기표는 거절한다 */
    passed() {
      const r = current();
      if (r.state === 'BLOCKED') reject('queue-ticket-removed', { removeReason: 'BLOCKED' });
      return r.state === 'PASSED' ? { graceUntil: graceUntil(r) } : undefined;
    },

    /** 이의는 한 대기 참여에 한 번이다: 이미 접수했으면 처음 값을 준다(B-T10 ①) */
    appeal(text: string) {
      const r = current();
      r.appeal ??= { appealId: randomUUID(), receivedAt: new Date(now()).toISOString(), text: text.normalize('NFC') };
      return { appealId: r.appeal.appealId, receivedAt: r.appeal.receivedAt };
    },

    /** 확인 토큰 제출. 첫 제출은 본인확인 재통과 전으로 본다(화면이 토큰을 받자마자 보내 본 것) */
    submit({ afterTurn }: { afterTurn: boolean }): 'REVERIFY_REQUIRED' | 'PASSED' {
      const r = current();
      if (!r.askedReverify) {
        r.askedReverify = true;
        return 'REVERIFY_REQUIRED';
      }
      pass(r, 'CHALLENGE', afterTurn);
      return 'PASSED';
    },
  };
}
