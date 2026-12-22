// 파트너 긴급 공지 보내기·발송 이력 유스케이스(F-03-5 OPS-410, openapi /v1/ops/partner-notices*).
// 보내기는 operator·commander 1인이 하고 재인증을 받지 않는다. 말머리(phase)·제목·본문·채널을 그대로 저장하고 감사 기록에 남긴다.
// targetKind EVENT면 eventId가 필수이고 core 판매 설정으로 없는 회차를 422로 닫는다. 저장만 하고 전달은 고리(deliverDue)가 하므로 202다.
// 같은 Idempotency-Key·같은 본문은 같은 공지를 지금의 전달 상태로 돌려주고, 같은 키의 다른 본문은 422 idempotency-key-reused다.
import { ProblemError, uuidv7 } from '@peaket/platform';
import {
  normalizeChannels,
  normalizePartnerBody,
  normalizePartnerTitle,
  PARTNER_NOTICE_PHASES,
  PARTNER_NOTICE_TARGETS,
  partnerNoticeView,
  type PartnerNoticeActor,
  type PartnerNoticeChannel,
  type PartnerNoticePhase,
  type PartnerNoticeRecord,
  type PartnerNoticeTarget,
  type PartnerNoticeView,
} from '../domain/partner-notice.js';
import { PartnerNoticeInsertConflictError, type PartnerNoticeDeps } from '../domain/ports.js';
import { PartnerNoticeDelivery } from './partner-notice-delivery.js';

export interface PartnerNoticeCreateInput {
  readonly targetKind: PartnerNoticeTarget;
  readonly eventId?: string | undefined;
  readonly phase: PartnerNoticePhase;
  readonly title: string;
  readonly body: string;
  readonly channels: readonly PartnerNoticeChannel[];
}

export interface PartnerNoticeIdempotency {
  readonly key: string;
  /** 요청 지문 SHA-256(hex). 같은 키의 다른 본문은 422다 */
  readonly requestHash: string;
}

export interface PartnerNoticePageView {
  readonly items: PartnerNoticeView[];
  readonly nextCursor: string | null;
}

const invalidBody = (): ProblemError => new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
const invalidQuery = (): ProblemError => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
const reusedKey = (): ProblemError => new ProblemError({ type: 'idempotency-key-reused', status: 422, title: '같은 멱등 키를 다른 요청에 썼습니다' });
const keyInProgress = (): ProblemError => new ProblemError({ type: 'idempotency-request-in-progress', status: 409, title: '같은 요청을 아직 처리하고 있습니다', retryAfterSeconds: 1, normalBranch: true });
const eventInvalid = (): ProblemError => new ProblemError({ type: 'invalid-command', status: 422, title: '명령 값이 올바르지 않습니다' });
const dependencyUnavailable = (): ProblemError => new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', retryAfterSeconds: 5 });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(record: PartnerNoticeRecord): string {
  return Buffer.from(JSON.stringify({ s: record.sentAtMs, i: record.noticeId }), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): { sentAtMs: number; id: string } {
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { s?: unknown; i?: unknown };
    if (typeof v.s !== 'number' || !Number.isSafeInteger(v.s) || typeof v.i !== 'string' || !UUID.test(v.i)) throw new Error('bad');
    return { sentAtMs: v.s, id: v.i.toLowerCase() };
  } catch {
    throw invalidQuery();
  }
}

export class PartnerNotices {
  readonly #delivery: PartnerNoticeDelivery | undefined;

  constructor(private readonly d: PartnerNoticeDeps) {
    if (d.sender) this.#delivery = new PartnerNoticeDelivery({ store: d.store, sender: d.sender, now: () => d.clock.now(), ...(d.deliveryFailures ? { failures: d.deliveryFailures } : {}), ...(d.log ? { log: d.log } : {}) });
  }

  /** 저장한 공지를 core-svc로 넘기는 고리 한 바퀴(5초 [가정]마다 시작 조립이 부른다, ADR-0518 결정 1). 던지지 않는다 */
  async deliverDue(): Promise<void> {
    await this.#delivery?.round();
  }

  async create(input: PartnerNoticeCreateInput, actor: PartnerNoticeActor, idem: PartnerNoticeIdempotency): Promise<PartnerNoticeView> {
    if (!(PARTNER_NOTICE_TARGETS as readonly string[]).includes(input.targetKind) || !(PARTNER_NOTICE_PHASES as readonly string[]).includes(input.phase)) throw invalidBody();
    let title: string;
    let body: string;
    let channels: PartnerNoticeChannel[];
    try {
      title = normalizePartnerTitle(input.title);
      body = normalizePartnerBody(input.body);
      channels = normalizeChannels(input.channels);
    } catch {
      throw invalidBody();
    }

    // 같은 키·같은 본문은 회차 확인을 다시 하지 않고 처음 접수한 공지를 지금의 전달 상태로 준다
    const existing = await this.d.store.findByIdempotency(actor.accountId, idem.key);
    if (existing) {
      if (existing.requestHash !== idem.requestHash) throw reusedKey();
      return partnerNoticeView(existing);
    }

    let eventId: string | null = null;
    if (input.targetKind === 'EVENT') {
      const raw = input.eventId?.trim();
      if (!raw || !UUID.test(raw)) throw eventInvalid();
      if (this.d.events) {
        let found: { promoterId: string } | undefined;
        try {
          found = await this.d.events.find(raw);
        } catch {
          throw dependencyUnavailable();
        }
        if (!found) throw eventInvalid();
      }
      eventId = raw;
    }

    const now = this.d.clock.now();
    const record: PartnerNoticeRecord = {
      noticeId: uuidv7(this.d.clock),
      targetKind: input.targetKind,
      eventId,
      phase: input.phase,
      title,
      body,
      channels,
      sentBy: actor.accountId,
      sentByRole: actor.role,
      sentAtMs: now,
      recipientCount: null,
      deliveryStatus: 'PENDING',
      version: 1,
      idempotencyKey: idem.key,
      requestHash: idem.requestHash,
      createdAtMs: now,
    };
    try {
      await this.d.store.insert(record);
    } catch (e) {
      if (e instanceof PartnerNoticeInsertConflictError) throw keyInProgress();
      throw e;
    }
    await this.d.audit.record({
      noticeId: record.noticeId,
      actorId: actor.accountId,
      role: actor.role,
      targetKind: record.targetKind,
      eventId: record.eventId,
      phase: record.phase,
      channels: record.channels,
      atMs: now,
    });
    return partnerNoticeView(record);
  }

  async list(query: { eventId?: string; cursor?: string; limit: number }): Promise<PartnerNoticePageView> {
    if (query.eventId !== undefined && !UUID.test(query.eventId)) throw invalidQuery();
    const after = query.cursor ? decodeCursor(query.cursor) : undefined;
    const rows = await this.d.store.list({ ...(query.eventId ? { eventId: query.eventId } : {}), ...(after ? { after } : {}), limit: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    return { items: page.map(partnerNoticeView), nextCursor: rows.length > query.limit ? encodeCursor(page[page.length - 1]!) : null };
  }
}
