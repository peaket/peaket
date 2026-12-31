// 메모리 판매 정책·회차 고치기·판매 자격 명단 저장소(시험·로컬). 메모리 카탈로그의 지도를 함께 쓴다.
// 공연마다 한 줄로 세워 잠금을 흉내 내고, 쓰기는 fn이 끝난 뒤에만 반영한다(던지면 버린다, DB 트랜잭션과 같게 답한다). 운영은 Drizzle 저장소다.
import { type GateZoneGap, gateZoneGapsOf } from '@peaket/validation/seatmap-checks';
import type { ApprovalLayout, EventEditable, ListWrite, ReviewRequestWrite, SaleEventRow, SaleOwnerView, SaleState, SaleStore, SaleTx } from '../domain/sale-ports.js';
import { MemoryPartnerInboxStore } from '../../notify/index.js';
import { EXTRA_OPEN_LIST_MAX, type ExtraOpenRow } from '../domain/extra-open.js';
import type { SaleReviewSeller } from '../domain/sale-review-seller.js';
import { storedItems } from '../domain/seller-profile.js';
import { applyApproval, type SaleApprovalInput } from '../domain/sale-approval.js';
import { type AccessibleSeatingRecord, accessibleSeatingOf, withOpsSeatingCheck } from '../domain/production.js';
import { sellerInfoOf } from '../domain/promoter-contract.js';
import { decodeSaleReviewCursor, encodeSaleReviewCursor, saleReviewSortKey, opsReviewEventsOf, type OpsSaleReviewDetail, type OpsSaleReviewPage, type OpsSaleReviewQuery, type PartnerSaleReviewView, type SaleReviewRequestBody } from '../domain/sale-review.js';
import type { ImageKind } from '../domain/production-image.js';
import type { RequestOnce } from '../domain/ports.js';
import { unsentAudit } from './memory-event-audit-store.js';
import type { MemoryCatalogRepository } from './memory-catalog-repository.js';
import { MemoryIdempotency } from './memory-idempotency.js';

type MemoryProduction = MemoryCatalogRepository['productions'] extends Map<string, infer P> ? P : never;

export class MemorySaleStore implements SaleStore {
  readonly #locks = new Map<string, Promise<unknown>>();
  readonly #idempotency = new MemoryIdempotency();
  /** 규모 올리기·판매 승인의 오픈 간격 검사를 한 줄로 세운다(프로세스 밖 잠금의 대역) */
  #scaleLock: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly repo: MemoryCatalogRepository,
    private readonly inbox: MemoryPartnerInboxStore = new MemoryPartnerInboxStore(),
  ) {}

  async wasSent(once: RequestOnce): Promise<boolean> {
    return this.#idempotency.find(once) !== undefined;
  }

  async reviewSeller(tenantId: string): Promise<SaleReviewSeller | undefined> {
    const found = await this.repo.partnerSeller(tenantId);
    return found && { seller: found.seller, openChange: found.pendingChange?.changes ?? null };
  }

  async promoterOf(productionId: string): Promise<string | undefined> {
    return this.repo.productions.get(productionId)?.promoterId;
  }

  async owner(productionId: string, tenantId: string): Promise<SaleOwnerView | undefined> {
    const p = this.repo.productions.get(productionId);
    return p && p.promoterId === tenantId ? { approvedBefore: p.saleApprovedAt !== null, suspended: p.saleReview === 'SUSPENDED' } : undefined;
  }

  async read(productionId: string, tenantId: string): Promise<SaleState | undefined> {
    return (await this.owner(productionId, tenantId)) ? this.#state(productionId) : undefined;
  }

  async imageKinds(productionId: string, tenantId: string): Promise<ReadonlySet<ImageKind>> {
    return new Set([...this.repo.images.values()].filter((i) => i.productionId === productionId && i.promoterId === tenantId).map((i) => i.kind));
  }

  async approvalLayout(productionId: string, tenantId: string): Promise<ApprovalLayout | undefined> {
    const l = this.repo.productions.get(productionId)?.promoterId === tenantId ? this.repo.layouts.get(productionId) : undefined;
    return l && structuredClone({ publishedVersion: l.publishedVersion, pending: l.pending });
  }

  async gateZoneGaps(productionId: string, tenantId: string): Promise<GateZoneGap[]> {
    if (this.repo.productions.get(productionId)?.promoterId !== tenantId) return [];
    const l = this.repo.layouts.get(productionId);
    return gateZoneGapsOf((l?.pending ?? l?.rows)?.doc.sections ?? []);
  }

  async eventProduction(eventId: string, tenantId: string): Promise<string | undefined> {
    const e = this.repo.events.get(eventId);
    return e && this.repo.productions.get(e.productionId)?.promoterId === tenantId ? e.productionId : undefined;
  }

  async productionOfRound(eventId: string, tenantId: string): Promise<string | undefined> {
    const added = [...this.repo.pending].find(([, events]) => events.some((e) => e.eventId === eventId))?.[0];
    return (await this.eventProduction(eventId, tenantId)) ?? (this.repo.productions.get(added ?? '')?.promoterId === tenantId ? added : undefined);
  }

  async eventOwner(eventId: string): Promise<{ productionId: string; tenantId: string } | undefined> {
    const e = this.repo.events.get(eventId);
    const p = e && this.repo.productions.get(e.productionId);
    return p ? { productionId: p.id, tenantId: p.promoterId } : undefined;
  }

  withLockedProduction<T>(productionId: string, tenantId: string, fn: (tx: SaleTx) => Promise<T>): Promise<T | 'not-found'> {
    return this.#inProductionLine(productionId, tenantId, async () => {
      const writes: (() => void)[] = [];
      const value = await fn(this.#tx(productionId, tenantId, writes));
      for (const w of writes) w();
      return value;
    });
  }

  /** 공연마다 한 줄로 세워(DB의 공연 행 잠금과 같다) 앞 일이 끝난 뒤 돌린다. 그 테넌트의 공연이 아니면 not-found다 */
  #inProductionLine<T>(productionId: string, tenantId: string, fn: () => Promise<T>): Promise<T | 'not-found'> {
    const prev = this.#locks.get(productionId) ?? Promise.resolve();
    const run = prev.then(async () => ((await this.owner(productionId, tenantId)) ? fn() : ('not-found' as const)));
    this.#locks.set(productionId, run.catch(() => undefined));
    return run;
  }

  /** 잠금 안에서 쓰는 포트. 쓰기는 writes에 모으기만 하고, fn이 끝난 뒤 부르는 쪽이 차례로 돌린다 */
  #tx(productionId: string, tenantId: string, writes: (() => void)[]): SaleTx {
    return {
      once: (once, steps) => this.#idempotency.run(once, steps, (write) => void writes.push(write)),
      state: async () => this.#state(productionId),
      imageKinds: () => this.imageKinds(productionId, tenantId),
      // 그림 내리기는 DB 조립에만 있다
      takenDownImageKinds: async () => new Set<ImageKind>(),
      gateZoneGaps: () => this.gateZoneGaps(productionId, tenantId),
      approvalLayout: () => this.approvalLayout(productionId, tenantId),
      approvedLayout: async () => structuredClone(this.repo.layouts.get(productionId)?.rows?.doc),
      publishPendingLayout: async (doc, version) =>
        void writes.push(() => {
          const l = this.repo.layouts.get(productionId)!;
          this.repo.layouts.set(productionId, { ...l, rows: { version, doc: structuredClone(doc) }, publishedVersion: version, pending: null, templateVenueId: doc.templateVenueId ?? null });
        }),
      otherOpenTimes: async (from, to, exclude) => this.repo.publicOpenTimes(from, to, exclude),
      saveRules: async (rules, version, where, saleReview) =>
        void writes.push(() => {
          const cur = this.repo.salePolicies.get(productionId) ?? { rules: [], version: 1 };
          this.repo.salePolicies.set(productionId, where === 'rows' ? { ...cur, rules, version } : { ...cur, pending: rules, version });
          this.#patchProduction(productionId, { saleReview });
        }),
      updateEvent: async (eventId, patch, version) =>
        void writes.push(() => {
          this.#apply(eventId, patch);
          this.repo.eventVersions.set(eventId, version);
        }),
      setReentryAllowed: async (eventId, reentryAllowed, version) =>
        void writes.push(() => {
          const d = this.repo.details.get(eventId) ?? {};
          this.repo.details.set(eventId, { ...d, event: { ...d.event, reentryAllowed } });
          const draft = this.repo.eventDrafts.get(eventId);
          if (draft) this.repo.eventDrafts.set(eventId, { ...draft, reentryAllowed });
          this.repo.eventVersions.set(eventId, version);
        }),
      savePendingEventChange: async (eventId, changes, version, saleReview) =>
        void writes.push(() => {
          this.repo.eventVersions.set(eventId, version);
          const all = this.repo.eventChanges.get(productionId) ?? {};
          this.repo.eventChanges.set(productionId, { ...all, [eventId]: { ...all[eventId], ...changes } });
          this.#patchProduction(productionId, { saleReview });
        }),
      setListTimes: async (listId, lockedAt, destroyDueAt) =>
        void writes.push(() => {
          const l = this.repo.saleLists.get(listId);
          if (l) Object.assign(l, { lockedAt, destroyDueAt });
        }),
      touchCopies: async () =>
        void writes.push(() => {
          for (const l of this.repo.saleLists.values()) if (l.productionId === productionId) l.copySeq = this.repo.nextCopySeq();
        }),
      putList: async (row: ListWrite, accountIds) => {
        // 판은 넣을 때 정해진다(되돌려도 번호를 다시 쓰지 않는다, DB 순번과 같다)
        const copySeq = this.repo.nextCopySeq();
        writes.push(() => {
          const prev = this.repo.saleLists.get(row.id);
          this.repo.saleLists.set(row.id, {
            ...row,
            copySeq,
            copiedSeq: prev?.copiedSeq ?? null,
            productionId,
            promoterId: tenantId,
            fileSha256: new Uint8Array(row.fileSha256),
            members: new Set(accountIds),
          });
        });
        return copySeq;
      },
      deleteList: async (listId, listKey, now) => {
        const copySeq = this.repo.nextCopySeq();
        writes.push(() => {
          this.repo.saleLists.delete(listId);
          this.repo.saleDrops.push({ productionId, promoterId: tenantId, listKey, copySeq, createdAt: now });
        });
        return copySeq;
      },
      approve: async (input: SaleApprovalInput) => {
        const before = this.#state(productionId);
        const after = applyApproval(before, input);
        writes.push(() => this.#writeApproval(productionId, input, after));
        return after;
      },
      reject: async (reason, _now) => {
        writes.push(() => {
          this.#patchProduction(productionId, { saleReview: 'REJECTED', rejectionReason: reason });
        });
      },
      notifyPartner: async (entry) => void writes.push(() => void this.inbox.insert(entry)),
      reviewSeller: () => this.reviewSeller(tenantId),
      requestReview: async (input) => {
        writes.push(() => this.#writeReviewRequest(productionId, tenantId, input));
      },
      hasLinkedProducts: async (eventIds) => eventIds.some((id) => this.repo.linkedProductEvents.has(id)),
      hasListDrops: async () => this.repo.saleDrops.some((d) => d.productionId === productionId),
      deleteProduction: async () => {
        const imageIds = [...this.repo.images.values()].filter((i) => i.productionId === productionId).map((i) => i.id);
        writes.push(() => this.repo.deleteProduction(productionId));
        return imageIds;
      },
      deleteEvent: async (eventId) => void writes.push(() => void this.repo.events.delete(eventId)),
      dropAddedEvent: async (eventId) =>
        void writes.push(() => {
          this.repo.pending.set(productionId, (this.repo.pending.get(productionId) ?? []).filter((e) => e.eventId !== eventId));
        }),
      releaseSuspensionLeftovers: async (eventIds) => {
        writes.push(() => {
          const p = this.repo.productions.get(productionId)!;
          const drop = new Set(eventIds);
          const left = (p.suspensionLeftoverEventIds ?? []).filter((id) => !drop.has(id));
          this.repo.productions.set(productionId, { ...p, suspensionLeftoverEventIds: left });
        });
      },
      cancelReview: async () => {
        writes.push(() => {
          this.repo.pending.delete(productionId);
          this.repo.eventChanges.delete(productionId);
          const policy = this.repo.salePolicies.get(productionId);
          if (policy) this.repo.salePolicies.set(productionId, { rules: policy.rules, version: policy.version });
          this.#patchProduction(productionId, { saleReview: 'APPROVED', saleSubmittedAt: null, rejectionReason: null });
          const l = this.repo.layouts.get(productionId);
          if (l) this.repo.layouts.set(productionId, { ...l, pending: null });
        });
      },
      setEventScale: async (eventId, scale, version) => {
        writes.push(() => {
          this.repo.eventScales.set(eventId, scale);
          this.repo.eventVersions.set(eventId, version);
        });
      },
      recordScaleChange: async (row) => void writes.push(() => void this.repo.scaleChanges.push(unsentAudit(row))),
      delayOpen: async (row) =>
        void writes.push(() => {
          const e = this.repo.events.get(row.eventId)!;
          this.repo.events.set(row.eventId, { ...e, openAt: row.toOpenAt, openDelayedFrom: e.openDelayedFrom ?? e.openAt });
          this.repo.eventVersions.set(row.eventId, (this.repo.eventVersions.get(row.eventId) ?? 1) + 1);
          this.repo.openDelays.push(unsentAudit(row));
        }),
      extraOpens: async (eventId) => this.#extraOpens(eventId),
      scheduleExtraOpen: async (row, change) =>
        void writes.push(() => {
          this.repo.extraOpens.push(row);
          this.repo.extraOpenChanges.push(unsentAudit(change));
          this.#raiseCopyVersion(productionId, row.eventId);
        }),
      cancelExtraOpen: async (row, change) =>
        void writes.push(() => {
          this.repo.extraOpens[this.repo.extraOpens.findIndex((x) => x.id === row.id)] = row;
          this.repo.extraOpenChanges.push(unsentAudit(change));
          this.#raiseCopyVersion(productionId, row.eventId);
        }),
      currentCommissionRateBp: async (promoterId) => this.#commissionRateBp(promoterId),
      largeOpenTimes: async (from, to, exclude) =>
        [...this.repo.events.values()]
          .filter((e) => e.productionId !== exclude && e.status !== 'CANCELLED' && this.repo.eventScales.get(e.id) === 'LARGE' && this.repo.productions.get(e.productionId)?.saleReview === 'APPROVED')
          .map((e) => e.openAt)
          .filter((t) => t.getTime() >= from.getTime() && t.getTime() <= to.getTime()),
    };
  }

  async extraOpensOf(eventId: string, tenantId: string): Promise<ExtraOpenRow[]> {
    return (await this.eventProduction(eventId, tenantId)) ? this.#extraOpens(eventId) : [];
  }

  #extraOpens(eventId: string): ExtraOpenRow[] {
    return this.repo.extraOpens.filter((x) => x.eventId === eventId).reverse().slice(0, EXTRA_OPEN_LIST_MAX);
  }

  /** 대기열 사본의 판(회차 판과 판매 정책 판 가운데 큰 값)보다 크게 올린다 */
  #raiseCopyVersion(productionId: string, eventId: string): void {
    const version = Math.max(this.repo.eventVersions.get(eventId) ?? 1, this.repo.salePolicies.get(productionId)?.version ?? 1);
    this.repo.eventVersions.set(eventId, version + 1);
  }

  #patchProduction(productionId: string, patch: Partial<MemoryProduction>): void {
    const p = this.repo.productions.get(productionId)!;
    this.repo.productions.set(productionId, { ...p, ...patch });
  }

  #writeApproval(productionId: string, input: SaleApprovalInput, after: SaleState): void {
    for (const e of after.events) if (e.scale !== undefined) this.repo.eventScales.set(e.eventId, e.scale);
    for (const e of after.events) if (e.commissionRateBp !== undefined) this.repo.eventCommissionRates.set(e.eventId, e.commissionRateBp);
    const p = this.repo.productions.get(productionId)!;
    this.repo.productions.set(productionId, {
      ...p,
      saleReview: 'APPROVED',
      saleApprovedAt: input.now,
      saleSubmittedAt: null,
      rejectionReason: null,
      placeId: input.placeId ?? p.placeId,
      requestedPlace: null,
      requestedArtists: null,
      // 운영자 확인은 저장 값에 합친다(파트너 확인·다시 센 수는 그대로, ADR-0401 결정 1)
      ...(input.accessibleSeatingCheck !== undefined
        ? { accessibleSeating: withOpsSeatingCheck(p.accessibleSeating ?? accessibleSeatingOf(p.accessibleSeatingCheck), input.accessibleSeatingCheck) }
        : {}),
    });
    if (input.artistLinks !== undefined) this.#linkArtists(productionId, input.artistLinks);
    const policy = this.repo.salePolicies.get(productionId);
    if (policy) this.repo.salePolicies.set(productionId, { rules: policy.pending ?? policy.rules, version: policy.version });
    for (const e of after.events) this.#writeApprovedEvent(productionId, e);
    this.repo.eventChanges.delete(productionId);
    this.repo.pending.delete(productionId);
  }

  /** 아직 연결되지 않은 아티스트만 더하고 보이는 순서로 다시 세운다 */
  #linkArtists(productionId: string, links: NonNullable<SaleApprovalInput['artistLinks']>): void {
    if (links.length === 0) return;
    const current = this.repo.productionArtists.get(productionId) ?? [];
    const have = new Set(current.map((x) => x.artistId));
    const added = links.filter((x) => !have.has(x.artistId)).map((x) => ({ artistId: x.artistId, sortOrder: x.sortOrder }));
    this.repo.productionArtists.set(productionId, [...current, ...added].sort((a, b) => a.sortOrder - b.sortOrder || (a.artistId < b.artistId ? -1 : 1)));
  }

  #writeApprovedEvent(productionId: string, e: SaleEventRow): void {
    if (!this.repo.events.has(e.eventId)) {
      this.repo.events.set(e.eventId, { id: e.eventId, productionId, venueId: null, openAt: e.openAt, startsAt: e.startsAt, status: 'SCHEDULED' });
    }
    this.#apply(e.eventId, {
      openAt: e.openAt,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      entryOpensAt: e.entryOpensAt,
      lobbyMinutes: e.lobbyMinutes,
      lobbyShuffle: e.lobbyShuffle,
      openBatch: e.openBatch,
      seatAssignment: e.seatAssignment,
      perPersonLimit: e.perPersonLimit,
      virtualAccountAllowed: e.virtualAccountAllowed,
      ...(e.reentryAllowed !== undefined ? { reentryAllowed: e.reentryAllowed } : {}),
    });
    // 이미 지정된 회차는 그대로 두고, 승인 입력이 채운 회차만 저장한다(applyApproval이 가른다)
    const current = this.repo.events.get(e.eventId)!;
    this.repo.events.set(e.eventId, {
      ...current,
      ...(e.pgPrimary !== undefined ? { pgPrimary: e.pgPrimary } : {}),
      ...(e.pgFallback !== undefined ? { pgFallback: e.pgFallback } : {}),
    });
    this.repo.eventVersions.set(e.eventId, e.version);
  }

  #writeReviewRequest(productionId: string, tenantId: string, { fill, sellerChange, accessible, now }: ReviewRequestWrite): void {
    const seller = this.repo.promoters.get(tenantId);
    if (seller) {
      this.repo.promoters.set(tenantId, { ...seller, ...fill });
      if (fill.legalName !== undefined) this.repo.sellerNames.set(tenantId, fill.legalName);
    }
    if (sellerChange) {
      const change = { id: sellerChange.requestId, promoterId: tenantId, changes: sellerChange.stored, status: 'IN_REVIEW' as const, requestedAt: now, decidedAt: null };
      this.repo.sellerChanges.set(tenantId, [...(this.repo.sellerChanges.get(tenantId) ?? []), change]);
    }
    this.#patchProduction(productionId, { saleReview: 'SUBMITTED', saleSubmittedAt: now, rejectionReason: null, accessibleSeatingCheck: true, accessibleSeating: accessible });
  }

  async withScaleChangeLock<T>(_tenantId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#scaleLock;
    let release!: () => void;
    this.#scaleLock = new Promise<void>((resolve) => (release = resolve));
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  async markCopied(listId: string, tenantId: string, copySeq: number): Promise<void> {
    const l = this.repo.saleLists.get(listId);
    if (l && l.promoterId === tenantId && copySeq <= l.copySeq && (l.copiedSeq === null || l.copiedSeq < copySeq)) l.copiedSeq = copySeq;
  }

  takeUploadSlot(productionId: string, tenantId: string, now: Date, limit: number, windowMs: number): Promise<{ ok: true } | { ok: false; retryAfterMs: number } | 'not-found'> {
    return this.#inProductionLine(productionId, tenantId, async () => {
      const recent = (this.repo.saleUploads.get(productionId) ?? []).filter((t) => t.getTime() > now.getTime() - windowMs).sort((a, b) => a.getTime() - b.getTime());
      if (recent.length >= limit) return { ok: false as const, retryAfterMs: recent[0]!.getTime() + windowMs - now.getTime() };
      this.repo.saleUploads.set(productionId, [...recent, now]);
      return { ok: true as const };
    });
  }

  async dropDone(productionId: string, tenantId: string, listKey: string, copySeq: number): Promise<void> {
    const i = this.repo.saleDrops.findIndex((d) => d.productionId === productionId && d.promoterId === tenantId && d.listKey === listKey && d.copySeq === copySeq);
    if (i >= 0) this.repo.saleDrops.splice(i, 1);
  }

  async partnerReview(productionId: string, tenantId: string): Promise<PartnerSaleReviewView | undefined> {
    const p = this.repo.productions.get(productionId);
    if (!p || p.promoterId !== tenantId) return undefined;
    const seller = this.#seller(tenantId);
    return {
      title: p.title,
      saleReview: p.saleReview,
      rejectionReason: p.rejectionReason ?? null,
      hasApprovalHistory: p.saleApprovedAt !== null,
      submittedAt: p.saleSubmittedAt ?? null,
      seller,
      events: this.#events(productionId).map((e) => ({
        eventId: e.id,
        openAt: e.openAt,
        startsAt: e.startsAt,
        ...(this.repo.eventScales.get(e.id) !== undefined ? { scale: this.repo.eventScales.get(e.id)! } : {}),
      })),
      commissionRateBp: this.#commissionRateBp(tenantId) ?? null,
      gateZoneGaps: await this.gateZoneGaps(productionId, tenantId),
    };
  }

  /** 계약 기간이 없으면 undefined다. promoter.commission_rate_bp(0033의 기본 1000)로 물러나지 않는다(ADR-0320 결정 4, RV-01) */
  #commissionRateBp(promoterId: string): number | undefined {
    const periods = this.repo.promoterContracts.get(promoterId) ?? [];
    return (periods.find((x) => x.validUntil === null) ?? periods.at(-1))?.commissionRateBp;
  }

  async opsReviews(q: OpsSaleReviewQuery): Promise<OpsSaleReviewPage> {
    const statuses = new Set<string>(q.statuses.length > 0 ? q.statuses : ['SUBMITTED']);
    const cursor = q.cursor ? decodeSaleReviewCursor(q.cursor) : undefined;
    const rows = [...this.repo.productions.values()]
      .filter((p) => p.saleReview !== 'DRAFT' && statuses.has(p.saleReview) && (q.promoterId === undefined || p.promoterId === q.promoterId))
      .map((p) => {
        const events = this.#events(p.id);
        const at = saleReviewSortKey({ saleSubmittedAt: p.saleSubmittedAt ?? null, saleApprovedAt: p.saleApprovedAt, saleCreatedAt: p.createdAt ?? new Date(0) });
        return { p, at, events };
      })
      .filter((r) => !cursor || r.at.getTime() > cursor.at.getTime() || (r.at.getTime() === cursor.at.getTime() && r.p.id > cursor.productionId))
      .sort((a, b) => a.at.getTime() - b.at.getTime() || (a.p.id < b.p.id ? -1 : 1));
    const page = rows.slice(0, q.limit);
    const items = page.map(({ p, events }) => ({
      productionId: p.id,
      title: p.title,
      promoterId: p.promoterId,
      promoterName: this.repo.promoters.get(p.promoterId)?.legalName ?? this.repo.sellerNames.get(p.promoterId) ?? '',
      status: p.saleReview as Exclude<typeof p.saleReview, 'DRAFT'>,
      reapproval: p.saleApprovedAt !== null,
      submittedAt: p.saleSubmittedAt ?? null,
      firstOpenAt: events.length > 0 ? events[0]!.openAt : null,
      eventCount: events.length,
      addedEventCount: (this.repo.pending.get(p.id) ?? []).length,
      suspensionApprovalPending: false,
      eventIds: events.map((e) => e.id),
      gateZoneMissing: gateZoneGapsOf(this.repo.layouts.get(p.id)?.rows?.doc.sections ?? []).length > 0,
    }));
    const last = page[page.length - 1];
    return { items, nextCursor: rows.length > q.limit && last ? encodeSaleReviewCursor(last.at, last.p.id) : null };
  }

  async opsReviewDetail(productionId: string): Promise<OpsSaleReviewDetail | undefined> {
    const p = this.repo.productions.get(productionId);
    if (!p || p.saleReview === 'DRAFT') return undefined;
    const policy = this.repo.salePolicies.get(productionId);
    const layout = this.repo.layouts.get(productionId);
    const events = this.#events(productionId, true);
    const requested = p.requestedPlace as { name?: string; address?: string } | null | undefined;
    return {
      productionId: p.id,
      title: p.title,
      promoterId: p.promoterId,
      promoterName: this.repo.promoters.get(p.promoterId)?.legalName ?? this.repo.sellerNames.get(p.promoterId) ?? '',
      status: p.saleReview,
      reapproval: p.saleApprovedAt !== null,
      submittedAt: p.saleSubmittedAt ?? null,
      rejectionReason: p.rejectionReason ?? null,
      seller: this.#seller(p.promoterId),
      sellerChangeFields: storedItems((await this.repo.partnerSeller(p.promoterId))?.pendingChange?.changes).map((item) => item.field),
      verifiedAt: this.repo.promoters.get(p.promoterId)?.verifiedAt ?? null,
      salePolicy: policy?.pending ?? policy?.rules ?? [],
      salePolicyNames: {
        grades: (layout?.pending?.doc ?? layout?.rows?.doc)?.priceTiers.map(({ tierId, name }) => ({ tierId, name })) ?? [],
        lists: this.#state(productionId).lists.map(({ key, name }) => ({ key, name })),
      },
      placeId: p.placeId,
      placeName: p.placeId !== null ? (this.repo.placeNames.find((x) => x.id === p.placeId)?.name ?? null) : (requested?.name ?? null),
      requestedPlace: p.placeId === null && p.requestedPlace != null,
      requestedPlaceAddress: p.placeId === null ? (requested?.address ?? null) : null,
      artists: [
        ...this.#artists(productionId).map((a) => ({ artistId: a.artistId, name: a.name })),
        ...(Array.isArray(p.requestedArtists) ? (p.requestedArtists as { name: string; sortOrder: number }[]) : [])
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder || (a.name < b.name ? -1 : 1))
          .map((a) => ({ artistId: null, name: a.name })),
      ],
      accessibleSeatingCheck: accessibleSeatingOf(p.accessibleSeating ?? p.accessibleSeatingCheck)?.confirmed ?? null,
      accessibleSeating: accessibleSeatingOf(p.accessibleSeating ?? p.accessibleSeatingCheck),
      gateZoneGaps: await this.gateZoneGaps(productionId, p.promoterId),
      youthHarmlessDeclaredAt: this.repo.registrations.get(productionId)?.youthHarmlessDeclaredAt ?? null,
      events: opsReviewEventsOf(
        events.map((e) => ({
          eventId: e.id,
          ...(this.repo.latestExtraOpen(e.id) ? { extraOpenAt: this.repo.latestExtraOpen(e.id)! } : {}),
          openAt: e.openAt,
          startsAt: e.startsAt,
          status: e.status,
          ...(this.repo.eventScales.get(e.id) !== undefined ? { scale: this.repo.eventScales.get(e.id)! } : {}),
          pgPrimary: e.pgPrimary ?? null,
          pgFallback: e.pgFallback ?? null,
        })),
        this.repo.eventChanges.get(productionId) ?? {},
        this.repo.pending.get(productionId) ?? [],
      ),
      suspensionApprovalPending: false,
      suspension: p.suspendedAt && p.suspensionReasonCode && p.suspensionReason ? { reasonCode: p.suspensionReasonCode, reason: p.suspensionReason, suspendedAt: p.suspendedAt } : null,
      aliases: [...(this.repo.productionAliases.get(productionId) ?? [])],
      version: p.version ?? 1,
    };
  }

  /** 등록된 아티스트(보이는 순서). 승인 전 등록과 승인 때 연결을 함께 읽는다 */
  #artists(productionId: string): { artistId: string; name: string; sortOrder: number }[] {
    const rows = this.repo.productionArtists.get(productionId) ?? [];
    const names = new Map(this.repo.artistNames.map((a) => [a.id, a.name]));
    return [...rows]
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.artistId < b.artistId ? -1 : 1))
      .map((r) => ({ artistId: r.artistId, name: names.get(r.artistId) ?? r.artistId, sortOrder: r.sortOrder }));
  }

  #seller(promoterId: string): OpsSaleReviewDetail['seller'] {
    const p = this.repo.promoters.get(promoterId);
    if (!p) {
      const name = this.repo.sellerNames.get(promoterId);
      return name === undefined ? null : { legalName: name, representative: null, address: null, phone: null, email: null, businessRegNo: null, mailOrderReportNo: null, exemptionBasis: null };
    }
    return sellerInfoOf(p);
  }

  /** 회차를 시작 시각 차례로. 목록·파트너 현황은 취소 회차를 빼고, 관제 상세는 포함한다(계약 OpsSaleReviewEvent.status, RV-06) */
  #events(productionId: string, includeCancelled = false): { id: string; openAt: Date; startsAt: Date; status: 'SCHEDULED' | 'CANCELLED' | 'POSTPONED'; pgPrimary?: 'TOSS' | 'PORTONE'; pgFallback?: 'TOSS' | 'PORTONE' }[] {
    return [...this.repo.events.values()]
      .filter((e) => e.productionId === productionId && (includeCancelled || e.status !== 'CANCELLED'))
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1));
  }

  #row(eventId: string): SaleEventRow {
    const e = this.repo.events.get(eventId)!;
    const draft = this.repo.eventDrafts.get(eventId);
    const d = this.repo.details.get(eventId)?.event;
    return {
      eventId,
      status: e.status,
      version: this.repo.eventVersions.get(eventId) ?? 1,
      openAt: e.openAt,
      startsAt: e.startsAt,
      lobbyMinutes: d?.lobbyMinutes ?? draft?.lobbyMinutes ?? 10,
      entryOpensAt: d?.entryOpensAt ?? draft?.entryOpensAt ?? null,
      endsAt: d?.endsAt ?? draft?.endsAt ?? new Date(e.startsAt.getTime() + 2 * 3_600_000),
      lobbyShuffle: d?.lobbyShuffle ?? draft?.lobbyShuffle ?? true,
      openBatch: d?.openBatch ?? draft?.openBatch ?? true,
      seatAssignment: d?.seatAssignment ?? draft?.seatAssignment ?? 'PICK',
      perPersonLimit: d?.perPersonLimit ?? draft?.perPersonLimit ?? 4,
      virtualAccountAllowed: d?.virtualAccountAllowed ?? draft?.virtualAccountAllowed ?? true,
      reentryAllowed: d?.reentryAllowed ?? draft?.reentryAllowed ?? false,
      ...(this.repo.eventScales.get(eventId) !== undefined ? { scale: this.repo.eventScales.get(eventId) } : {}),
      ...(this.repo.eventCommissionRates.get(eventId) !== undefined ? { commissionRateBp: this.repo.eventCommissionRates.get(eventId) } : {}),
      ...(e.pgPrimary !== undefined ? { pgPrimary: e.pgPrimary } : {}),
      ...(e.pgFallback !== undefined ? { pgFallback: e.pgFallback } : {}),
      extraOpenAt: this.repo.latestExtraOpen(eventId),
    };
  }

  /** event 행 고치기를 메모리 카탈로그의 회차·상세 칸에 반영한다 */
  #apply(eventId: string, patch: Partial<EventEditable> & { reentryAllowed?: boolean }): void {
    const e = this.repo.events.get(eventId)!;
    this.repo.events.set(eventId, { ...e, ...(patch.openAt ? { openAt: patch.openAt } : {}), ...(patch.startsAt ? { startsAt: patch.startsAt } : {}) });
    const { openAt: _o, startsAt: _s, ...rest } = patch;
    const d = this.repo.details.get(eventId) ?? {};
    this.repo.details.set(eventId, { ...d, event: { ...d.event, ...rest } });
    const draft = this.repo.eventDrafts.get(eventId);
    if (draft) this.repo.eventDrafts.set(eventId, { ...draft, ...patch, entryOpensAt: (patch.entryOpensAt === null ? undefined : (patch.entryOpensAt ?? draft.entryOpensAt)) as Date | undefined });
  }

  #state(productionId: string): SaleState {
    const p = this.repo.productions.get(productionId)!;
    const policy = this.repo.salePolicies.get(productionId);
    const layout = this.repo.layouts.get(productionId);
    const doc = layout?.pending?.doc ?? layout?.rows?.doc;
    return {
      production: {
        id: p.id,
        promoterId: p.promoterId,
        title: p.title,
        saleReview: p.saleReview,
        saleApprovedAt: p.saleApprovedAt,
        saleSubmittedAt: p.saleSubmittedAt ?? null,
        rejectionReason: p.rejectionReason ?? null,
        runningMinutes: this.repo.publicFieldsOf(productionId).runningMinutes,
        producer: this.repo.textFieldsOf(productionId).kopisFields?.producer,
        hasPlace: p.placeId !== null || p.requestedPlace != null,
        requestedPlace: (p.requestedPlace as { name: string; address: string } | null | undefined) ?? null,
        requestedArtists: Array.isArray(p.requestedArtists) ? (p.requestedArtists as { name: string; sortOrder: number }[]) : [],
        artists: this.#artists(productionId),
        rules: policy?.rules ?? [],
        pendingRules: policy?.pending,
        salePolicyVersion: policy?.version ?? 1,
        suspensionLeftoverEventIds: [...(p.suspensionLeftoverEventIds ?? [])],
      },
      events: [...this.repo.events.values()]
        .filter((e) => e.productionId === productionId)
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || (a.id < b.id ? -1 : 1))
        .map((e) => this.#row(e.id)),
      eventChanges: structuredClone(this.repo.eventChanges.get(productionId) ?? {}),
      addedEvents: this.repo.pending.get(productionId) ?? [],
      grades: doc?.priceTiers.map((t) => t.tierId) ?? [],
      lists: [...this.repo.saleLists.values()]
        .filter((l) => l.productionId === productionId)
        .sort((a, b) => (a.key < b.key ? -1 : 1))
        .map(({ id, key, name, memberCount, version, copySeq, copiedSeq, uploadedAt, lockedAt, destroyDueAt }) => ({ id, key, name, memberCount, version, copySeq, copiedSeq, uploadedAt, lockedAt, destroyDueAt })),
    };
  }
}
