// F-07-12 파트너 홈·공연 목록·개요 읽기 API(SCR-062·063, HOT-260).
// 정본: docs/api/openapi.yaml `GET /v1/partner/productions`(5480~5503행)·`GET /v1/partner/todo-summary`(6800~6815행)·
// `GET /v1/partner/productions/{productionId}`(6816~6836행)·`GET /v1/partner/seller-profile`, docs/design/d5 §6.2·§6.3,
// docs/security/authz-matrix.md §3.3·§3.5, ASVS catalog-review 2.2.1·8.2.1·8.2.2·8.2.3·14.2.2.
// 메모리 저장소로 테넌트 경계·계약 칸·필터·커서·진행 단계·no-store를 본다. 실제 DB는 test-int가 맡는다.
// 실행: pnpm --filter @peaket/core-svc test test/partner-home.http.test.ts (Docker 없이 돈다).
// 시험 리뷰(2026-11-26) TR-01·TR-02·TR-04~TR-12·TR-14를 반영했다.
import 'reflect-metadata';
import { createService, fakeClock } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryCatalogRepository, type Production, type SoldPercents } from '../src/modules/catalog/index.js';
import { FakeIdentity, fan, quiet } from './support.js';

const TENANT = randomUUID();
const OTHER = randomUUID();
const STAGE = randomUUID();
const FILTER = randomUUID();
const KST = randomUUID();
const TIE = randomUUID();
const EMPTY = randomUUID();
const PLACE = randomUUID();
const NOW_MS = Date.parse('2026-11-15T00:00:00.000Z');
const repo = new MemoryCatalogRepository();
/** 물은 회차마다 50%라고 답하는 판매율 대역 */
const askedEvents: string[] = [];
const soldPercents: SoldPercents = {
  of: async (eventIds) => {
    askedEvents.push(...eventIds);
    return new Map(eventIds.map((id) => [id, 50]));
  },
};
const identity = new FakeIdentity();
let svc: Awaited<ReturnType<typeof createService>>;

type SaleState = 'UPCOMING' | 'ON_SALE' | 'ALL_HELD' | 'SOLD_OUT' | 'ENDED';
type SuspensionCode = 'SELLER_IDENTITY' | 'LEGAL_REQUEST' | 'FRAUD_SUSPECTED' | 'OTHER';

interface EventSeed {
  openAt: string;
  startsAt: string;
  endsAt?: string;
  status?: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED';
  sale?: SaleState;
  entryClosedAt?: Date;
}

interface ProductionSeed {
  tenant?: string;
  title?: string;
  saleReview?: Production['saleReview'];
  saleApprovedAt?: Date | null;
  saleSubmittedAt?: Date | null;
  rejectionReason?: string | null;
  suspensionReasonCode?: SuspensionCode | null;
  version?: number;
  events?: EventSeed[];
}

function sellerRow(promoterId: string, legalName: string) {
  return {
    promoterId,
    legalName,
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
    exemptionBasis: null,
    verifiedAt: new Date('2026-10-01T00:00:00Z'),
    commissionRateBp: 1000,
    pendingContractApprovalId: null,
  };
}

/** 공연 하나와 회차를 넣는다. 시험용 행은 선택 칸(version·suspensionReasonCode·entryClosedAt)을 느슨하게 넣으므로 캐스팅한다. */
function seedProduction(o: ProductionSeed = {}): string {
  const id = randomUUID();
  const tenant = o.tenant ?? TENANT;
  const row = {
    id,
    promoterId: tenant,
    placeId: PLACE,
    title: o.title ?? `공연-${id.slice(0, 8)}`,
    genre: '콘서트',
    saleReview: o.saleReview ?? 'DRAFT',
    saleApprovedAt: o.saleApprovedAt ?? null,
    saleSubmittedAt: o.saleSubmittedAt ?? null,
    rejectionReason: o.rejectionReason ?? null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    suspensionReasonCode: o.suspensionReasonCode ?? null,
    ...(o.version !== undefined ? { version: o.version } : {}),
  };
  repo.productions.set(id, row as unknown as Production);
  for (const e of o.events ?? []) {
    const eventId = randomUUID();
    repo.events.set(eventId, {
      id: eventId,
      productionId: id,
      venueId: null,
      openAt: new Date(e.openAt),
      startsAt: new Date(e.startsAt),
      status: e.status ?? 'SCHEDULED',
      ...(e.entryClosedAt ? { entryClosedAt: e.entryClosedAt } : {}),
    } as never);
    if (e.sale !== undefined) repo.saleStates.set(eventId, e.sale);
    if (e.endsAt !== undefined || e.entryClosedAt !== undefined) {
      repo.details.set(eventId, {
        event: {
          ...(e.endsAt !== undefined ? { endsAt: new Date(e.endsAt) } : {}),
          ...(e.entryClosedAt !== undefined ? { entryClosedAt: e.entryClosedAt } : {}),
        } as never,
      });
    }
  }
  return id;
}

function eventsOf(productionId: string) {
  return [...repo.events.values()].filter((e) => e.productionId === productionId);
}

const APPROVED_AT = new Date('2026-10-01T00:00:00Z');

// A 테넌트: 재승인 대기(12/20) · 판매 중지(12/15) · 반려(12/10, 취소 회차 12/01 포함) · 판매 중(11/01) · 초안
const resubmitted = seedProduction({
  title: '재승인 공연',
  saleReview: 'SUBMITTED',
  saleApprovedAt: APPROVED_AT,
  saleSubmittedAt: new Date('2026-11-01T00:00:00Z'),
  events: [{ openAt: '2026-12-20T11:00:00Z', startsAt: '2027-01-20T10:00:00Z', endsAt: '2027-01-20T12:00:00Z', sale: 'UPCOMING' }],
});
// 승인 뒤 더해 변경분에만 있는 회차(pending true). 목록 eventCount와 개요 회차에 함께 든다.
const pendingEventId = randomUUID();
repo.pending.set(resubmitted, [
  {
    eventId: pendingEventId,
    openAt: new Date('2026-12-21T11:00:00Z'),
    startsAt: new Date('2027-01-21T10:00:00Z'),
    endsAt: new Date('2027-01-21T12:00:00Z'),
    lobbyMinutes: 10,
    reentryAllowed: false,
    lobbyShuffle: true,
    openBatch: true,
    seatAssignment: 'PICK',
    perPersonLimit: 4,
    virtualAccountAllowed: true,
    addedAt: new Date('2026-11-01T00:00:00Z'),
    venueId: null,
  },
]);
const suspended = seedProduction({
  title: '겨울 팬미팅',
  saleReview: 'SUSPENDED',
  saleApprovedAt: APPROVED_AT,
  suspensionReasonCode: 'SELLER_IDENTITY',
  events: [{ openAt: '2026-12-15T11:00:00Z', startsAt: '2027-01-15T10:00:00Z', endsAt: '2027-01-15T12:00:00Z', sale: 'UPCOMING' }],
});
const rejected = seedProduction({
  title: '가을 뮤지컬',
  saleReview: 'REJECTED',
  rejectionReason: '통신판매업 신고번호 누락',
  events: [
    { openAt: '2026-12-10T11:00:00Z', startsAt: '2027-01-10T10:00:00Z', endsAt: '2027-01-10T12:00:00Z', sale: 'UPCOMING' },
    { openAt: '2026-12-11T11:00:00Z', startsAt: '2027-01-11T10:00:00Z', endsAt: '2027-01-11T12:00:00Z', sale: 'UPCOMING' },
    { openAt: '2026-12-01T11:00:00Z', startsAt: '2027-01-01T10:00:00Z', endsAt: '2027-01-01T12:00:00Z', status: 'CANCELLED' },
  ],
});
const onSale = seedProduction({
  title: 'LUMEN 콘서트 2026 서울',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  version: 9,
  events: [
    {
      openAt: '2026-11-01T11:00:00Z',
      startsAt: '2026-12-24T10:00:00Z',
      endsAt: '2026-12-24T12:30:00Z',
      sale: 'ON_SALE',
    },
  ],
});
const draft = seedProduction({ title: '초안 공연' });

// B 테넌트: A 목록에 섞이면 안 되는 공연. 할 일 카드의 테넌트 격리를 위해 변경 반려도 하나 둔다.
const otherTenant = seedProduction({
  tenant: OTHER,
  title: '다른 파트너 공연',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-12-05T11:00:00Z', startsAt: '2027-01-05T10:00:00Z', endsAt: '2027-01-05T12:00:00Z', sale: 'ON_SALE' }],
});
const otherRejected = seedProduction({
  tenant: OTHER,
  title: '다른 파트너 변경 반려',
  saleReview: 'REJECTED',
  saleApprovedAt: APPROVED_AT,
  saleSubmittedAt: new Date('2026-11-02T00:00:00Z'),
  rejectionReason: '판매자 정보 불일치',
  events: [{ openAt: '2026-12-06T11:00:00Z', startsAt: '2027-01-06T10:00:00Z', endsAt: '2027-01-06T12:00:00Z', sale: 'UPCOMING' }],
});

// 공연 개요: 아티스트·공연장·이미지·회차 칸
const onSaleEvent = eventsOf(onSale)[0]!;
repo.eventVersions.set(onSaleEvent.id, 7);
repo.details.set(onSaleEvent.id, {
  place: { id: PLACE, name: '피켓 아레나', address: '서울 어딘가 1' },
  artists: [{ artistId: randomUUID(), name: '루멘' }],
  event: {
    endsAt: new Date('2026-12-24T12:30:00Z'),
    entryOpensAt: new Date('2026-12-24T08:30:00Z'),
    lobbyMinutes: 10,
    reentryAllowed: false,
    lobbyShuffle: true,
    openBatch: true,
    seatAssignment: 'PICK',
    perPersonLimit: 4,
  } as never,
  production: { ageRating: '만 7세 이상', runningMinutes: 120, description: null, descriptionDoc: null, salePolicy: [] },
});
const posterId = randomUUID();
repo.images.set(posterId, {
  id: posterId,
  productionId: onSale,
  promoterId: TENANT,
  kind: 'POSTER',
  alt: 'LUMEN 포스터',
  order: 0,
  width: 1000,
  height: 1400,
  version: 1,
  createdAt: new Date('2026-10-01T00:00:00Z'),
  updatedAt: new Date('2026-10-01T00:00:00Z'),
});

// 진행 단계는 별도 테넌트에 심어 A 목록을 오염시키지 않는다(TR-01).
const stageDraft = seedProduction({ tenant: STAGE, title: '단계 초안' });
const stageReview = seedProduction({ tenant: STAGE, title: '단계 승인 대기', saleReview: 'SUBMITTED' });
const stageApprovedEmpty = seedProduction({ tenant: STAGE, title: '단계 승인·회차 0', saleReview: 'APPROVED', saleApprovedAt: APPROVED_AT });
const stageOpen = seedProduction({
  tenant: STAGE,
  title: '단계 오픈',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-12-01T11:00:00Z', startsAt: '2026-12-24T10:00:00Z', endsAt: '2026-12-24T12:30:00Z', sale: 'UPCOMING' }],
});
const stageSale = seedProduction({
  tenant: STAGE,
  title: '단계 판매',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-01T11:00:00Z', startsAt: '2026-12-24T10:00:00Z', endsAt: '2026-12-24T12:30:00Z', sale: 'ON_SALE' }],
});
const stageEntry = seedProduction({
  tenant: STAGE,
  title: '단계 입장',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: '2026-11-14T10:00:00Z', endsAt: '2026-11-15T12:00:00Z', sale: 'ENDED' }],
});
const stageClosed = seedProduction({
  tenant: STAGE,
  title: '단계 입장 기록 마감',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [
    {
      openAt: '2026-10-01T11:00:00Z',
      startsAt: '2026-11-10T10:00:00Z',
      endsAt: '2026-11-11T12:00:00Z',
      entryClosedAt: new Date('2026-11-11T12:00:00Z'),
      sale: 'ENDED',
    },
  ],
});
const stageSettlement = seedProduction({
  tenant: STAGE,
  title: '단계 정산',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: '2026-11-05T10:00:00Z', endsAt: '2026-11-06T12:00:00Z', sale: 'ENDED' }],
});

// 진행 단계 경계값: `now`(2026-11-15T00:00:00Z)의 1ms 전·정각·1ms 뒤
const at = (ms: number) => new Date(ms).toISOString();
const stageOpenBefore = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: at(NOW_MS + 1), startsAt: '2026-12-24T10:00:00Z', endsAt: '2026-12-24T12:00:00Z', sale: 'UPCOMING' }],
});
const stageOpenExact = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: at(NOW_MS), startsAt: '2026-12-24T10:00:00Z', endsAt: '2026-12-24T12:00:00Z', sale: 'ON_SALE' }],
});
const stageStartBefore = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: at(NOW_MS + 1), endsAt: '2026-11-16T12:00:00Z', sale: 'ENDED' }],
});
const stageStartExact = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: at(NOW_MS), endsAt: '2026-11-16T12:00:00Z', sale: 'ENDED' }],
});
const stageEndBefore = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: '2026-11-14T10:00:00Z', endsAt: at(NOW_MS + 1), sale: 'ENDED' }],
});
const stageEndExact = seedProduction({
  tenant: STAGE,
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: '2026-11-14T10:00:00Z', endsAt: at(NOW_MS), sale: 'ENDED' }],
});

// 목록 필터 전용 테넌트: 판매 상태 다섯 값을 각각 만든다(TR-06).
const filterUpcoming = seedProduction({
  tenant: FILTER,
  title: '필터 오픈 예정',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-12-01T11:00:00Z', startsAt: '2027-01-01T10:00:00Z', endsAt: '2027-01-01T12:00:00Z', sale: 'UPCOMING' }],
});
const filterOnSale = seedProduction({
  tenant: FILTER,
  title: '필터 판매 중',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-01T11:00:00Z', startsAt: '2026-12-01T10:00:00Z', endsAt: '2026-12-01T12:00:00Z', sale: 'ON_SALE' }],
});
const filterAllHeld = seedProduction({
  tenant: FILTER,
  title: '필터 일시 매진',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-01T11:00:00Z', startsAt: '2026-12-02T10:00:00Z', endsAt: '2026-12-02T12:00:00Z', sale: 'ALL_HELD' }],
});
const filterSoldOut = seedProduction({
  tenant: FILTER,
  title: '필터 매진',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-01T11:00:00Z', startsAt: '2026-12-03T10:00:00Z', endsAt: '2026-12-03T12:00:00Z', sale: 'SOLD_OUT' }],
});
const filterEnded = seedProduction({
  tenant: FILTER,
  title: '필터 종료',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-10-01T11:00:00Z', startsAt: '2026-11-01T10:00:00Z', endsAt: '2026-11-01T12:00:00Z', sale: 'ENDED' }],
});

// KST 날짜 경계: 11/30 23:59:59 KST(14:59:59Z)와 12/01 00:00 KST(15:00:00Z)
const kstBefore = seedProduction({
  tenant: KST,
  title: 'KST 경계 전',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-30T14:59:59Z', startsAt: '2026-12-30T10:00:00Z', endsAt: '2026-12-30T12:00:00Z', sale: 'UPCOMING' }],
});
const kstAfter = seedProduction({
  tenant: KST,
  title: 'KST 경계 후',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-11-30T15:00:00Z', startsAt: '2026-12-31T10:00:00Z', endsAt: '2026-12-31T12:00:00Z', sale: 'UPCOMING' }],
});

// 같은 첫 오픈: 공연 ID 오름차순 tie-break
const tieA = seedProduction({
  tenant: TIE,
  title: '동점 A',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-12-10T11:00:00Z', startsAt: '2027-01-10T10:00:00Z', endsAt: '2027-01-10T12:00:00Z', sale: 'UPCOMING' }],
});
const tieB = seedProduction({
  tenant: TIE,
  title: '동점 B',
  saleReview: 'APPROVED',
  saleApprovedAt: APPROVED_AT,
  events: [{ openAt: '2026-12-10T11:00:00Z', startsAt: '2027-01-11T10:00:00Z', endsAt: '2027-01-11T12:00:00Z', sale: 'UPCOMING' }],
});

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.promoters.set(TENANT, sellerRow(TENANT, '(주)피켓공연'));
  repo.promoters.set(OTHER, sellerRow(OTHER, '(주)다른공연'));
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  repo.sellerNames.set(OTHER, '(주)다른공연');
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, soldPercents }),
    env: { PEAKET_ENV: 'ci' },
    clock: fakeClock({ now: NOW_MS }),
    logDestination: quiet(),
    adminAuthz: identity,
  });
});

afterAll(async () => {
  await svc?.close();
});

const headersOf = (role: 'partner_admin' | 'partner_member' = 'partner_admin') => identity.partner(TENANT, role);
const otherHeaders = () => identity.partner(OTHER, 'partner_admin');
const stageHeaders = () => identity.partner(STAGE, 'partner_admin');
const filterHeaders = () => identity.partner(FILTER, 'partner_admin');
const kstHeaders = () => identity.partner(KST, 'partner_admin');
const tieHeaders = () => identity.partner(TIE, 'partner_admin');
const emptyHeaders = () => identity.partner(EMPTY, 'partner_admin');
const get = (url: string, headers: Record<string, string> = headersOf()) => svc.http.inject({ method: 'GET', url, headers });
const changeSeller = (headers: Record<string, string>, body: unknown, key: string | null = randomUUID()) =>
  svc.http.inject({
    method: 'POST',
    url: '/v1/partner/seller-profile/change-requests',
    headers: { ...headers, 'content-type': 'application/json', ...(key !== null ? { 'idempotency-key': key } : {}) },
    payload: JSON.stringify(body),
  });
const body = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const problem = (r: { payload: string }) => JSON.parse(r.payload) as { type: string; status: number; title: string };
const ids = (r: { payload: string }) => (JSON.parse(r.payload) as { items: { productionId: string }[] }).items.map((i) => i.productionId);

const ALLOWED_SUMMARY = new Set([
  'productionId',
  'title',
  'eventCount',
  'saleReview',
  'hasApprovalHistory',
  'rejectionReason',
  'suspensionReasonCode',
  'firstOpenAt',
  'saleStatus',
  'pgPrimary',
  'payoutHoldReason',
]);
const ALLOWED_DETAIL = new Set([
  'productionId',
  'version',
  'title',
  'genre',
  'ageRating',
  'runningMinutes',
  'place',
  'requestedPlace',
  'artists',
  'aliases',
  'description',
  'kopisFields',
  'saleReview',
  'hasApprovalHistory',
  'saleApprovedAt',
  'rejectionReason',
  'suspensionReasonCode',
  'hasPendingRevision',
  'pendingRevisionFields',
  'progressStage',
  'images',
  'events',
]);
const ALLOWED_EVENT = new Set([
  'eventId',
  'version',
  'pending',
  'openAt',
  'lobbyMinutes',
  'entryOpensAt',
  'startsAt',
  'endsAt',
  'reentryAllowed',
  'lobbyShuffle',
  'openBatch',
  'seatAssignment',
  'perPersonLimit',
  'virtualAccountAllowed',
  'pendingChange',
  'status',
  'saleStatus',
  'soldPercent',
  'entryClosedAt',
]);
const ALLOWED_IMAGE = new Set(['imageId', 'kind', 'alt', 'order', 'width', 'height', 'version', 'url', 'derivatives', 'takenDownAt']);
const ALLOWED_SELLER = new Set(['legalName', 'representative', 'address', 'phone', 'email', 'businessRegNo', 'mailOrderReportNo', 'exemptionBasis']);
// lastDecision: 가장 최근 요청의 결과(소유자 결정 2026-12-14, ADR-0460)
const ALLOWED_PROFILE = new Set(['seller', 'verifiedAt', 'pendingChange', 'pendingSellerChange', 'lastDecision']);
const extraKeys = (o: Record<string, unknown>, allowed: Set<string>) => Object.keys(o).filter((k) => !allowed.has(k));

describe('F-07-12 SCR-062 공연 목록 읽기', () => {
  test('F-07-12 AC-01 PH-01 목록은 소속 공연만 첫 오픈 늦은 순으로 주고 내부 칸이 없다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.2.3]', async () => {
    const r = await get('/v1/partner/productions');
    expect(r.statusCode).toBe(200);
    const page = body(r) as { items: Record<string, unknown>[]; nextCursor: string | null };
    expect(page.items.map((i) => i.productionId)).toEqual([resubmitted, suspended, rejected, onSale, draft]);

    const byId = new Map(page.items.map((i) => [i.productionId as string, i]));
    expect(byId.get(resubmitted)).toMatchObject({
      title: '재승인 공연',
      saleReview: 'SUBMITTED',
      hasApprovalHistory: true,
      eventCount: 2,
      firstOpenAt: '2026-12-20T11:00:00.000Z',
      saleStatus: 'UPCOMING',
    });
    expect(byId.get(suspended)).toMatchObject({
      saleReview: 'SUSPENDED',
      hasApprovalHistory: true,
      suspensionReasonCode: 'SELLER_IDENTITY',
      saleStatus: null,
    });
    expect(byId.get(rejected)).toMatchObject({
      saleReview: 'REJECTED',
      hasApprovalHistory: false,
      rejectionReason: '통신판매업 신고번호 누락',
      eventCount: 3,
      firstOpenAt: '2026-12-10T11:00:00.000Z',
      saleStatus: null,
    });
    expect(byId.get(onSale)).toMatchObject({
      title: 'LUMEN 콘서트 2026 서울',
      saleReview: 'APPROVED',
      hasApprovalHistory: true,
      eventCount: 1,
      firstOpenAt: '2026-11-01T11:00:00.000Z',
      saleStatus: 'ON_SALE',
      pgPrimary: null,
      payoutHoldReason: null,
    });
    // TR-02: 계약 `firstOpenAt`은 optional string이다. 없는 공연은 칸을 빼지 null을 싣지 않는다.
    expect(byId.get(draft)).toMatchObject({ saleReview: 'DRAFT', eventCount: 0, saleStatus: null });
    expect(byId.get(draft)).not.toHaveProperty('firstOpenAt');

    for (const item of page.items) {
      expect(extraKeys(item, ALLOWED_SUMMARY)).toEqual([]);
      for (const forbidden of ['promoterId', 'saleApprovedAt', 'pendingRevision', 'createdAt', 'seller']) {
        expect(item).not.toHaveProperty(forbidden);
      }
    }
    expect(page.nextCursor).toBeNull();
  });

  test('F-07-12 AC-01 PH-02 판매 승인·재승인·변경 반려·판매 상태·기간·이름 필터가 계약대로다', async () => {
    const rejectedOnly = await get('/v1/partner/productions?saleReview=REJECTED');
    expect(rejectedOnly.statusCode).toBe(200);
    expect(ids(rejectedOnly)).toEqual([rejected]);

    const resubOnly = await get('/v1/partner/productions?saleReview=SUBMITTED&hasApprovalHistory=true');
    expect(resubOnly.statusCode).toBe(200);
    expect(ids(resubOnly)).toEqual([resubmitted]);

    const noHistory = await get('/v1/partner/productions?hasApprovalHistory=false');
    expect(noHistory.statusCode).toBe(200);
    expect(ids(noHistory)).toEqual([rejected, draft]);

    const onSaleOnly = await get('/v1/partner/productions?saleStatus=ON_SALE');
    expect(onSaleOnly.statusCode).toBe(200);
    expect(ids(onSaleOnly)).toEqual([onSale]);

    const byName = await get('/v1/partner/productions?q=lumen');
    expect(byName.statusCode).toBe(200);
    expect(ids(byName)).toEqual([onSale]);

    // KST 날짜 경계: 12/15 20:00 KST는 to=12/15에 들고, 12/10은 from=12/15에 들지 않는다
    const day = await get('/v1/partner/productions?from=2026-12-15&to=2026-12-15');
    expect(day.statusCode).toBe(200);
    expect(ids(day)).toEqual([suspended]);

    const after = await get('/v1/partner/productions?from=2026-12-16');
    expect(after.statusCode).toBe(200);
    expect(ids(after)).toEqual([resubmitted]);
  });

  test('F-07-12 AC-01 PH-03 커서는 다음 쪽을 잇고 같은 공연을 다시 주지 않는다 [ASVS v5.0.0-8.2.2]', async () => {
    for (const limit of [1, 100]) {
      const all: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 10; i += 1) {
        const url = `/v1/partner/productions?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
        const r = await get(url);
        expect(r.statusCode).toBe(200);
        const page = body(r) as { items: { productionId: string }[]; nextCursor: string | null };
        all.push(...page.items.map((x) => x.productionId));
        cursor = page.nextCursor;
        if (!cursor) break;
      }
      expect(all, `limit=${limit}`).toEqual([resubmitted, suspended, rejected, onSale, draft]);
      expect(new Set(all).size).toBe(all.length);
      expect(cursor).toBeNull();
    }
  });

  test('F-07-12 AC-01 PH-04 목록의 잘못된 쿼리는 400이고 200·400·404는 no-store다 [ASVS v5.0.0-2.2.1] [ASVS v5.0.0-14.2.2]', async () => {
    for (const url of [
      '/v1/partner/productions?limit=0',
      '/v1/partner/productions?limit=101',
      '/v1/partner/productions?saleReview=NOPE',
      '/v1/partner/productions?saleStatus=NOPE',
      '/v1/partner/productions?hasApprovalHistory=maybe',
      '/v1/partner/productions?from=2026-13-01',
      '/v1/partner/productions?to=2026-02-30',
      '/v1/partner/productions?from=2026-12-20&to=2026-12-10',
      '/v1/partner/productions?q=',
      '/v1/partner/productions?q=' + '가'.repeat(101),
      '/v1/partner/productions?cursor=',
      '/v1/partner/productions?cursor=e30',
      '/v1/partner/productions?saleReview=REJECTED&saleReview=APPROVED',
    ]) {
      const r = await get(url);
      expect(r.statusCode, url).toBe(400);
      expect(problem(r).status, url).toBe(400);
      expect(r.headers['cache-control'], url).toBe('no-store');
    }

    const comma = await get('/v1/partner/productions?saleReview=REJECTED,APPROVED');
    expect(comma.statusCode).toBe(200);
    expect(ids(comma)).toEqual([rejected, onSale]);

    const longName = await get('/v1/partner/productions?q=' + '가'.repeat(100));
    expect(longName.statusCode).toBe(200);
    expect(ids(longName)).toEqual([]);

    const ok = await get('/v1/partner/productions');
    expect(ok.headers['cache-control']).toBe('no-store');
    const missing = await get(`/v1/partner/productions/${randomUUID()}`);
    expect(missing.statusCode).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(problem(missing).type).toBe('https://peaket.example/problems/not-found');
  });

  test('F-07-12 AC-01 PH-05 partner만 읽고 viewer·fan은 거절하며 401도 no-store다 [ASVS v5.0.0-8.2.1] [ASVS v5.0.0-14.2.2]', async () => {
    const member = await get('/v1/partner/productions', headersOf('partner_member'));
    expect(member.statusCode).toBe(200);
    for (const headers of [identity.ops('viewer'), fan(), {}]) {
      const r = await get('/v1/partner/productions', headers);
      expect([401, 403]).toContain(r.statusCode);
      expect(r.headers['cache-control']).toBe('no-store');
    }
  });

  test('F-07-12 AC-01 PH-06 판매 상태 다섯 값은 회차 값을 합치고 ALL_HELD는 판매 중으로 본다', async () => {
    const cases: [string, string][] = [
      ['UPCOMING', filterUpcoming],
      ['ON_SALE', filterOnSale],
      ['ALL_HELD', filterAllHeld],
      ['SOLD_OUT', filterSoldOut],
      ['ENDED', filterEnded],
    ];
    for (const [status, id] of cases) {
      const r = await get(`/v1/partner/productions?saleStatus=${status}`, filterHeaders());
      expect(r.statusCode, status).toBe(200);
      expect(ids(r), status).toEqual([id]);
    }
    expect((body(await get('/v1/partner/productions?saleStatus=ALL_HELD', filterHeaders())).items as { saleStatus: string }[])[0]!.saleStatus).toBe('ON_SALE');
  });

  test('F-07-12 AC-01 PH-07 KST 00:00 경계와 같은 첫 오픈의 공연 ID tie-break를 지킨다', async () => {
    const start = await get('/v1/partner/productions?from=2026-12-01&to=2026-12-01', kstHeaders());
    expect(start.statusCode).toBe(200);
    expect(ids(start)).toEqual([kstAfter]);
    const end = await get('/v1/partner/productions?to=2026-11-30', kstHeaders());
    expect(end.statusCode).toBe(200);
    expect(ids(end)).toEqual([kstBefore]);

    const tie = await get('/v1/partner/productions', tieHeaders());
    expect(tie.statusCode).toBe(200);
    expect(ids(tie)).toEqual([tieA, tieB].sort());
  });

  test('F-07-12 AC-02 PH-08 할 일 카드는 소속만 세고 0과 null을 가른다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-14.2.2]', async () => {
    const a = await get('/v1/partner/todo-summary');
    expect(a.statusCode).toBe(200);
    expect(a.headers['cache-control']).toBe('no-store');
    expect(body(a)).toEqual({
      asOf: new Date(NOW_MS).toISOString(),
      rejectedSaleReviewCount: 1,
      settlementDisputeDueCount: null,
      settlementDisputeEarliestDueAt: null,
      openGateFlagCount: null,
      pendingStaffInvitationCount: null,
    });

    // B의 변경 반려(REJECTED+승인 이력)도 B의 count에만 든다.
    const b = await get('/v1/partner/todo-summary', otherHeaders());
    expect(b.statusCode).toBe(200);
    expect((body(b) as { rejectedSaleReviewCount: number }).rejectedSaleReviewCount).toBe(1);

    // 반려 공연이 0개인 테넌트는 null이 아니라 0건이다.
    const none = await get('/v1/partner/todo-summary', emptyHeaders());
    expect(none.statusCode).toBe(200);
    expect((body(none) as { rejectedSaleReviewCount: number }).rejectedSaleReviewCount).toBe(0);

    const anon = await svc.http.inject({ method: 'GET', url: '/v1/partner/todo-summary' });
    expect(anon.statusCode).toBe(401);
    expect(anon.headers['cache-control']).toBe('no-store');
  });
});

describe('F-07-12 SCR-063 공연 개요 읽기', () => {
  test('F-07-12 AC-03 PH-09 공연 개요는 계약 칸만 주고 다른 파트너 공연은 404다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.2.3]', async () => {
    const r = await get(`/v1/partner/productions/${onSale}`);
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const d = body(r) as Record<string, unknown>;
    // 수정(PATCH)이 If-Match로 되돌려 줄 강한 ETag(계약 getPartnerProduction, 2026-12-01)
    expect(r.headers.etag).toBe(`"${d.version}"`);
    expect(d).toMatchObject({
      productionId: onSale,
      title: 'LUMEN 콘서트 2026 서울',
      genre: '콘서트',
      ageRating: '만 7세 이상',
      runningMinutes: 120,
      saleReview: 'APPROVED',
      hasApprovalHistory: true,
      hasPendingRevision: false,
      progressStage: 'SALE',
    });
    expect(d.version).toBe(9);
    expect(d.place).toEqual({ placeId: PLACE, name: '피켓 아레나' });
    expect(d.artists).toEqual([expect.objectContaining({ name: '루멘' })]);
    expect(d.aliases).toEqual([]);
    expect(Array.isArray(d.events)).toBe(true);
    expect(d.events as unknown[]).toHaveLength(1);
    expect((d.events as Record<string, unknown>[])[0]).toMatchObject({
      eventId: onSaleEvent.id,
      version: 7,
      pending: false,
      openAt: '2026-11-01T11:00:00.000Z',
      startsAt: '2026-12-24T10:00:00.000Z',
      endsAt: '2026-12-24T12:30:00.000Z',
      status: 'SCHEDULED',
      saleStatus: 'ON_SALE',
      soldPercent: 50,
    });
    const images = d.images as Record<string, unknown>[];
    expect(images).toHaveLength(1);
    expect(images[0]).toMatchObject({ imageId: posterId, kind: 'POSTER', alt: 'LUMEN 포스터', order: 0, width: 1000, height: 1400 });
    // 원본보다 넓은 1280은 만들지 않았으므로 주지 않는다. 주면 공연 등록 화면의 큰 그림이 깨진다
    expect(Object.keys(images[0]!.derivatives as object)).toEqual(['320.avif', '320.webp', '640.avif', '640.webp', '960.avif', '960.webp']);
    expect(images[0]!.version).toBe(1);
    expect(images[0]!.url).toMatch(new RegExp(`/production/${posterId}$`));
    expect(extraKeys(d, ALLOWED_DETAIL)).toEqual([]);
    for (const e of d.events as Record<string, unknown>[]) expect(extraKeys(e, ALLOWED_EVENT)).toEqual([]);
    for (const i of images) expect(extraKeys(i, ALLOWED_IMAGE)).toEqual([]);
    for (const forbidden of ['promoterId', 'pendingRevision', 'salePolicy', 'seller', 'createdAt', 'eventChanges']) {
      expect(d).not.toHaveProperty(forbidden);
    }
    for (const i of images) {
      for (const forbidden of ['storageKey', 'quarantineKey', 'originalName', 'uploadedBy', 'key']) expect(i).not.toHaveProperty(forbidden);
    }

    for (const id of [otherTenant, randomUUID(), 'not-a-uuid']) {
      const miss = await get(`/v1/partner/productions/${id}`);
      expect(miss.statusCode, id).toBe(404);
      expect(problem(miss).type).toBe('https://peaket.example/problems/not-found');
      expect(miss.headers['cache-control']).toBe('no-store');
      expect(miss.payload).not.toContain('다른 파트너 공연');
    }
  });

  test('F-07-12 SCR-063 판매율은 오픈한 회차만 읽는다. 오픈 전, 승인을 기다리는 회차, 승인 전 공연의 취소된 회차는 묻지 않고 null이다', async () => {
    askedEvents.length = 0;
    for (const id of [resubmitted, rejected]) {
      const { events } = body(await get(`/v1/partner/productions/${id}`)) as { events: { soldPercent: number | null }[] };
      expect(events.length).toBeGreaterThan(1);
      expect(events.every((e) => e.soldPercent === null)).toBe(true);
    }
    expect(askedEvents).toEqual([]);
  });

  test('F-07-12 AC-03 PH-10 진행 단계는 경계 1ms와 승인·회차 0을 가른다', async () => {
    const cases: [string, string][] = [
      [stageDraft, 'REGISTRATION'],
      [stageReview, 'SALE_REVIEW'],
      [stageApprovedEmpty, 'SALE_REVIEW'],
      [stageOpen, 'OPEN'],
      [stageSale, 'SALE'],
      [stageEntry, 'ENTRY'],
      [stageClosed, 'ENTRY_RECORD_CLOSED'],
      [stageSettlement, 'SETTLEMENT'],
      [stageOpenBefore, 'OPEN'],
      [stageOpenExact, 'SALE'],
      [stageStartBefore, 'SALE'],
      [stageStartExact, 'ENTRY'],
      [stageEndBefore, 'ENTRY'],
      [stageEndExact, 'SETTLEMENT'],
    ];
    for (const [id, stage] of cases) {
      const r = await get(`/v1/partner/productions/${id}`, stageHeaders());
      expect(r.statusCode, stage).toBe(200);
      expect(body(r).progressStage, stage).toBe(stage);
    }
  });

  test('F-07-12 AC-03 PH-11 회차는 시작 순이고 취소·변경분 회차의 필수 칸을 채운다', async () => {
    const r = await get(`/v1/partner/productions/${rejected}`);
    expect(r.statusCode).toBe(200);
    const events = body(r).events as Record<string, unknown>[];
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.status)).toEqual(['CANCELLED', 'SCHEDULED', 'SCHEDULED']);
    expect(events.map((e) => e.startsAt)).toEqual([...events.map((e) => e.startsAt)].sort());
    for (const e of events) {
      for (const key of ['eventId', 'version', 'pending', 'openAt', 'startsAt', 'endsAt', 'status']) expect(e).toHaveProperty(key);
      expect(typeof e.version).toBe('number');
      expect(e.version as number).toBeGreaterThan(0);
    }

    // TR-10: 변경분 회차는 pending true이고 필수 칸·정렬을 지키며, 공연의 hasPendingRevision이 참이다.
    const pending = await get(`/v1/partner/productions/${resubmitted}`);
    expect(pending.statusCode).toBe(200);
    const pd = body(pending) as Record<string, unknown>;
    expect(pd.hasPendingRevision).toBe(true);
    expect((pd.pendingRevisionFields as string[]).length).toBeGreaterThan(0);
    const pe = pd.events as Record<string, unknown>[];
    expect(pe).toHaveLength(2);
    expect(pe.map((e) => e.startsAt)).toEqual([...pe.map((e) => e.startsAt)].sort());
    const added = pe.find((e) => e.eventId === pendingEventId)!;
    expect(added).toMatchObject({ pending: true, openAt: '2026-12-21T11:00:00.000Z', startsAt: '2027-01-21T10:00:00.000Z', endsAt: '2027-01-21T12:00:00.000Z', status: 'SCHEDULED' });
    expect(added.version as number).toBeGreaterThan(0);
    expect(pe.find((e) => e.eventId !== pendingEventId)).toMatchObject({ pending: false });
  });

  test('F-07-12 AC-03 PH-12 같은 공연을 두 번 읽어도 판·진행 단계가 같고, 판 칸이 없으면 1이다', async () => {
    const first = await get(`/v1/partner/productions/${onSale}`);
    const second = await get(`/v1/partner/productions/${onSale}`);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    const one = body(first);
    const two = body(second);
    expect(one.version).toBe(9);
    expect(two.version).toBe(9);
    expect(typeof one.progressStage).toBe('string');
    expect(two.progressStage).toBe(one.progressStage);

    const fallback = await get(`/v1/partner/productions/${draft}`);
    expect(fallback.statusCode).toBe(200);
    expect(body(fallback).version).toBe(1);
  });

  test('F-07-12 AC-04 PH-13 판매자 정보는 계약 칸만 주고, 행이 없는 테넌트는 404다 [ASVS v5.0.0-8.2.2] [ASVS v5.0.0-8.2.3]', async () => {
    const r = await get('/v1/partner/seller-profile');
    expect(r.statusCode).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const d = body(r) as { seller: Record<string, unknown>; verifiedAt: unknown; pendingChange: unknown };
    expect(d.seller).toMatchObject({
      legalName: '(주)피켓공연',
      representative: '대표자',
      address: '서울 어딘가 1',
      phone: '02-0000-0000',
      email: 'seller@example.test',
      businessRegNo: '123-45-67890',
      mailOrderReportNo: '2026-서울-0001',
    });
    expect(d.verifiedAt).toBe('2026-10-01T00:00:00.000Z');
    expect(d.pendingChange).toBeNull();
    expect(extraKeys(d, ALLOWED_PROFILE)).toEqual([]);
    expect(extraKeys(d.seller, ALLOWED_SELLER)).toEqual([]);
    for (const forbidden of ['promoterId', 'accountId', 'payoutAccount', 'commissionRateBp', 'pendingContractApprovalId']) expect(d).not.toHaveProperty(forbidden);
    for (const forbidden of ['promoterId', 'accountId', 'commissionRateBp', 'pendingContractApprovalId']) expect(d.seller).not.toHaveProperty(forbidden);

    const other = await get('/v1/partner/seller-profile', otherHeaders());
    expect(other.statusCode).toBe(200);
    expect((body(other) as { seller: { legalName: string } }).seller.legalName).toBe('(주)다른공연');

    const noPromoter = await get('/v1/partner/seller-profile', emptyHeaders());
    expect(noPromoter.statusCode).toBe(404);
    expect(problem(noPromoter).type).toBe('https://peaket.example/problems/not-found');

    const anon = await svc.http.inject({ method: 'GET', url: '/v1/partner/seller-profile' });
    expect(anon.statusCode).toBe(401);
    expect(anon.headers['cache-control']).toBe('no-store');
  });

  test('LCH-080 ㉦ 판매자 정보 변경 요청은 관리자만 202로 접수하고, 검토 중 요청을 GET pendingChange로 보여 준다 [ASVS v5.0.0-8.2.3]', async () => {
    const member = await changeSeller(headersOf('partner_member'), { changes: [{ field: 'address', newValue: '서울 새 주소 2' }] });
    expect(member.statusCode).toBe(403);

    const key = randomUUID();
    const accepted = await changeSeller(headersOf(), { changes: [{ field: 'address', newValue: '서울 새 주소 2' }], evidenceRef: '사업자등록증 2026-1' }, key);
    expect(accepted.statusCode).toBe(202);
    expect(accepted.headers['cache-control']).toBe('no-store');
    const state = body(accepted) as { requestId: string; status: string; fields: string[]; requestedAt: string; identityReviewRequired: boolean };
    expect(state.requestId).toMatch(/^[0-9a-f-]{36}$/i);
    expect(state).toMatchObject({ status: 'IN_REVIEW', fields: ['address'], identityReviewRequired: false });
    expect(Number.isNaN(Date.parse(state.requestedAt))).toBe(false);
    expect(repo.sellerChanges.get(TENANT)?.filter((c) => c.status === 'IN_REVIEW')).toHaveLength(1);

    const profile = await get('/v1/partner/seller-profile');
    const pending = (body(profile) as { pendingChange: Record<string, unknown> | null }).pendingChange;
    expect(pending).toMatchObject({ requestId: state.requestId, status: 'IN_REVIEW', fields: ['address'], identityReviewRequired: false });
    expect((body(profile) as { seller: { address: string } }).seller.address).toBe('서울 어딘가 1');

    const second = await changeSeller(headersOf(), { changes: [{ field: 'phone', newValue: '02-1111-2222' }] });
    expect(second.statusCode).toBe(409);
    expect(body(second).type).toBe('https://peaket.example/problems/seller-change-pending');
    expect(repo.sellerChanges.get(TENANT)?.filter((c) => c.status === 'IN_REVIEW')).toHaveLength(1);

    // 다른 테넌트의 검토 중 요청은 보이지 않는다
    expect((body(await get('/v1/partner/seller-profile', otherHeaders())) as { pendingChange: unknown }).pendingChange).toBeNull();
  });

  test('LCH-080 ㉦ 상호·대표자를 바꾸면 identityReviewRequired가 true이고, 같은 키·같은 본문은 처음 접수를 재생한다', async () => {
    const key = randomUUID();
    const body = { changes: [{ field: 'representative', newValue: '새 대표자' }] };
    const other = otherHeaders();
    const first = await changeSeller(other, body, key);
    expect(first.statusCode).toBe(202);
    const a = JSON.parse(first.payload) as { requestId: string; identityReviewRequired: boolean };
    expect(a.identityReviewRequired).toBe(true);

    const replay = await changeSeller(other, body, key);
    expect(replay.statusCode).toBe(202);
    expect((JSON.parse(replay.payload) as { requestId: string }).requestId).toBe(a.requestId);
    expect(repo.sellerChanges.get(OTHER)?.filter((c) => c.status === 'IN_REVIEW')).toHaveLength(1);

    const reused = await changeSeller(other, { changes: [{ field: 'address', newValue: '다른 주소' }] }, key);
    expect(reused.statusCode).toBe(422);
    expect(problem(reused).type).toBe('https://peaket.example/problems/idempotency-key-reused');

    const missing = await changeSeller(headersOf(), body, null);
    expect(missing.statusCode).toBe(400);
    expect(problem(missing).type).toBe('https://peaket.example/problems/idempotency-key-invalid');
  });

  test('LCH-080 ㉦ 변경 요청은 바꿀 항목·형식·지금 값과 같은 값을 422로 막고 본문 모양은 400이다', async () => {
    for (const payload of [
      { changes: [{ field: 'email', newValue: 'not-an-email' }] },
      { changes: [{ field: 'businessRegNo', newValue: '1234' }] },
      { changes: [{ field: 'address', newValue: '서울 어딘가 1' }] },
      { changes: [{ field: 'phone', newValue: '전화번호' }] },
      { changes: [{ field: 'address', newValue: '   ' }] },
      { changes: [{ field: 'address', newValue: '같은 항목' }, { field: 'address', newValue: '두 번' }] },
    ]) {
      const r = await changeSeller(headersOf(), payload);
      expect(r.statusCode, JSON.stringify(payload)).toBe(422);
      expect(problem(r).status).toBe(422);
    }
    for (const payload of [{ changes: [] }, { changes: [{ field: 'unknownField', newValue: 'x' }] }, { changes: [{ field: 'address', newValue: 'x' }], extra: true }]) {
      expect((await changeSeller(headersOf(), payload)).statusCode, JSON.stringify(payload)).toBe(400);
    }
    const anon = await svc.http.inject({ method: 'POST', url: '/v1/partner/seller-profile/change-requests', headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() }, payload: JSON.stringify({ changes: [{ field: 'address', newValue: 'x' }] }) });
    expect(anon.statusCode).toBe(401);
  });

  test('LCH-080 ㉦ 소속 파트너 행이 없는 테넌트의 변경 요청은 404이고 행을 만들지 않는다', async () => {
    const before = repo.sellerChanges.size;
    const r = await changeSeller(emptyHeaders(), { changes: [{ field: 'address', newValue: '서울 새 주소 9' }] });
    expect(r.statusCode).toBe(404);
    expect(repo.sellerChanges.size).toBe(before);
  });
});

// ---- 판매자 정보 변경 요청의 결과(F-07-9-partner-result, settlement §6·§13 J-T45 ②④⑤⑥, ADR-0460) ----
describe('J-T45 파트너가 보는 판매자 정보 변경 요청의 결과', () => {
  const opened: Awaited<ReturnType<typeof createService>>[] = [];
  afterEach(async () => {
    for (const s of opened.splice(0)) await s.close();
  });

  const HOUR = 3_600_000;
  const INTERNAL = '내부메모-7f3a 명의 도용이 의심됩니다';
  type Category = 'EVIDENCE_MISSING' | 'EVIDENCE_MISMATCH' | 'REGISTRY_MISMATCH' | 'DIFFERENT_BUSINESS' | 'OTHER';
  interface Profile {
    seller: Record<string, unknown>;
    pendingChange: { requestId: string } | null;
    pendingSellerChange: unknown;
    lastDecision: Record<string, unknown> | null;
  }

  /** 시험마다 새 저장소·시계·서비스(앞 describe의 테넌트와 섞이지 않는다) */
  async function harness() {
    const store = new MemoryCatalogRepository();
    const clock = fakeClock({ now: NOW_MS });
    const people = new FakeIdentity();
    const service = await createService({
      name: 'core-svc-partner-result',
      module: AppModule.register({ memory: true, catalog: store }),
      env: { PEAKET_ENV: 'ci' },
      clock,
      logDestination: quiet(),
      adminAuthz: people,
    });
    opened.push(service);
    const addPromoter = (legalName = '(주)결과공연'): string => {
      const id = randomUUID();
      store.promoters.set(id, sellerRow(id, legalName));
      store.sellerNames.set(id, legalName);
      return id;
    };
    const request = async (tenant: string, changes: { field: string; newValue: string }[]): Promise<string> => {
      const r = await service.http.inject({
        method: 'POST',
        url: '/v1/partner/seller-profile/change-requests',
        headers: { ...people.partner(tenant), 'content-type': 'application/json', 'idempotency-key': randomUUID() },
        payload: JSON.stringify({ changes, evidenceRef: '근거서류-5c1d' }),
      });
      expect(r.statusCode).toBe(202);
      return (JSON.parse(r.payload) as { requestId: string }).requestId;
    };
    const decide = async (tenant: string, requestId: string, decision: 'APPLIED' | 'REJECTED', reasonCategory?: Category): Promise<string> => {
      const reviewer = people.ops('operator');
      const r = await service.http.inject({
        method: 'POST',
        url: `/v1/ops/promoters/${tenant}/seller-profile-change-decisions/${requestId}`,
        headers: { ...reviewer, 'content-type': 'application/json' },
        payload: JSON.stringify({ decision, reason: INTERNAL, ...(reasonCategory ? { reasonCategory } : {}) }),
      });
      expect(r.statusCode).toBe(200);
      return reviewer['x-user-id']!;
    };
    const profile = async (tenant: string, role: 'partner_admin' | 'partner_member' = 'partner_admin'): Promise<{ text: string; body: Profile }> => {
      const r = await service.http.inject({ method: 'GET', url: '/v1/partner/seller-profile', headers: people.partner(tenant, role) });
      expect(r.statusCode).toBe(200);
      return { text: r.payload, body: JSON.parse(r.payload) as Profile };
    };
    return { store, clock, addPromoter, request, decide, profile };
  }

  const NEW_VALUES = [
    { field: 'legalName', newValue: '(주)새상호' },
    { field: 'representative', newValue: '새대표' },
    { field: 'phone', newValue: '02-7777-1234' },
  ];

  test('J-T45 ② 반려 뒤 lastDecision은 여섯 칸뿐이고 운영자가 쓴 글·결정한 사람·감사 칸은 응답 어디에도 없으며 관리자와 실무자가 같은 값을 받는다 [ASVS v5.0.0-8.2.3]', async () => {
    const h = await harness();
    const tenant = h.addPromoter();
    const requestId = await h.request(tenant, NEW_VALUES);
    h.clock.advance(HOUR);
    const reviewer = await h.decide(tenant, requestId, 'REJECTED', 'EVIDENCE_MISMATCH');

    const admin = await h.profile(tenant);
    expect(admin.body.lastDecision).toStrictEqual({
      requestId,
      status: 'REJECTED',
      fields: ['legalName', 'representative', 'phone'],
      requestedAt: new Date(NOW_MS).toISOString(),
      decidedAt: new Date(NOW_MS + HOUR).toISOString(),
      reasonCategory: 'EVIDENCE_MISMATCH',
    });
    expect(admin.body).toMatchObject({ pendingChange: null, pendingSellerChange: null, seller: { legalName: '(주)결과공연', representative: '대표자', phone: '02-0000-0000' } });
    expect([INTERNAL, '내부메모', reviewer, '근거서류-5c1d', '(주)새상호', '새대표', '02-7777-1234'].filter((v) => admin.text.includes(v))).toEqual([]);
    expect(admin.text).not.toMatch(/audit|decidedBy|decisionReason/i);
    expect((await h.profile(tenant, 'partner_member')).body).toEqual(admin.body);
  });

  test('J-T45 ② 승인이면 사유 범주가 null이고 판매자 값은 새 값이며, 결정된 적이 없으면 lastDecision이 null이다 [ASVS v5.0.0-8.2.3]', async () => {
    const h = await harness();
    const tenant = h.addPromoter();
    expect((await h.profile(tenant)).body).toHaveProperty('lastDecision', null);

    const requestId = await h.request(tenant, NEW_VALUES);
    expect((await h.profile(tenant)).body).toMatchObject({ pendingChange: { requestId }, lastDecision: null });
    h.clock.advance(HOUR);
    const reviewer = await h.decide(tenant, requestId, 'APPLIED');
    const after = await h.profile(tenant);
    expect(after.body.lastDecision).toStrictEqual({
      requestId,
      status: 'APPLIED',
      fields: ['legalName', 'representative', 'phone'],
      requestedAt: new Date(NOW_MS).toISOString(),
      decidedAt: new Date(NOW_MS + HOUR).toISOString(),
      reasonCategory: null,
    });
    expect(after.body.seller).toMatchObject({ legalName: '(주)새상호', representative: '새대표', phone: '02-7777-1234' });
    expect([INTERNAL, reviewer].filter((v) => after.text.includes(v))).toEqual([]);
  });

  test('J-T45 ④ 반려 뒤 다시 요청하면 검토 중인 새 요청만 보이고, 새 요청이 결정되면 그 결과만 보인다', async () => {
    const h = await harness();
    const tenant = h.addPromoter();
    const first = await h.request(tenant, [{ field: 'phone', newValue: '02-1111-0001' }]);
    h.clock.advance(HOUR);
    await h.decide(tenant, first, 'REJECTED', 'EVIDENCE_MISSING');
    expect((await h.profile(tenant)).body.lastDecision).toMatchObject({ requestId: first, status: 'REJECTED' });

    h.clock.advance(HOUR);
    const second = await h.request(tenant, [{ field: 'email', newValue: 'second@example.test' }]);
    expect((await h.profile(tenant)).body).toMatchObject({ pendingChange: { requestId: second }, lastDecision: null });
    h.clock.advance(HOUR);
    await h.decide(tenant, second, 'APPLIED');
    expect((await h.profile(tenant)).body).toMatchObject({ pendingChange: null, lastDecision: { requestId: second, status: 'APPLIED', fields: ['email'], reasonCategory: null } });

    // 승인 뒤의 반려도 가장 최근 것만 보인다
    h.clock.advance(HOUR);
    const third = await h.request(tenant, [{ field: 'address', newValue: '서울 새 주소 3' }]);
    await h.decide(tenant, third, 'REJECTED', 'OTHER');
    expect((await h.profile(tenant)).body.lastDecision).toMatchObject({ requestId: third, status: 'REJECTED', fields: ['address'], reasonCategory: 'OTHER' });
  });

  const LOW = '0190f3a1-0000-7000-8000-00000000000a';
  const HIGH = '0190f3a1-0000-7000-8000-00000000000b';
  const decidedRow = (promoterId: string, id: string, requestedAt: number) => ({
    id,
    promoterId,
    changes: { items: [{ field: 'phone', newValue: '02-1' }] },
    status: 'REJECTED' as const,
    requestedAt: new Date(requestedAt),
    decidedAt: new Date(NOW_MS + HOUR),
    decidedBy: randomUUID(),
    decisionReason: INTERNAL,
  });

  test('J-T45 ④ 요청 시각이 같은 두 결과는 ID가 큰 쪽이고, 검토 중 요청은 요청 시각이 더 이르러도 결과보다 먼저다', async () => {
    const h = await harness();
    for (const order of [[LOW, HIGH], [HIGH, LOW]]) {
      const tenant = h.addPromoter();
      h.store.sellerChanges.set(tenant, order.map((id) => decidedRow(tenant, id, NOW_MS)));
      expect((await h.profile(tenant)).body.lastDecision, order.join()).toMatchObject({ requestId: HIGH });
    }
    const late = h.addPromoter();
    // 저장된 차례가 아니라 요청 시각으로 고른다
    h.store.sellerChanges.set(late, [decidedRow(late, LOW, NOW_MS + HOUR), decidedRow(late, HIGH, NOW_MS)]);
    expect((await h.profile(late)).body.lastDecision).toMatchObject({ requestId: LOW });

    const open = h.addPromoter();
    const openId = randomUUID();
    h.store.sellerChanges.set(open, [
      { id: openId, promoterId: open, changes: { items: [{ field: 'email', newValue: 'open@example.test' }] }, status: 'IN_REVIEW', requestedAt: new Date(NOW_MS - HOUR), decidedAt: null },
      decidedRow(open, HIGH, NOW_MS),
    ]);
    expect((await h.profile(open)).body).toMatchObject({ pendingChange: { requestId: openId }, lastDecision: null });
  });

  test('J-T45 ⑤⑥ 다른 파트너의 결과는 보이지 않고, 범주가 없는 옛 반려는 사유 범주 null로 보인다 [ASVS v5.0.0-8.4.1]', async () => {
    const h = await harness();
    const mine = h.addPromoter('(주)반려공연');
    const other = h.addPromoter('(주)조용한공연');
    h.store.sellerChanges.set(mine, [decidedRow(mine, LOW, NOW_MS)]);
    const seen = await h.profile(mine);
    expect(seen.body.lastDecision).toStrictEqual({
      requestId: LOW,
      status: 'REJECTED',
      fields: ['phone'],
      requestedAt: new Date(NOW_MS).toISOString(),
      decidedAt: new Date(NOW_MS + HOUR).toISOString(),
      reasonCategory: null,
    });
    expect(seen.text).not.toContain('내부메모');
    const quietOne = await h.profile(other);
    expect(quietOne.body).toHaveProperty('lastDecision', null);
    expect(quietOne.text).not.toContain(LOW);
  });
});
