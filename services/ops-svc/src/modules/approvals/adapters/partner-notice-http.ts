// F-06-3-notice 지급 연기(판매자) 알림을 core-svc 내부 입구로 넘기는 어댑터(ADR-0468 결정 1·3, 계획 §3.2).
// 받는 사람이 PARTNER면 core-svc에 중복 열쇠·종류·판매자 ID·미룬 지급일만 넘긴다. 주소는 core-svc가 보낼 때 읽는다.
// 202만 성공이고 나머지 답·연결 실패·시간 초과는 모두 던진다(저절로 다시 부르지 않고 로그 대역으로 물러나지 않는다).
// 받는 사람이 관리 계정·역할이면 이 기능의 대상이 아니므로 fallback(로그 대역)에 넘긴다.
import type { ExternalHttpClient, PlatformLogger } from '@peaket/platform';
import type { ApprovalNotifier } from '../domain/lifecycle-ports.js';

const PATH = '/internal/v1/notify/partner-events';
/** core-svc 파트너 알림 입구의 시간 한도 [가정](계획 §3.2). 공용 클라이언트 상한보다 작게 둔다 */
export const PARTNER_NOTICE_TIMEOUT_MS = 3_000;

export class HttpPartnerNoticeNotifier implements ApprovalNotifier {
  constructor(
    private readonly core: Pick<ExternalHttpClient, 'request'> | undefined,
    private readonly internalToken: string | undefined,
    private readonly fallback: ApprovalNotifier,
    private readonly logger: PlatformLogger,
  ) {}

  async send(i: Parameters<ApprovalNotifier['send']>[0]): Promise<void> {
    if (i.recipient.kind !== 'PARTNER') return this.fallback.send(i);
    const dedupeKey = i.dedupeKey;
    if (!this.core) throw new Error(`core-svc 파트너 알림 주소가 없다 (${dedupeKey ?? 'no-key'})`);
    if (!dedupeKey || !i.payoutDate) throw new Error(`파트너 알림 필수 값이 없다 (${dedupeKey ?? 'no-key'})`);
    if (i.event !== 'PAYOUT_POSTPONED') throw new Error(`지원하지 않는 파트너 알림이다 (${dedupeKey})`);
    let res: Response;
    try {
      res = await this.core.request({
        method: 'POST',
        path: PATH,
        headers: {
          'content-type': 'application/json',
          ...(this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {}),
        },
        body: JSON.stringify({
          noticeId: dedupeKey,
          type: 'PAYOUT_POSTPONED',
          promoterId: i.recipient.promoterId,
          payoutDate: i.payoutDate,
        }),
        timeoutCapMs: PARTNER_NOTICE_TIMEOUT_MS,
      });
    } catch (e) {
      const name = e instanceof Error ? e.name : 'unknown';
      this.logger.warn({ dedupeKey, status: null, error: name }, 'core-svc 파트너 알림 요청이 실패했다');
      throw new Error(`core-svc partner notice request failed: ${name} (${dedupeKey})`);
    }
    if (res.status !== 202) {
      await res.text().catch(() => '');
      this.logger.warn({ dedupeKey, status: res.status }, 'core-svc 파트너 알림이 202가 아닌 답을 주었다');
      throw new Error(`core-svc partner notice rejected: HTTP ${res.status} (${dedupeKey})`);
    }
    await res.text().catch(() => '');
  }
}
