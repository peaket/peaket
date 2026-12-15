// F-06-3-notice 파트너 알림 게이지 둘(notify §11 '파트너 알림 메일이 간다').
// 게이지는 긁힐 때 원장을 읽어 낸다(워커가 꺼진 파드에서도 나온다). 읽기 실패면 직전 값을 두고 onError만 부른다.
// 이름표는 없다. 받는 주소·판매자 ID·묶음 ID를 넣지 않는다.
import { Gauge, type Registry } from '@peaket/platform';
import type { PartnerNoticeBacklog, PartnerNoticeStore } from '../domain/partner-notice.js';

/** 긁기 한 번(5초 안)에 두 게이지가 같은 원장 읽기를 쓴다 */
const SNAPSHOT_REUSE_MS = 5_000;

export class PromPartnerNoticeSignals {
  readonly #oldestOpen: Gauge;
  readonly #undelivered: Gauge;
  #pending: Promise<void> | undefined;
  #startedAtMs = 0;

  constructor(
    private readonly source: Pick<PartnerNoticeStore, 'backlog'>,
    private readonly o: { readonly now?: () => number; readonly onError?: (err: unknown) => void } = {},
  ) {
    const collect = () => this.#refresh();
    this.#oldestOpen = new Gauge({
      name: 'notify_partner_oldest_open_seconds',
      help: '파트너 알림 원장에서 처리 중인 가장 오래된 행의 나이(초, 없으면 0)',
      registers: [],
      collect,
    });
    this.#undelivered = new Gauge({
      name: 'notify_partner_undelivered',
      help: '최근 24시간 [가정]에 DEAD·EXPIRED로 끝난 파트너 알림 수',
      registers: [],
      collect,
    });
  }

  #refresh(): Promise<void> {
    const now = this.o.now?.() ?? Date.now();
    if (this.#pending && now - this.#startedAtMs < SNAPSHOT_REUSE_MS) return this.#pending;
    this.#startedAtMs = now;
    this.#pending = (async () => {
      try {
        this.#apply(await this.source.backlog(new Date(now)), now);
      } catch (err) {
        this.o.onError?.(err);
      }
    })();
    return this.#pending;
  }

  #apply(backlog: PartnerNoticeBacklog, now: number): void {
    const seconds = backlog.oldestOpenAt === null ? 0 : Math.max(0, Math.floor((now - backlog.oldestOpenAt.getTime()) / 1000));
    this.#oldestOpen.set(seconds);
    this.#undelivered.set(backlog.undelivered);
  }

  register(registry: Registry): this {
    for (const m of [this.#oldestOpen, this.#undelivered]) registry.registerMetric(m);
    return this;
  }
}
