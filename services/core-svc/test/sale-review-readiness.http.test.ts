// 판매 승인 요청·승인의 이미지와 오픈 시각 조건(WI-11·WI-17, ADR-0507 결정 3·4, SCR-021, FR-022).
// 요청은 포스터 1장·상세 이미지 1장 이상이 없으면 422 sale-review-images-missing(빠진 종류는 missing)이고,
// 요청과 승인은 아직 공개되지 않은 오픈 시각이 지났으면 422 sale-review-open-passed(걸린 회차는 eventIds, 시작 차례)다.
// 막힌 요청을 풀 길로, 한 번도 승인되지 않은 공연은 오픈 시각이 지나도 회차 시각을 고친다(WI-20).
// 메모리 저장소로 두 HTTP 경로를 본다. payment 지급대행 등록만 짝 대역이다. 실제 DB 읽기는 test-int/sale-review-db.int.test.ts가 본다.
import 'reflect-metadata';
import { createService } from '@peaket/platform';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import type { PendingEvent } from '../src/modules/catalog/domain/registration.js';
import { OPS_SALE_STORE, type SaleStore } from '../src/modules/catalog/domain/sale-ports.js';
import type { MemoryLayout } from '../src/modules/catalog/adapters/memory-catalog-repository.js';
import { MemoryCatalogRepository, type PayoutRegistrationView } from '../src/modules/catalog/index.js';
import { readyView, RecordingPayoutRegistration, type RegisterInput } from './payout-registration-double.js';
import { seedImages } from './production-images.js';
import { seedProducer } from './producer.js';
import { publishLayout } from './published-layout.js';
import { FakeIdentity, NOW_MS, quiet } from './support.js';

/** 등록(요청)이나 등록 읽기(승인)가 도는 사이에 다른 일이 끼어드는 순서를 만든다(답은 짝 대역 그대로) */
class InterruptedPayout extends RecordingPayoutRegistration {
  during: (() => void) | undefined;
  override async register(input: RegisterInput): Promise<{ holderChecked: boolean }> {
    const answer = await super.register(input);
    this.during?.();
    return answer;
  }
  duringRead: (() => void) | undefined;
  override async read(promoterId: string): Promise<PayoutRegistrationView> {
    const answer = await super.read(promoterId);
    this.duringRead?.();
    return answer;
  }
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const P = 'https://peaket.example/problems/';
const repo = new MemoryCatalogRepository();
const identity = new FakeIdentity();
const payout = new InterruptedPayout();
const PLACE = randomUUID();
const TENANT = randomUUID();
const APPROVED_AT = new Date(NOW_MS - 10 * DAY);
let now = NOW_MS;
let svc: Awaited<ReturnType<typeof createService>>;

beforeAll(async () => {
  repo.places.add(PLACE);
  repo.sellerNames.set(TENANT, '(주)피켓공연');
  // 사업자 정보를 받기 전에 등록한 파트너. 판매 승인 요청이 빈칸을 채운다(ADR-0665)
  repo.promoters.set(TENANT, {
    promoterId: TENANT,
    legalName: '(주)피켓공연',
    representative: null,
    address: null,
    phone: null,
    email: null,
    businessRegNo: null,
    mailOrderReportNo: null,
    exemptionBasis: null,
    verifiedAt: null,
    commissionRateBp: 1000,
    pendingContractApprovalId: null,
  });
  svc = await createService({
    name: 'core-svc',
    module: AppModule.register({ memory: true, catalog: repo, payoutRegistration: payout }),
    env: { PEAKET_ENV: 'ci' },
    clock: { now: () => now, monotonicMs: () => performance.now() },
    logDestination: quiet(),
    adminAuthz: identity,
  });
});
afterAll(async () => {
  await svc?.close();
});
beforeEach(() => {
  now = NOW_MS;
  payout.reset();
  payout.during = undefined;
  payout.duringRead = undefined;
});

interface Seeded {
  id: string;
  eventIds: string[];
}
/** 회차 하나: 오픈(지금에서 더할 ms), 시작(지금에서 며칠 뒤, 기본 40일) */
interface Round {
  inMs: number;
  startDay?: number;
  status?: 'CANCELLED' | 'POSTPONED';
}

/** 공연 하나. images가 없으면 승인 요청에 필요한 최소 이미지를 갖춘다 */
function seed(o: { saleReview?: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED'; approvedBefore?: boolean; images?: { poster: number; detail: number }; rounds?: Round[] } = {}): Seeded {
  const id = randomUUID();
  const saleReview = o.saleReview ?? 'DRAFT';
  publishLayout(repo, id);
  repo.productions.set(id, {
    id,
    promoterId: TENANT,
    placeId: PLACE,
    title: `공연-${id.slice(0, 8)}`,
    genre: '콘서트',
    saleReview,
    saleApprovedAt: o.approvedBefore ? APPROVED_AT : null,
    saleSubmittedAt: saleReview === 'SUBMITTED' ? new Date(NOW_MS - HOUR) : null,
    rejectionReason: null,
  });
  seedImages(repo, id, o.images);
  seedProducer(repo, id);
  const eventIds = (o.rounds ?? [{ inMs: DAY }]).map(({ inMs, startDay, status }) => {
    const eventId = randomUUID();
    repo.events.set(eventId, { id: eventId, productionId: id, venueId: null, openAt: new Date(NOW_MS + inMs), startsAt: new Date(NOW_MS + (startDay ?? 40) * DAY), status: status ?? 'SCHEDULED' });
    return eventId;
  });
  return { id, eventIds };
}

/** 승인 뒤 더한 회차 하나를 변경분에 둔다 */
function addPending(p: Seeded, { inMs, startDay = 41 }: Round): string {
  const eventId = randomUUID();
  const added: PendingEvent = {
    eventId,
    openAt: new Date(NOW_MS + inMs),
    startsAt: new Date(NOW_MS + startDay * DAY),
    endsAt: new Date(NOW_MS + startDay * DAY + 2 * HOUR),
    lobbyMinutes: 10,
    reentryAllowed: false,
    lobbyShuffle: true,
    openBatch: true,
    seatAssignment: 'PICK',
    perPersonLimit: 4,
    virtualAccountAllowed: true,
    addedAt: new Date(NOW_MS - 2 * DAY),
    venueId: null,
  };
  repo.pending.set(p.id, [added]);
  return eventId;
}

const body = {
  seller: {
    legalName: '(주)피켓공연',
    representative: '대표자',
    address: '서울 어딘가 1',
    phone: '02-0000-0000',
    email: 'seller@example.test',
    businessRegNo: '123-45-67890',
    mailOrderReportNo: '2026-서울-0001',
  },
  payoutAccount: { bankCode: '88', accountNumber: '1002-345-678901', holderName: '홍길동' },
  accessibleSeating: { confirmed: true },
};
const post = (url: string, headers: Record<string, string>, payload: unknown) => svc.http.inject({ method: 'POST', url, headers: { ...headers, 'content-type': 'application/json' }, payload: JSON.stringify(payload) });
const request = (p: Seeded) => post(`/v1/partner/productions/${p.id}/sale-review`, { ...identity.partner(TENANT, 'partner_admin'), 'idempotency-key': randomUUID() }, body);
const approve = (p: Seeded, added: string[]) =>
  post(`/v1/ops/sale-reviews/${p.id}/approvals`, identity.ops('operator'), { scales: [...p.eventIds, ...added].map((eventId) => ({ eventId, scale: 'SMALL' })) });
const patchEvent = (eventId: string, patch: unknown, version = 1) =>
  svc.http.inject({ method: 'PATCH', url: `/v1/partner/events/${eventId}`, headers: { ...identity.partner(TENANT, 'partner_admin'), 'content-type': 'application/json', 'if-match': `"${version}"` }, payload: JSON.stringify(patch) });
const isoIn = (ms: number) => new Date(NOW_MS + ms).toISOString();
const problem = (r: { payload: string }) => JSON.parse(r.payload) as Record<string, unknown>;
const imagesMissing = (missing: ('POSTER' | 'DETAIL')[]) => ({ type: `${P}sale-review-images-missing`, status: 422, title: '판매 승인을 요청하려면 포스터와 상세 이미지가 필요합니다', missing });
const openPassed = (eventIds: string[]) => ({ type: `${P}sale-review-open-passed`, status: 422, title: '오픈 시각이 지난 회차가 있습니다', eventIds });

/** 요청이 막혔고 공연 행이 그대로다. registers는 지급대행 등록이 불린 횟수다 */
async function requestBlocked(p: Seeded, label: string, expected: Record<string, unknown>, registers = 0): Promise<void> {
  const before = structuredClone(repo.productions.get(p.id));
  const r = await request(p);
  expect(r.statusCode, `${label} ${r.payload}`).toBe(422);
  expect(problem(r), label).toMatchObject(expected);
  expect(payout.registers, label).toHaveLength(registers);
  expect(repo.productions.get(p.id), label).toEqual(before);
}
async function requestAccepted(p: Seeded, label: string): Promise<void> {
  const r = await request(p);
  expect(r.statusCode, `${label} ${r.payload}`).toBe(202);
  expect(repo.productions.get(p.id), label).toMatchObject({ saleReview: 'SUBMITTED', saleSubmittedAt: new Date(now) });
}
/** 승인이 막혔고 공연 행과 회차 규모가 그대로다. send를 주면 그 방법으로 승인을 보낸다 */
async function approveBlocked(p: Seeded, label: string, eventIds: string[], added: string[] = [], send = () => approve(p, added)): Promise<void> {
  const before = structuredClone(repo.productions.get(p.id));
  const r = await send();
  expect(r.statusCode, `${label} ${r.payload}`).toBe(422);
  expect(problem(r), label).toMatchObject(openPassed(eventIds));
  expect(repo.productions.get(p.id), label).toEqual(before);
  expect([...p.eventIds, ...added].filter((id) => repo.eventScales.has(id)), label).toEqual([]);
}
async function approveAccepted(p: Seeded, label: string, added: string[] = []): Promise<void> {
  const r = await approve(p, added);
  expect(r.statusCode, `${label} ${r.payload}`).toBe(200);
  expect(repo.productions.get(p.id), label).toMatchObject({ saleReview: 'APPROVED', saleApprovedAt: new Date(now) });
}

describe('판매 승인 요청의 이미지 조건(WI-11)', () => {
  test('WI-11 ① 포스터만 있으면 422 sale-review-images-missing·missing [DETAIL]이고 지급대행 등록을 부르지 않는다', async () => {
    await requestBlocked(seed({ images: { poster: 1, detail: 0 } }), '포스터만', imagesMissing(['DETAIL']));
  });

  test('WI-11 ② 상세 이미지만 있으면 422·missing [POSTER]이고 지급대행 등록을 부르지 않는다', async () => {
    await requestBlocked(seed({ images: { poster: 0, detail: 10 } }), '상세만', imagesMissing(['POSTER']));
  });

  test('WI-11 ③ 둘 다 없으면 422·missing [POSTER, DETAIL]이고, 같은 파트너의 다른 공연 이미지는 세지 않는다', async () => {
    seed({ images: { poster: 1, detail: 1 } });
    await requestBlocked(seed({ images: { poster: 0, detail: 0 } }), '둘 다 없음', imagesMissing(['POSTER', 'DETAIL']));
  });

  test('WI-11 ④ 포스터 1장과 상세 이미지 1장 이상이면 지급대행 등록을 한 번 부르고 202다', async () => {
    for (const detail of [1, 10]) {
      payout.reset();
      await requestAccepted(seed({ images: { poster: 1, detail } }), `상세 ${detail}장`);
      expect(payout.registers).toHaveLength(1);
    }
  });

  test('WI-11 ⑤ 지급대행 등록이 도는 사이 포스터나 상세 이미지가 지워지면 잠금 안에서 다시 보고 422다', async () => {
    for (const [kind, missing] of [['posters', 'POSTER'], ['details', 'DETAIL']] as const) {
      payout.reset();
      const p = seed({ images: { poster: 0, detail: 0 } });
      const images = seedImages(repo, p.id);
      payout.during = () => void repo.images.delete(images[kind][0]!);
      await requestBlocked(p, kind, imagesMissing([missing]), 1);
    }
  });

  test('WI-11 ⑥ 승인 이력이 있는 공연의 다시 요청도 이미지가 있어야 하고, 이미 심사 중인 공연은 이미지와 무관하게 409이고 제출 시각이 그대로다', async () => {
    await requestBlocked(seed({ saleReview: 'REJECTED', approvedBefore: true, images: { poster: 0, detail: 0 } }), '재승인', imagesMissing(['POSTER', 'DETAIL']));
    const submitted = seed({ saleReview: 'SUBMITTED', images: { poster: 0, detail: 0 } });
    const again = await request(submitted);
    expect([again.statusCode, (JSON.parse(again.payload) as { type: string }).type]).toEqual([409, 'https://peaket.example/problems/sale-review-already-submitted']);
    expect(repo.productions.get(submitted.id)?.saleSubmittedAt).toEqual(new Date(NOW_MS - HOUR));
    expect(payout.registers).toHaveLength(0);
  });
});

describe('판매 승인 요청의 오픈 시각 조건(WI-17)', () => {
  test('WI-17 ① 첫 승인 요청은 오픈이 지금보다 1ms 늦으면 받고, 같거나 지났으면 422 sale-review-open-passed이며 지급대행 등록을 부르지 않는다', async () => {
    const equal = seed({ rounds: [{ inMs: 0 }] });
    await requestBlocked(equal, '지금', openPassed(equal.eventIds));
    // 시작이 늦은 회차를 먼저 넣어, eventIds가 넣은 차례가 아니라 시작 차례인지 본다
    const some = seed({ rounds: [{ inMs: -1, startDay: 42 }, { inMs: DAY, startDay: 41 }, { inMs: -HOUR, startDay: 40 }] });
    await requestBlocked(some, '셋 가운데 둘', openPassed([some.eventIds[2]!, some.eventIds[0]!]));
    await requestAccepted(seed({ rounds: [{ inMs: 1 }] }), '1ms 뒤');
  });

  test('WI-17 ② 첫 승인 요청에서 취소된 회차의 지난 오픈은 보지 않고, 연기된 회차의 지난 오픈은 막는다', async () => {
    await requestAccepted(seed({ rounds: [{ inMs: -HOUR, status: 'CANCELLED' }, { inMs: DAY }] }), '취소 회차');
    const postponed = seed({ rounds: [{ inMs: -HOUR, status: 'POSTPONED' }, { inMs: DAY, startDay: 41 }] });
    payout.reset();
    await requestBlocked(postponed, '연기 회차', openPassed([postponed.eventIds[0]!]));
  });

  test('WI-17 ③ 재승인 요청은 이미 오픈한 회차가 있어도 받고, 그 회차의 다른 칸을 고친 변경분도 받는다', async () => {
    for (const saleReview of ['APPROVED', 'REJECTED'] as const) {
      const p = seed({ saleReview, approvedBefore: true, rounds: [{ inMs: -DAY }] });
      repo.eventChanges.set(p.id, { [p.eventIds[0]!]: { perPersonLimit: 2 } });
      addPending(p, { inMs: DAY });
      await requestAccepted(p, saleReview);
    }
  });

  test('WI-17 ④ 재승인 요청은 더한 회차와 오픈을 바꾼 회차의 지난 오픈만 바꾼 뒤의 시작 차례로 짚어 422다', async () => {
    const p = seed({ saleReview: 'REJECTED', approvedBefore: true, rounds: [{ inMs: -DAY, startDay: 38 }, { inMs: DAY, startDay: 40 }, { inMs: DAY, startDay: 41 }] });
    // 40일 회차를 42일로 옮겨 41일 회차 뒤로 보낸다. 공개된 시작으로 줄 세우면 차례가 뒤집힌다
    repo.eventChanges.set(p.id, { [p.eventIds[1]!]: { openAt: new Date(NOW_MS), startsAt: new Date(NOW_MS + 42 * DAY) }, [p.eventIds[2]!]: { openAt: new Date(NOW_MS) } });
    const added = addPending(p, { inMs: 0, startDay: 39 });
    await requestBlocked(p, '더한 회차와 바꾼 회차', openPassed([added, p.eventIds[2]!, p.eventIds[1]!]));
  });

  test('WI-17 ⑤ 재승인 요청에서 오픈을 뒤로 바꿨거나, 바꿨다가 공개된 시각으로 되돌렸거나, 취소된 회차는 막지 않는다', async () => {
    const changedTo = async (label: string, round: Round, openInMs: number) => {
      const p = seed({ saleReview: 'REJECTED', approvedBefore: true, rounds: [round, { inMs: DAY }] });
      repo.eventChanges.set(p.id, { [p.eventIds[0]!]: { openAt: new Date(NOW_MS + openInMs) } });
      await requestAccepted(p, label);
    };
    await changedTo('뒤로 바꿈', { inMs: -HOUR }, 1);
    await changedTo('되돌림', { inMs: -HOUR }, -HOUR);
    await changedTo('취소 회차', { inMs: DAY, status: 'CANCELLED' }, -HOUR);
  });

  test('WI-17 ⑥ 지급대행 등록이 도는 사이 오픈 시각이 되면 잠금 안에서 다시 보고 422다', async () => {
    const p = seed({ rounds: [{ inMs: 1_000 }] });
    payout.during = () => void (now = NOW_MS + 1_000);
    await requestBlocked(p, '등록 중 오픈', openPassed(p.eventIds), 1);
  });

  test('WI-17 ⑫ 이미지와 오픈 시각이 함께 걸리면 등록 전에도 등록이 도는 사이에도 이미지를 먼저 알린다', async () => {
    await requestBlocked(seed({ images: { poster: 0, detail: 1 }, rounds: [{ inMs: -HOUR }] }), '등록 전', imagesMissing(['POSTER']));
    const p = seed({ images: { poster: 0, detail: 0 }, rounds: [{ inMs: 1_000 }] });
    const images = seedImages(repo, p.id);
    payout.during = () => {
      repo.images.delete(images.details[0]!);
      now = NOW_MS + 1_000;
    };
    await requestBlocked(p, '등록 중', imagesMissing(['DETAIL']), 1);
  });
});

describe('판매 승인의 오픈 시각 조건(WI-17)', () => {
  test('WI-17 ⑦ 첫 승인은 오픈이 지금보다 1ms 늦으면 하고, 같거나 지났으면 422 sale-review-open-passed이며 아무것도 바꾸지 않는다', async () => {
    const equal = seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: 0 }] });
    await approveBlocked(equal, '지금', equal.eventIds);
    const some = seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: -1, startDay: 42 }, { inMs: DAY, startDay: 41 }, { inMs: -HOUR, startDay: 40 }] });
    await approveBlocked(some, '셋 가운데 둘', [some.eventIds[2]!, some.eventIds[0]!]);
    await approveAccepted(seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: 1 }] }), '1ms 뒤');
  });

  test('WI-17 ⑧ 첫 승인에서 취소된 회차의 지난 오픈은 보지 않고, 연기된 회차의 지난 오픈은 막는다', async () => {
    await approveAccepted(seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: -HOUR, status: 'CANCELLED' }, { inMs: DAY }] }), '취소 회차');
    const postponed = seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: -HOUR, status: 'POSTPONED' }, { inMs: DAY, startDay: 41 }] });
    await approveBlocked(postponed, '연기 회차', [postponed.eventIds[0]!]);
  });

  test('WI-17 ⑨ 재승인은 이미 오픈한 회차가 있어도 하고, 그 회차의 다른 칸을 고친 변경분과 공개된 시각으로 되돌린 오픈도 싣는다', async () => {
    const p = seed({ saleReview: 'SUBMITTED', approvedBefore: true, rounds: [{ inMs: -DAY }] });
    repo.eventChanges.set(p.id, { [p.eventIds[0]!]: { perPersonLimit: 2, openAt: new Date(NOW_MS - DAY) } });
    const added = addPending(p, { inMs: 1 });
    await approveAccepted(p, '이미 오픈', [added]);
    expect(repo.events.get(added)?.openAt).toEqual(new Date(NOW_MS + 1));
  });

  test('WI-17 ⑩ 재승인은 더한 회차와 오픈을 바꾼 회차의 지난 오픈만 바꾼 뒤의 시작 차례로 짚어 422이고 변경분을 남긴다', async () => {
    const p = seed({ saleReview: 'SUBMITTED', approvedBefore: true, rounds: [{ inMs: -DAY, startDay: 38 }, { inMs: DAY, startDay: 40 }, { inMs: DAY, startDay: 41 }] });
    const change = { [p.eventIds[1]!]: { openAt: new Date(NOW_MS - 1), startsAt: new Date(NOW_MS + 42 * DAY) }, [p.eventIds[2]!]: { openAt: new Date(NOW_MS - 1) } };
    repo.eventChanges.set(p.id, change);
    const added = addPending(p, { inMs: 0, startDay: 39 });
    await approveBlocked(p, '더한 회차와 바꾼 회차', [added, p.eventIds[2]!, p.eventIds[1]!], [added]);
    expect(repo.pending.get(p.id)?.map((e) => e.eventId)).toEqual([added]);
    expect(repo.eventChanges.get(p.id)).toEqual(change);
  });

  test('WI-17 ⑬ 승인이 지급대행 등록을 읽는 사이 오픈 시각이 되면 422이며 아무것도 바꾸지 않는다', async () => {
    const p = seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: 1_000 }] });
    payout.duringRead = () => void (now = NOW_MS + 1_000);
    await approveBlocked(p, '읽는 중 오픈', p.eventIds);
    expect(payout.reads).toEqual([TENANT]);
  });

  test('WI-17 ⑭ 승인이 다른 승인의 잠금을 기다리는 사이 오픈 시각이 되면 잠금 안에서 시계를 다시 읽어 422다', async () => {
    const p = seed({ saleReview: 'SUBMITTED', rounds: [{ inMs: 1_000 }] });
    const store = svc.app.get<SaleStore>(OPS_SALE_STORE);
    let release = () => {};
    const holding = store.withScaleChangeLock(TENANT, () => new Promise<void>((resolve) => (release = resolve)));
    // 통과 감시: 진짜 잠금을 그대로 부르고, 승인이 잠금 앞에 이른 때만 안다
    const lock = vi.spyOn(store, 'withScaleChangeLock');
    try {
      await approveBlocked(p, '기다리는 중 오픈', p.eventIds, [], async () => {
        const answer = approve(p, []);
        await vi.waitFor(() => expect(lock).toHaveBeenCalledTimes(1));
        now = NOW_MS + 1_000;
        release();
        return answer;
      });
    } finally {
      release();
      lock.mockRestore();
      await holding;
    }
  });
});

describe('오픈 뒤 잠금은 승인 이력이 있는 공연에만 건다(WI-20)', () => {
  test('WI-20 ① 한 번도 승인되지 않은 공연(초안·반려)은 오픈 시각이 지나도 오픈·공연 시각을 고친다', async () => {
    for (const saleReview of ['DRAFT', 'REJECTED'] as const) {
      for (const inMs of [0, -HOUR]) {
        const label = `${saleReview} ${inMs}`;
        const p = seed({ saleReview, rounds: [{ inMs }] });
        const eventId = p.eventIds[0]!;
        // 오픈을 그대로 두고 공연 시각만 바꿔도 받는다(지금 < 오픈은 오픈을 바꿀 때만 본다)
        const times = await patchEvent(eventId, { startsAt: isoIn(45 * DAY), endsAt: isoIn(45 * DAY + 2 * HOUR) });
        expect(times.statusCode, `${label} ${times.payload}`).toBe(200);
        const open = await patchEvent(eventId, { openAt: isoIn(10 * DAY) }, 2);
        expect(open.statusCode, `${label} ${open.payload}`).toBe(200);
        expect(JSON.parse(open.payload), label).toEqual({ eventId, version: 3, pending: false, warnings: [] });
        expect(repo.events.get(eventId), label).toMatchObject({ openAt: new Date(NOW_MS + 10 * DAY), startsAt: new Date(NOW_MS + 45 * DAY) });
      }
    }
  });

  test('WI-20 ② 승인 전 공연도 새 오픈 시각은 지금보다 늦어야 하고, 같거나 이르면 422 event-schedule-invalid다', async () => {
    const p = seed({ rounds: [{ inMs: -HOUR }] });
    for (const inMs of [0, -1]) {
      const r = await patchEvent(p.eventIds[0]!, { openAt: isoIn(inMs) });
      expect(r.statusCode, `${inMs} ${r.payload}`).toBe(422);
      expect(problem(r).type, String(inMs)).toBe(`${P}event-schedule-invalid`);
    }
    expect(repo.events.get(p.eventIds[0]!)?.openAt).toEqual(new Date(NOW_MS - HOUR));
  });

  test('WI-20 ③ 승인 이력이 있으면 상태와 무관하게 오픈 시각부터 409 sale-setting-locked이고, 오픈 1ms 전은 고친다', async () => {
    for (const saleReview of ['APPROVED', 'SUBMITTED', 'REJECTED'] as const) {
      for (const inMs of [0, -HOUR]) {
        const p = seed({ saleReview, approvedBefore: true, rounds: [{ inMs }] });
        for (const patch of [{ openAt: isoIn(11 * DAY) }, { startsAt: isoIn(39 * DAY) }]) {
          const label = `${saleReview} ${inMs} ${Object.keys(patch)[0]}`;
          const r = await patchEvent(p.eventIds[0]!, patch);
          expect(r.statusCode, `${label} ${r.payload}`).toBe(409);
          expect(problem(r).type, label).toBe(`${P}sale-setting-locked`);
        }
        expect(repo.eventChanges.has(p.id)).toBe(false);
      }
      const before = seed({ saleReview, approvedBefore: true, rounds: [{ inMs: 1 }] });
      const ok = await patchEvent(before.eventIds[0]!, { openAt: isoIn(11 * DAY) });
      expect(ok.statusCode, `${saleReview} ${ok.payload}`).toBe(200);
    }
  });

  test('WI-20 ④ 오픈이 지나 막힌 승인 전 공연은 오픈을 뒤로 고치면 승인 요청과 승인이 통과한다', async () => {
    const p = seed({ saleReview: 'REJECTED', rounds: [{ inMs: -HOUR }] });
    await requestBlocked(p, '고치기 전', openPassed(p.eventIds));
    const fixed = await patchEvent(p.eventIds[0]!, { openAt: isoIn(12 * DAY) });
    expect(fixed.statusCode, fixed.payload).toBe(200);
    await requestAccepted(p, '고친 뒤');
    await approveAccepted(p, '고친 뒤');
    expect(repo.events.get(p.eventIds[0]!)?.openAt).toEqual(new Date(NOW_MS + 12 * DAY));
  });

  test('WI-20 ⑥ 한 번도 승인되지 않은 공연은 오픈 시각이 지나도 정렬 두 값과 좌석 배정 방식을 고친다', async () => {
    for (const saleReview of ['DRAFT', 'REJECTED'] as const) {
      for (const patch of [{ lobbyShuffle: false }, { openBatch: false }, { seatAssignment: 'AUTO' }]) {
        const label = `${saleReview} ${Object.keys(patch)[0]}`;
        const eventId = seed({ saleReview, rounds: [{ inMs: -HOUR }] }).eventIds[0]!;
        const r = await patchEvent(eventId, patch);
        expect(r.statusCode, `${label} ${r.payload}`).toBe(200);
        expect(JSON.parse(r.payload), label).toEqual({ eventId, version: 2, pending: false, warnings: [] });
        expect(repo.details.get(eventId)?.event, label).toMatchObject(patch);
      }
    }
  });
});

type Doc = NonNullable<MemoryLayout['rows']>['doc'];
type Seat = Doc['sections'][number]['seats'][number];
const seatsOf = (n: number, o: Partial<Seat> = {}): Seat[] => Array.from({ length: n }, (_, i) => ({ seatId: randomUUID(), index: i, row: 'A', number: i + 1, x: 100 + i * 50, y: 100, ...o }));
const docOf = (sections: { name: string; gateZone?: string; seats: Seat[] }[]): Doc => ({
  canvas: { width: 800, height: 600 },
  stage: [],
  sections: sections.map((s, i) => ({ sectionId: `sec-${i + 1}`, shape: { kind: 'RECT' as const, points: [[0, 0], [800, 0], [800, 600], [0, 600]] as [number, number][] }, ...s })),
  priceTiers: [],
});
const putLayout = (p: Seeded, rows: Doc, pending?: Doc) =>
  repo.layouts.set(p.id, { venueId: randomUUID(), versionSeq: 2, rows: { version: 1, doc: rows }, publishedVersion: 1, pending: pending ? { version: 2, doc: pending, staged: true } : null, templateVenueId: null });
const get = (url: string, headers: Record<string, string>) => svc.http.inject({ method: 'GET', url, headers });

describe('판매 승인의 입장 게이트 구역 조건(ADR-0554, FR-023)', () => {
  const missing = docOf([{ name: '가구역', gateZone: '동문', seats: seatsOf(2) }, { name: '나구역', seats: seatsOf(3) }]);
  const filled = docOf([{ name: '자유석', gateZone: '정문', seats: seatsOf(3) }]);
  const gap = { sectionId: 'sec-2', name: '나구역', missingSeats: 3, totalSeats: 3, seats: ['A-1', 'A-2', 'A-3'] };
  const gateMissing = { type: `${P}sale-review-gate-zone-missing`, status: 422, title: '입장 게이트가 정해지지 않은 좌석이 있습니다', missingSeats: 3, missingSections: 1, sections: [gap] };

  test('O-T55 ② 구역이 빠진 좌석이 있으면 요청이 422이고 빠진 구역과 좌석을 알리며, 지급대행 등록을 부르지 않고 현황도 같은 구역을 준다', async () => {
    const p = seed();
    putLayout(p, missing);
    await requestBlocked(p, '나구역', gateMissing);
    const status = await get(`/v1/partner/productions/${p.id}/sale-review`, identity.partner(TENANT, 'partner_member'));
    expect(JSON.parse(status.payload)).toMatchObject({ saleReview: 'DRAFT', gateZoneGaps: [gap] });
  });

  test('O-T55 ③ 자유석 구역 하나와 게이트 하나, 좌석마다 적은 구역, 판매 제외만 빠진 구역, 좌석맵이 없는 공연은 막지 않는다', async () => {
    const cases: [string, Doc | undefined][] = [
      ['자유석', filled],
      ['좌석마다', docOf([{ name: '가', seats: seatsOf(2, { gateZone: '정문' }) }])],
      ['판매 제외', docOf([{ name: '가', gateZone: '정문', seats: seatsOf(1) }, { name: '시야 제한', seats: seatsOf(2, { unavailable: true }) }])],
      ['좌석맵 없음', undefined],
    ];
    for (const [label, doc] of cases) {
      const p = seed();
      if (doc) putLayout(p, doc);
      await requestAccepted(p, label);
    }
  });

  test('O-T55 ④ 등록이 도는 사이 좌석맵이 바뀌면 잠금 안에서 다시 보고, 재승인 요청은 대기 판을 본다', async () => {
    const p = seed();
    putLayout(p, filled);
    payout.during = () => putLayout(p, missing);
    await requestBlocked(p, '사이에 바뀜', gateMissing, 1);
    payout.during = undefined;
    payout.reset();
    const bad = seed({ saleReview: 'REJECTED', approvedBefore: true });
    putLayout(bad, filled, missing);
    await requestBlocked(bad, '대기 판이 빠짐', gateMissing);
    const fixed = seed({ saleReview: 'REJECTED', approvedBefore: true });
    putLayout(fixed, missing, filled);
    await requestAccepted(fixed, '대기 판이 채움');
  });

  test('O-T55 ⑤ 이미 제출된 공연도 빠졌으면 승인이 422이고, 이미 승인된 공연은 판매 상태가 그대로이며 관제 목록과 상세에 보인다', async () => {
    const p = seed({ saleReview: 'SUBMITTED' });
    putLayout(p, missing);
    const before = structuredClone(repo.productions.get(p.id));
    const r = await approve(p, []);
    expect(r.statusCode, r.payload).toBe(422);
    expect(problem(r)).toMatchObject(gateMissing);
    expect(repo.productions.get(p.id)).toEqual(before);
    putLayout(p, filled);
    await approveAccepted(p, '채운 뒤');

    const live = seed({ saleReview: 'APPROVED', approvedBefore: true });
    putLayout(live, missing);
    const list = JSON.parse((await get('/v1/ops/sale-reviews?status=APPROVED&limit=100', identity.ops('operator'))).payload) as { items: { productionId: string; status: string; gateZoneMissing: boolean }[] };
    const flag = (id: string) => list.items.find((x) => x.productionId === id);
    expect(flag(live.id)).toMatchObject({ status: 'APPROVED', gateZoneMissing: true });
    expect(flag(p.id)).toMatchObject({ gateZoneMissing: false });
    expect(JSON.parse((await get(`/v1/ops/sale-reviews/${live.id}`, identity.ops('operator'))).payload)).toMatchObject({ status: 'APPROVED', gateZoneGaps: [gap] });
  });
});

describe('이미 등록한 정산 계좌(ADR-0673)', () => {
  const { payoutAccount: _entered, ...withoutAccount } = body;
  const requestWithout = (p: Seeded) => post(`/v1/partner/productions/${p.id}/sale-review`, { ...identity.partner(TENANT, 'partner_admin'), 'idempotency-key': randomUUID() }, withoutAccount);

  test('J-T39 ADR-0673 등록이 모두 끝난 파트너는 계좌 없이 요청하고, 결제사 등록을 다시 부르지 않는다', async () => {
    const p = seed();
    payout.views.set(TENANT, readyView());
    const r = await requestWithout(p);
    expect(r.statusCode, r.payload).toBe(202);
    expect(payout.registers).toEqual([]);
    expect(repo.productions.get(p.id)).toMatchObject({ saleReview: 'SUBMITTED' });
  });

  test.each([
    ['등록한 계좌가 없으면', undefined],
    ['결제사 등록이 덜 끝났으면', readyView({ escrow: null, complete: false })],
  ])('J-T39 ADR-0673 %s 계좌 없는 요청은 422 payout-account-required이고 공연은 그대로다', async (_name, view) => {
    const p = seed();
    if (view) payout.views.set(TENANT, view);
    const r = await requestWithout(p);
    expect(r.statusCode).toBe(422);
    expect(problem(r)).toMatchObject({ type: `${P}payout-account-required` });
    expect(repo.productions.get(p.id)).toMatchObject({ saleReview: 'DRAFT' });
  });
});

test('SCR-021 ADR-0673 판매 승인 현황에 지금 계약의 중개수수료율이 있고, 계약이 없으면 null이다', async () => {
  const p = seed();
  const rate = async () => JSON.parse((await svc.http.inject({ method: 'GET', url: `/v1/partner/productions/${p.id}/sale-review`, headers: identity.partner(TENANT, 'partner_admin') })).payload).commissionRateBp;
  expect(await rate()).toBeNull();
  const period = { commissionRateBp: 875, guaranteeRateBp: 1000, guaranteeKind: 'DEPOSIT' as const, validFrom: new Date(NOW_MS - DAY), validUntil: null, approvalId: null, approvedBy: null };
  repo.promoterContracts.set(TENANT, [period as never]);
  expect(await rate()).toBe(875);
  repo.promoterContracts.delete(TENANT);
});
