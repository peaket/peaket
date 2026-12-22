// 파트너 긴급 공지(ADR-0518, SCR-062) 시험의 공용 운전대. 계획 docs/review/plans/FEAT-partner-urgent-notice-2026-12-22.md §2·§6.
// 앞 묶음의 무대(partner-inbox-support.ts)에 내부 입구 하나와 읽지 않은 수의 urgent, 판매자마다 받은 메일을 더한다. 가짜는 시계·메일 대행·identity 판정뿐이다.
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { PARTNER_NOTICE_STORE, type PartnerNoticeStore } from '../src/modules/notify/index.js';
import { bodyOf, type Driver, driverOf, INTERNAL_TOKEN, type Item, type Person, type Review, type Stage } from './partner-inbox-support.js';

export const URGENT_PATH = '/internal/v1/notify/partner-urgent-notices';
export const KIND = 'URGENT_NOTICE';
export const tokenHeader: Person = { 'x-peaket-internal-token': INTERNAL_TOKEN };
export const TITLE = '결제 확정이 늦어지고 있습니다';
export const BODY = '결제 대행사 응답이 늦습니다.\n파트너께서 하실 일은 없습니다.';

/** 메일을 받을 수 있는 판매자. 주소가 저마다 달라 누구에게 갔는지 안다 */
export interface MailedSeller {
  readonly id: string;
  readonly email: string;
}

export function urgentDriverOf(stage: Stage) {
  const d: Driver = driverOf(stage);
  /** ops-svc가 보내는 공지 한 건. 기본은 전체 대상, 팝업과 이메일, 지금 보낸 것이다. undefined로 덮은 칸은 JSON에서 빠진다 */
  const notice = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    noticeId: randomUUID(),
    targetKind: 'ALL',
    phase: 'OCCURRED',
    title: TITLE,
    body: BODY,
    channels: ['CONSOLE_POPUP', 'EMAIL'],
    sentAt: d.now().toISOString(),
    ...over,
  });
  const post = (body: unknown, headers: Person = tokenHeader) => d.call('POST', URGENT_PATH, headers, body);
  return {
    ...d,
    notice,
    /** 그 회차의 파트너에게 보내는 칸 */
    toRound: (r: Pick<Review, 'eventId'>) => ({ targetKind: 'EVENT', eventId: r.eventId }),
    post,
    /** 받아들여진 공지. 받은 판매자 수를 준다 */
    async accepted(body: unknown): Promise<number> {
      const r = await post(body);
      expect(r.statusCode, r.payload).toBe(202);
      const reply = bodyOf<{ recipientCount: number }>(r);
      expect(Object.keys(reply)).toEqual(['recipientCount']);
      return reply.recipientCount;
    },
    async mailed(): Promise<MailedSeller> {
      const email = `owner-${randomUUID()}@haeoreum.example`;
      return { id: await d.seller(email), email };
    },
    /** 한 바퀴 돌린 뒤 이 주소가 지금까지 받은 메일 */
    async mailsTo(email: string) {
      await d.mailRound();
      return d.mail.sent.filter((m) => m.to === email);
    },
    /** 최근 24시간에 보내지 못하고 끝난 메일 수(운영 지표의 원천) */
    undelivered: async (): Promise<number> => (await stage.svc.app.get<PartnerNoticeStore>(PARTNER_NOTICE_STORE).backlog(d.now())).undelivered,
    /** 읽지 않은 수의 답에 실린 '지금 띄울 공지' */
    async urgent(me: Person): Promise<Item | null | undefined> {
      const r = await d.unread(me);
      expect(r.statusCode, r.payload).toBe(200);
      return bodyOf<{ urgent?: Item | null }>(r).urgent;
    },
    /** 그 판매자의 긴급 공지 줄(새것부터) */
    notices: async (sellerId: string): Promise<Item[]> => (await d.items(d.person(sellerId))).filter((i) => i.kind === KIND),
  };
}
export type UrgentDriver = ReturnType<typeof urgentDriverOf>;
