// 15시 만료의 밀림 지표(settlement §11, F-06-3 IR-02, ADR-0452)와 미승인 묶음 지표(F-06-3-notice, ADR-0468).
// registers: [], register(registry)로 붙인다.
// - ops_payout_expiry_open{state}: 답을 모르는 묶음(unconfirmed)과 만료는 확인했지만 알림·경보를 다 보내지 못한 묶음(undelivered)의 수
// - ops_payout_expiry_open_oldest_seconds{state}: 그 가운데 가장 오래된 것이 머문 시간(초, 없으면 0). 경보 payout_expiry_attempt_stuck이 읽는다
// - settlement_batch_unapproved{pg}: 미룬 지급일(KST)이 아직 지나지 않은 미승인 묶음 수. 두 결제사를 늘 내고 없다면 0이다. 경보가 pg로만 묶는다
// 게이지들은 긁힐 때 원장을 한 번 읽어 낸다(파드 여럿이 같은 값을 낸다, 경보가 max로 묶는다). 이름표는 state·pg뿐이다(묶음·판매자 ID 없음).
// 읽기에 실패하면 직전 값을 두고 onError만 부른다(긁기 실패로 번지지 않는다).
import { Gauge, type Registry } from '@peaket/platform';
import { kstDateOf } from '../domain/payout-expiry.js';
import type { PayoutExpiryAttempt, PayoutExpiryBacklog, PayoutExpiryLedger } from '../domain/ports.js';

const STATES = ['unconfirmed', 'undelivered'] as const;
const PGS = ['TOSS', 'PORTONE'] as const;
/** 긁기 한 번 안에서 게이지들이 같은 DB 읽기를 쓰는 시간(법정 자료 추출 지표와 같다) */
const SNAPSHOT_REUSE_MS = 5_000;

export class PromPayoutExpirySignals {
  readonly #open: Gauge<'state'>;
  readonly #oldest: Gauge<'state'>;
  readonly #unapproved: Gauge<'pg'>;
  #pending: Promise<void> | undefined;
  #startedAtMs = 0;

  constructor(
    private readonly source: Pick<PayoutExpiryLedger, 'backlog' | 'listUnapproved'>,
    private readonly o: { readonly now?: () => number; readonly onError?: (err: unknown) => void } = {},
  ) {
    const collect = () => this.#refresh();
    this.#open = new Gauge({ name: 'ops_payout_expiry_open', help: '15시 만료 가운데 답을 모르거나(unconfirmed) 알림·경보를 다 보내지 못한(undelivered) 묶음 수', labelNames: ['state'] as const, registers: [], collect });
    this.#oldest = new Gauge({ name: 'ops_payout_expiry_open_oldest_seconds', help: '그 묶음 가운데 가장 오래된 것이 그 상태로 머문 초(없으면 0)', labelNames: ['state'] as const, registers: [], collect });
    this.#unapproved = new Gauge({ name: 'settlement_batch_unapproved', help: '미룬 지급일이 아직 지나지 않은 미승인 지급 묶음 수(결제사별)', labelNames: ['pg'] as const, registers: [], collect });
  }

  /** 한 번 읽어 게이지들에 넣는다. 한 번 긁는 동안(5초 안)의 다른 게이지 호출은 같은 읽기를 쓴다 */
  #refresh(): Promise<void> {
    const now = this.o.now?.() ?? Date.now();
    if (this.#pending && now - this.#startedAtMs < SNAPSHOT_REUSE_MS) return this.#pending;
    this.#startedAtMs = now;
    this.#pending = (async () => {
      try {
        const [backlog, unapproved] = await Promise.all([this.source.backlog(), this.source.listUnapproved(kstDateOf(now))]);
        this.#apply(backlog, now);
        this.#applyUnapproved(unapproved);
      } catch (err) {
        this.o.onError?.(err);
      }
    })();
    return this.#pending;
  }

  #apply(backlog: PayoutExpiryBacklog, now: number): void {
    for (const state of STATES) {
      const { count, oldestAtMs } = backlog[state];
      this.#open.set({ state }, count);
      this.#oldest.set({ state }, oldestAtMs === null ? 0 : Math.max(0, Math.floor((now - oldestAtMs) / 1000)));
    }
  }

  #applyUnapproved(rows: readonly PayoutExpiryAttempt[]): void {
    for (const pg of PGS) this.#unapproved.set({ pg }, rows.filter((r) => r.pg === pg).length);
  }

  register(registry: Registry): this {
    registry.registerMetric(this.#open);
    registry.registerMetric(this.#oldest);
    registry.registerMetric(this.#unapproved);
    return this;
  }
}
