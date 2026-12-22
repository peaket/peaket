// 끝난 회차 취소·연기 요청(확정·반려)을 파트너 알림으로 보내는 고리(ADR-0517 결정 3, transfer-refund §5).
// 판정 코드는 이 일을 부르지도 기다리지도 않는다. 고리가 요청의 상태로 보낼 것을 고르므로, 옛 판의 파드나 죽은 파드가 끝낸 요청도 이어 보낸다.
// 자리를 잡고(다음 볼 시각) → DB 연결을 놓고 → 보내고 → 답을 받은 뒤 '보냄'을 적는다. 답을 잃어 다시 보내도 core-svc가 같은 요청·같은 결과를 한 줄로 만든다.
import {
  DECISION_NOTICE_BATCH,
  DECISION_NOTICE_OVERDUE_MS,
  DECISION_NOTICE_REJECTED_RETRY_MS,
  DECISION_NOTICE_RETRY_MS,
  DecisionNoticeRejected,
  type DecisionNoticeDue,
  type DecisionNoticeSender,
  type DecisionNoticeStore,
} from '../domain/ports.js';

export interface DecisionNoticesDeps {
  readonly store: DecisionNoticeStore;
  readonly sender: DecisionNoticeSender;
  readonly now: () => number;
  /** 지표 ops_event_cancellation_notice_failures_total(보내지 못할 때마다 하나) */
  readonly failures?: { inc(): void };
  readonly log?: { warn(obj: object, msg: string): void; error?(obj: object, msg: string): void };
}

const nameOf = (err: unknown): string => (err instanceof Error ? err.name : 'unknown');
/** 401은 토큰 교체가 어긋난 것이라 곧 풀린다. 나머지 4xx는 사람이 고쳐야 하는 계약 결함이다 */
const isContractDefect = (err: unknown): err is DecisionNoticeRejected => err instanceof DecisionNoticeRejected && err.status !== 401;

export class DecisionNotices {
  constructor(private readonly d: DecisionNoticesDeps) {}

  /** 고리 한 바퀴. 던지지 않는다(저장소 실패는 경고 뒤 다음 바퀴) */
  async retry(): Promise<void> {
    let due: readonly DecisionNoticeDue[];
    try {
      due = await this.d.store.claimDecisionNotices(this.d.now(), DECISION_NOTICE_BATCH, DECISION_NOTICE_RETRY_MS);
    } catch (err) {
      this.d.log?.warn({ event: 'event-cancellation-notice-claim-failed', err: nameOf(err) }, 'event-cancellation-notice-claim-failed: 보낼 판정 알림을 읽지 못했다(다음 바퀴)');
      return;
    }
    // 함께 보내 한 바퀴가 호출 한도(3초) 안에 끝나게 한다. 차례로 보내면 core가 답하지 않을 때 잡아 둔 1분을 넘겨 다른 파드가 또 잡는다
    await Promise.all(due.map((n) => this.#send(n)));
  }

  async #send({ notice, decidedAtMs }: DecisionNoticeDue): Promise<void> {
    try {
      await this.d.sender.send(notice);
    } catch (err) {
      await this.#failed(notice.requestId, decidedAtMs, err);
      return;
    }
    try {
      await this.d.store.markDecisionNoticeSent(notice.requestId, this.d.now());
    } catch (err) {
      this.d.log?.warn({ event: 'event-cancellation-notice-mark-failed', requestId: notice.requestId, err: nameOf(err) }, 'event-cancellation-notice-mark-failed: 판정 알림을 보냈다는 표시를 쓰지 못했다(다시 보낸다)');
    }
  }

  async #failed(requestId: string, decidedAtMs: number, err: unknown): Promise<void> {
    this.d.failures?.inc();
    const nowMs = this.d.now();
    const fields = { requestId, err: nameOf(err), ...(err instanceof DecisionNoticeRejected ? { status: err.status } : {}) };
    if (nowMs - decidedAtMs >= DECISION_NOTICE_OVERDUE_MS) {
      this.d.log?.error?.({ event: 'event-cancellation-notice-overdue', ...fields }, 'event-cancellation-notice-overdue: 판정 뒤 10분이 지나도 파트너 알림을 보내지 못했다');
    } else {
      this.d.log?.warn({ event: 'event-cancellation-notice-failed', ...fields }, 'event-cancellation-notice-failed: 판정 알림을 보내지 못했다(판정은 그대로, 다시 보낸다)');
    }
    if (!isContractDefect(err)) return;
    try {
      await this.d.store.deferDecisionNotice(requestId, nowMs + DECISION_NOTICE_REJECTED_RETRY_MS);
    } catch (deferErr) {
      this.d.log?.warn({ event: 'event-cancellation-notice-defer-failed', requestId, err: nameOf(deferErr) }, 'event-cancellation-notice-defer-failed: 다음 볼 시각을 미루지 못했다(1분 뒤 다시 보낸다)');
    }
  }
}
