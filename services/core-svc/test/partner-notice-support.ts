// F-06-3-notice N-T38 시험의 공용 무대(시험 담당, 2026-12-14). 단위 시험 셋이 함께 쓴다.
// 정본: docs/features/notify.md §4.16·§11·§14 N-T38, docs/data.md partner_notification, docs/design/d5-screen-blueprint.md §6.10 '지급 연기 알림', ADR-0468.
// 진짜: AppModule(입구·워커·조립). 가짜: 메일 대행(FakeMailTransport), 시계, 원장의 메모리 구현(실제 표와 같은 계약은 partner-notice-store-contract.ts).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createService, fakeClock } from '@peaket/platform';
import { AppModule } from '../src/app.module.js';
import type { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeMailTransport, MemoryPartnerNoticeStore, PartnerNotificationWorker, type FanNotifyWiring } from '../src/modules/notify/index.js';
import { FakeIdentity, quiet } from './support.js';
import { OPTOUT_KEY } from './fan-notify-support.js';

export const KST = (local: string): number => Date.parse(`${local}+09:00`);
export const SEC = 1_000;
export const MIN = 60 * SEC;
/** 15시 만료 바로 뒤. 미룬 지급일은 2026-12-02(수)다 */
export const NOW = KST('2026-11-30T15:00:05');
export const PAYOUT_DATE = '2026-12-02';
export const INTERNAL_TOKEN = 'notice-core-internal';
export const PATH = '/internal/v1/notify/partner-events';

export const noticeIdOf = (batchId: string, promoterId: string): string => `payout-postponed:${batchId}:${promoterId}`;
export const noticeBody = (promoterId: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  noticeId: noticeIdOf(randomUUID(), promoterId),
  type: 'PAYOUT_POSTPONED',
  promoterId,
  payoutDate: PAYOUT_DATE,
  ...over,
});

/** d5 §6.10 문안. 날짜만 바뀐다 */
export const SUBJECT = '[PEAKET] 정산 지급일이 12월 2일(수)로 바뀌었습니다';
export const BODY =
  '지급 처리가 마감 시각까지 끝나지 않아 정산 지급일이 2026년 12월 2일(수)로 미뤄졌습니다. 정산서의 지급액은 바뀌지 않았고, 따로 하실 일은 없습니다. 자세한 내용은 파트너 콘솔의 정산 화면에서 확인해 주세요. 궁금한 점은 파트너 지원으로 문의해 주세요.';
/** 줄바꿈 자리는 정본이 정하지 않는다 */
export const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** 시험마다 새 서비스. mail에 null을 주면 조립이 만든 기본 전송기를 쓴다 */
export async function partnerNoticeStage(o: { mail?: FakeMailTransport | null; catalog?: MemoryCatalogRepository } = {}) {
  const store = new MemoryPartnerNoticeStore();
  const mail = o.mail === undefined ? new FakeMailTransport() : o.mail;
  const clock = fakeClock({ now: NOW });
  const wiring: FanNotifyWiring = { partnerNotices: store, optOutKey: OPTOUT_KEY, ...(mail ? { mail } : {}) };
  const env = { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN };
  const svc = await createService({ name: 'core-svc', module: AppModule.register({ memory: true, ...(o.catalog ? { catalog: o.catalog } : {}), notify: { fanNotify: wiring, env } }), env, clock, logDestination: quiet(), adminAuthz: new FakeIdentity() });
  const worker = svc.app.get(PartnerNotificationWorker);
  return {
    svc,
    store,
    /** 판매자 표의 이메일(보낼 때 읽는 값). null이면 비어 있다 */
    seller: (email: string | null = `owner-${randomUUID().slice(0, 8)}@seller.example`): string => {
      const id = randomUUID();
      store.emails.set(id, email);
      return id;
    },
    post: (body: unknown, token: string | null = INTERNAL_TOKEN) =>
      svc.http.inject({ method: 'POST', url: PATH, headers: { 'content-type': 'application/json', ...(token === null ? {} : { 'x-peaket-internal-token': token }) }, payload: JSON.stringify(body) }),
    /** 그 시각의 워커 한 바퀴 */
    round: async (atMs: number): Promise<void> => {
      clock.advance(atMs - clock.now());
      await worker.processRound(new Date(atMs));
    },
    row: (noticeId: string) => store.rows.get(noticeId),
  };
}
