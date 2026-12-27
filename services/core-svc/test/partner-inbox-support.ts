// 파트너 콘솔 알림함(ADR-0509, SCR-062) 시험의 공용 무대. 계획 docs/review/plans/FEAT-partner-inbox-2026-12-22.md §5.
// 메모리(test/partner-inbox.http.test.ts)와 실제 PostgreSQL(test-int/partner-inbox.int.test.ts)이 같은 운전대(driverOf)와 같은 사례(partner-inbox-contract.ts)를 쓴다.
// 알림함의 저장소·포트 이름은 정하지 않는다. 원천도 읽기도 이미 있는 입구(HTTP 경로와 웹훅 발송기 한 바퀴)로만 다룬다.
// 가짜: 웹훅 전송(WebhookTransport)과 메일 대행, 시계, identity GetAdminAuthz뿐이다.
import 'reflect-metadata';
import { createService, type FakeClock, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository } from '../src/modules/catalog/index.js';
import { FakeMailTransport, MemoryPartnerNoticeStore, MemoryWebhookStore, PartnerNotificationWorker, WebhookDispatcher } from '../src/modules/notify/index.js';
import { WEBHOOK_TRANSPORT, type WebhookTransport } from '../src/modules/notify/domain/ports.js';
import { OPTOUT_KEY } from './fan-notify-support.js';
import { publishLayout } from './published-layout.js';
import { FakeIdentity, quiet } from './support.js';

export const SEC = 1_000;
export const DAY = 24 * 3_600 * SEC;
export const INTERNAL_TOKEN = 'partner-inbox-internal';
/** 2026-12-22(화) 11:00 KST */
export const START = Date.parse('2026-12-22T11:00:00+09:00');
export const EMAIL = 'owner.park@haeoreum.example';
/** 이 시각의 KST 날짜(YYYY-MM-DD) */
export const kstDay = (ms: number): string => new Date(ms + 9 * 3_600 * SEC).toISOString().slice(0, 10);

export type Service = Awaited<ReturnType<typeof createService>>;
export type Person = Record<string, string>;
export interface Review {
  readonly sellerId: string;
  readonly productionId: string;
  readonly eventId: string;
  readonly title: string;
}
export interface Item {
  notificationId: string;
  kind: string;
  vars: Record<string, unknown>;
  targetId: string | null;
  createdAt: string;
  readAt: string | null;
}
export interface Page {
  items: Item[];
  nextCursor: string | null;
}

/** 저장소마다 다른 것: 심기뿐이다. 심은 뒤의 일은 모두 서비스의 입구로 한다 */
export interface Seeds {
  /** 운영자가 잇는 공연장 */
  readonly placeId: string;
  seller(id: string, email: string | null): Promise<void>;
  /** 판매 승인 대기(SUBMITTED) 공연 하나. approvedAt이 있으면 이미 승인된 공연의 변경 승인이다 */
  submitted(r: Review, approvedAt: Date | null): Promise<void>;
  /** 끝난 심사를 다시 요청한 상태(SUBMITTED)로 되돌린다. 승인 이력은 남긴다 */
  resubmit(r: Review, at: Date): Promise<void>;
  /** 끝난 배달(DEAD) 여러 줄 */
  dead(endpointId: string, count: number, finishedAt: Date): Promise<void>;
  /** 여섯 번 실패해 마지막(일곱 번째) 시도만 남은 배달 하나 */
  lastTry(endpointId: string, dueAt: Date): Promise<string>;
}

export interface Stage {
  readonly svc: Service;
  readonly identity: FakeIdentity;
  readonly clock: FakeClock;
  readonly mail: FakeMailTransport;
  readonly seeds: Seeds;
}

const json = (h: Person): Person => ({ ...h, 'content-type': 'application/json' });
export const bodyOf = <T = Record<string, unknown>>(r: { payload: string }): T => JSON.parse(r.payload) as T;
export const typeOf = (r: { payload: string }): string => String(bodyOf(r)['type']).split('/').at(-1)!;

/** 두 저장소가 함께 쓰는 운전대. 이름은 사람이 하는 일이다 */
export function driverOf(s: Stage) {
  const { svc, identity, clock, seeds } = s;
  const dispatcher = svc.app.get(WebhookDispatcher);
  const send = vi.spyOn(svc.app.get<WebhookTransport>(WEBHOOK_TRANSPORT), 'send').mockResolvedValue({ status: 500 });
  const now = (): Date => new Date(clock.now());
  const call = (method: 'GET' | 'POST' | 'PATCH', url: string, headers: Person, body?: unknown) =>
    svc.http.inject({ method, url, headers: body === undefined ? headers : json(headers), ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  const op = identity.ops('operator');

  const d = {
    ...s,
    /** 웹훅 수신 쪽의 답. 기본은 500이다 */
    send,
    now,
    call,
    async seller(email: string | null = EMAIL): Promise<string> {
      const id = randomUUID();
      await seeds.seller(id, email);
      return id;
    },
    person: (sellerId: string, role: 'partner_admin' | 'partner_member' = 'partner_admin'): Person => identity.partner(sellerId, role),

    // ---- 판매 승인(관제) ----
    async submitted(sellerId: string, o: { title?: string; approvedBefore?: boolean } = {}): Promise<Review> {
      const r: Review = { sellerId, productionId: randomUUID(), eventId: randomUUID(), title: o.title ?? '겨울 콘서트' };
      await seeds.submitted(r, o.approvedBefore ? new Date('2026-12-01T00:00:00Z') : null);
      return r;
    },
    resubmit: (r: Review) => seeds.resubmit(r, now()),
    approve: (r: Review, scales: unknown = [{ eventId: r.eventId, scale: 'SMALL' }]) => call('POST', `/v1/ops/sale-reviews/${r.productionId}/approvals`, op, { scales, placeId: seeds.placeId }),
    reject: (r: Review, reason: string) => call('POST', `/v1/ops/sale-reviews/${r.productionId}/rejections`, op, { reason }),

    // ---- 판매자 정보 변경 ----
    async sellerChange(sellerId: string): Promise<string> {
      const r = await call('POST', '/v1/partner/seller-profile/change-requests', { ...identity.partner(sellerId), 'idempotency-key': randomUUID() }, { changes: [{ field: 'phone', newValue: '02-1111-2222' }], evidenceRef: '통신판매업 신고증' });
      expect(r.statusCode, r.payload).toBe(202);
      return bodyOf<{ requestId: string }>(r).requestId;
    },
    decide: (sellerId: string, requestId: string, body: unknown, who: Person = op) => call('POST', `/v1/ops/promoters/${sellerId}/seller-profile-change-decisions/${requestId}`, who, body),

    // ---- 웹훅 ----
    async endpoint(sellerId: string): Promise<string> {
      const r = await call('POST', '/v1/partner/webhooks', { ...identity.partner(sellerId), 'idempotency-key': randomUUID() }, { url: 'https://hook.haeoreum.example/peaket', eventTypes: ['order.confirmed'] });
      expect(r.statusCode, r.payload).toBe(201);
      return bodyOf<{ endpointId: string }>(r).endpointId;
    },
    async endpointState(sellerId: string, endpointId: string): Promise<{ status: string; disabledReason: string | null; version: number }> {
      const r = await call('GET', '/v1/partner/webhooks', identity.partner(sellerId));
      const e = bodyOf<{ items: { endpointId: string; status: string; disabledReason: string | null; version: number }[] }>(r).items.find((x) => x.endpointId === endpointId)!;
      return { status: e.status, disabledReason: e.disabledReason, version: e.version };
    },
    /** 파트너가 웹훅 화면에서 켜거나 끈다 */
    async switchEndpoint(sellerId: string, endpointId: string, status: 'ACTIVE' | 'DISABLED'): Promise<void> {
      const { version } = await d.endpointState(sellerId, endpointId);
      const r = await call('PATCH', `/v1/partner/webhooks/${endpointId}`, { ...identity.partner(sellerId), 'if-match': `"${version}"` }, { status });
      expect(r.statusCode, r.payload).toBe(200);
    },
    /** 발송기 한 바퀴(지금 시각) */
    dispatch: (limit?: number) => dispatcher.processDue(now(), limit),
    /** 마지막 시도 하나를 심고 한 바퀴 돌린다. 배달이 DEAD로 끝난다 */
    async exhaust(endpointId: string): Promise<void> {
      await seeds.lastTry(endpointId, now());
      await dispatcher.processDue(now());
    },
    enqueue: (sellerId: string) => dispatcher.enqueue({ promoterId: sellerId, eventType: 'order.confirmed', data: { orderId: randomUUID() }, occurredAt: now() }),

    // ---- 지급 연기 ----
    noticeId: (sellerId: string): string => `payout-postponed:${randomUUID()}:${sellerId}`,
    postpone: (sellerId: string, noticeId: string, payoutDate = '2026-12-24') =>
      call('POST', '/internal/v1/notify/partner-events', { 'x-peaket-internal-token': INTERNAL_TOKEN }, { noticeId, type: 'PAYOUT_POSTPONED', promoterId: sellerId, payoutDate }),
    /** 알림을 n개 만든다(지급 연기 입구로). 1초씩 떨어진다 */
    async fill(sellerId: string, n: number, stepMs = SEC): Promise<void> {
      for (let i = 0; i < n; i += 1) {
        clock.advance(stepMs);
        const r = await d.postpone(sellerId, d.noticeId(sellerId));
        expect(r.statusCode, r.payload).toBe(202);
      }
    },
    mailRound: () => svc.app.get(PartnerNotificationWorker).processRound(now()),

    // ---- 알림함 ----
    list: (me: Person, query = '') => call('GET', `/v1/partner/notifications${query}`, me),
    async items(me: Person, query = '?limit=50'): Promise<Item[]> {
      const r = await d.list(me, query);
      expect(r.statusCode, r.payload).toBe(200);
      return bodyOf<Page>(r).items;
    },
    /** 그 판매자의 알림을 종류와 값만 새것부터 */
    async kinds(sellerId: string): Promise<string[]> {
      return (await d.items(identity.partner(sellerId))).map((i) => i.kind);
    },
    unread: (me: Person) => call('GET', '/v1/partner/notification-unread-count', me),
    async count(me: Person): Promise<{ count: number; capped: boolean }> {
      const r = await d.unread(me);
      expect(r.statusCode, r.payload).toBe(200);
      // 긴급 공지(urgent, ADR-0518)는 partner-urgent-notice-contract.ts가 본다
      const { count, capped } = bodyOf<{ count: number; capped: boolean }>(r);
      return { count, capped };
    },
    read: (me: Person, id: string) => call('POST', `/v1/partner/notifications/${id}/read`, me),
    readAll: (me: Person) => call('POST', '/v1/partner/notification-read-all', me),
  };
  return d;
}
export type Driver = ReturnType<typeof driverOf>;

/** 메모리 조립. 시험마다 새로 만든다 */
export async function memoryStage(): Promise<Stage> {
  const repo = new MemoryCatalogRepository();
  const webhooks = new MemoryWebhookStore();
  const notices = new MemoryPartnerNoticeStore();
  const mail = new FakeMailTransport();
  const clock = fakeClock({ now: START });
  const identity = new FakeIdentity();
  const env = { PEAKET_ENV: 'ci', PEAKET_INTERNAL_TOKEN: INTERNAL_TOKEN };
  const svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, notify: { store: webhooks, env, fanNotify: { partnerNotices: notices, mail, optOutKey: OPTOUT_KEY } } }),
    env,
    clock,
    logDestination: quiet(),
    adminAuthz: identity,
  });
  const placeId = randomUUID();
  repo.places.add(placeId);
  repo.placeNames.push({ id: placeId, name: '피켓홀', address: '서울 어딘가 1', aliases: [] });
  const base = { endpointId: '', eventType: 'order.confirmed', lastHttpStatus: 500, lastError: 'http-500', payload: {} };
  const seeds: Seeds = {
    placeId,
    seller: async (id, email) => {
      notices.emails.set(id, email);
      repo.sellerNames.set(id, '해오름컴퍼니');
      repo.promoters.set(id, {
        promoterId: id,
        legalName: '해오름컴퍼니',
        representative: '한하늘',
        address: '서울 마포구 1',
        phone: '02-0000-0001',
        email,
        businessRegNo: '123-45-67890',
        mailOrderReportNo: '2026-서울-0001',
        exemptionBasis: null,
        verifiedAt: new Date('2026-10-01T00:00:00Z'),
        commissionRateBp: 1000,
        pendingContractApprovalId: null,
      });
    },
    submitted: async (r, approvedAt) => {
      publishLayout(repo, r.productionId);
      repo.productions.set(r.productionId, {
        id: r.productionId,
        promoterId: r.sellerId,
        placeId,
        title: r.title,
        genre: '콘서트',
        saleReview: 'SUBMITTED',
        saleApprovedAt: approvedAt,
        saleSubmittedAt: new Date(START),
        rejectionReason: null,
      });
      repo.events.set(r.eventId, { id: r.eventId, productionId: r.productionId, venueId: null, openAt: new Date('2027-01-20T11:00:00Z'), startsAt: new Date('2027-02-24T10:00:00Z'), status: 'SCHEDULED' });
    },
    resubmit: async (r, at) => {
      repo.productions.set(r.productionId, { ...repo.productions.get(r.productionId)!, saleReview: 'SUBMITTED', saleSubmittedAt: at, rejectionReason: null });
    },
    dead: async (endpointId, count, finishedAt) =>
      webhooks.insertDeliveries(
        Array.from({ length: count }, () => ({ ...base, deliveryId: randomUUID(), endpointId, webhookId: randomUUID(), status: 'DEAD' as const, attemptCount: 7, nextAttemptAt: null, createdAt: finishedAt, finishedAt })),
      ),
    lastTry: async (endpointId, dueAt) => {
      const deliveryId = randomUUID();
      await webhooks.insertDeliveries([{ ...base, deliveryId, endpointId, webhookId: randomUUID(), status: 'RETRYING', attemptCount: 6, nextAttemptAt: dueAt, createdAt: dueAt, finishedAt: null }]);
      return deliveryId;
    },
  };
  return { svc, identity, clock, mail, seeds };
}
