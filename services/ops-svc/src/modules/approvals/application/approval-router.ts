// 승인 업무 라우터(BAT-615 LCH-070, ADR-0320 결정 3, BAT-045 BOT-152, F-06-3).
// 지급 묶음·계약 조건 변경·commander 역할 변경·정산서 조정·부정 예매 조치·일반 승인 수명주기를 kind로 나눈다.
// 남용 제한 확인·소명 풀기(BOOKING_RESTRICTION, F-06-4, ADR-0422 결정 4)는 시스템이 만든 승인 업무라 조사 모듈의 AbuseRestrictions가 다룬다.
// 일반 수명주기는 approval_request에 있고, 각 유스케이스의 공개 모양은 그대로 두고 HTTP 경로만 이 라우터를 지난다.
import { ProblemError } from '@peaket/platform';
import { PayoutApprovals, type OpsActor } from '../../payouts/index.js';
import type { RoleChangeApprovals } from '../../admin-accounts/index.js';
import type { AbuseRestrictions, FraudActions } from '../../investigations/index.js';
import { decodeListCursor, encodeListCursor, type ApprovalListCursor } from './list-cursor.js';
import { ContractApprovals } from './contract-approvals.js';
import { PaymentOpsApprovals } from './payment-ops-approvals.js';
import { SettlementAdjustmentApprovals } from './settlement-adjustment-approvals.js';
import { ApprovalLifecycle, type LifecycleRequestInput } from './approval-lifecycle.js';

type AnyView = Record<string, unknown> & { approvalId: string; requestedAt: string };

/** 이어 받는 사이 새로 생긴 업무만큼 더 읽는다 */
const NEW_ROWS_MARGIN = 20;
/** 커서는 부르는 쪽이 보내는 값이라 원천에 묻는 줄 수에 상한을 둔다. 이보다 오래된 업무는 종류·상태로 좁혀 찾는다 */
const SCAN_MAX = 2_000;

const isAfter = (i: AnyView, c: ApprovalListCursor): boolean => i.requestedAt < c.requestedAt || (i.requestedAt === c.requestedAt && i.approvalId < c.approvalId);
const newestFirst = (a: AnyView, b: AnyView): number => (a.requestedAt === b.requestedAt ? (a.approvalId < b.approvalId ? 1 : -1) : a.requestedAt < b.requestedAt ? 1 : -1);

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });

export class ApprovalRouter {
  constructor(
    private readonly payouts: PayoutApprovals,
    private readonly contracts: ContractApprovals,
    private readonly roleChanges: RoleChangeApprovals,
    private readonly adjustments?: SettlementAdjustmentApprovals,
    private readonly fraud?: FraudActions,
    private readonly lifecycle?: ApprovalLifecycle,
    private readonly abuse?: AbuseRestrictions,
    private readonly paymentOps?: PaymentOpsApprovals,
  ) {}

  /**
   * 종류마다 저장소가 달라 한 번에 이어 읽을 수 없다. 원천마다 '지금까지 보인 줄 + 이번 쪽'만큼 최신순으로 받아 합치고, 앞 쪽의 마지막 줄 뒤부터 준다.
   * 원천의 차례도 newestFirst와 같아야 한다(같은 때면 번호가 큰 것 먼저). 다르면 같은 때 만든 업무가 쪽 경계에서 빠진다
   */
  async list(
    { cursor, limit, ...conditions }: { status?: readonly string[] | undefined; awaitingMyApproval?: boolean | undefined; requestedByMe?: boolean | undefined; kind?: readonly string[] | undefined; cursor?: string | undefined; limit: number },
    actor: OpsActor,
  ): Promise<{ items: AnyView[]; nextCursor: string | null }> {
    const after = cursor ? decodeListCursor(cursor) : undefined;
    const shown = after?.shown ?? 0;
    const filter = { ...conditions, limit: after ? Math.min(shown + limit + 1 + NEW_ROWS_MARGIN, SCAN_MAX) : limit + 1 };
    const kinds = filter.kind;
    const [payoutPage, contractPage, rolePage, adjustmentPage, fraudPage, lifecyclePage, abusePage, paymentOpsPage] = await Promise.all([
      this.payouts.list(filter, actor),
      this.contracts.list(filter, actor),
      this.roleChanges.list(filter, actor),
      this.adjustments ? this.adjustments.list(filter, actor) : Promise.resolve({ items: [] }),
      this.fraud ? this.fraud.listApprovals(actor, filter) : Promise.resolve({ items: [], nextCursor: null }),
      this.lifecycle ? this.lifecycle.list(filter, actor) : Promise.resolve({ items: [] }),
      this.abuse ? this.abuse.list(filter, actor) : Promise.resolve({ items: [] }),
      this.paymentOps ? this.paymentOps.list(filter, actor) : Promise.resolve({ items: [] }),
    ]);
    const rows = [
      ...(payoutPage.items as unknown as AnyView[]),
      ...(contractPage.items as unknown as AnyView[]),
      ...(rolePage.items as unknown as AnyView[]),
      ...(adjustmentPage.items as unknown as AnyView[]),
      ...(fraudPage.items as unknown as AnyView[]),
      ...(lifecyclePage.items as unknown as AnyView[]),
      ...(abusePage.items as unknown as AnyView[]),
      ...(paymentOpsPage.items as unknown as AnyView[]),
    ]
      // 종류는 합친 뒤, 자르기 앞에서 거른다. 자른 뒤에 거르면 다른 종류에 밀린 승인이 없는 것처럼 보인다
      .filter((i) => !kinds || kinds.includes(String(i.kind)))
      .filter((i) => !after || isAfter(i, after))
      .sort(newestFirst);
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: last && rows.length > limit ? encodeListCursor({ requestedAt: last.requestedAt, approvalId: last.approvalId, shown: shown + items.length }) : null };
  }

  async create(input: LifecycleRequestInput, actor: OpsActor, idempotencyKey: string): Promise<Record<string, unknown>> {
    if (!this.lifecycle) throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
    return (await this.lifecycle.requestOnce(input, actor, idempotencyKey)) as unknown as Record<string, unknown>;
  }

  /**
   * 승인 종류마다 저장소가 달라 approvalId만으로는 종류를 알 수 없다. 시스템이 만든 남용 제한부터 차례로 물어보고,
   * 마지막에 지급 승인으로 넘긴다. 부정 예매 조회의 not-found는 '다른 종류일 수 있다'는 뜻이라 그대로 넘긴다.
   */
  async get(approvalId: string, actor: OpsActor): Promise<Record<string, unknown>> {
    if (this.abuse && (await this.abuse.exists(approvalId))) return this.abuse.get(approvalId, actor);
    if (this.lifecycle && (await this.lifecycle.find(approvalId))) return (await this.lifecycle.get(approvalId, actor)) as unknown as Record<string, unknown>;
    const contract = await this.contracts.tryGet(approvalId, actor);
    if (contract) return contract as unknown as Record<string, unknown>;
    const role = await this.roleChanges.tryGet(approvalId, actor);
    if (role) return role as unknown as Record<string, unknown>;
    if (this.adjustments && (await this.adjustments.exists(approvalId))) return (await this.adjustments.get(approvalId, actor)) as unknown as Record<string, unknown>;
    if (this.paymentOps && (await this.paymentOps.exists(approvalId))) return (await this.paymentOps.get(approvalId, actor)) as unknown as Record<string, unknown>;
    if (this.fraud) {
      try {
        return await this.fraud.getApproval(approvalId, actor);
      } catch (e) {
        if ((e as { type?: string }).type === 'not-found') {
          // 다른 종류의 승인일 수 있으므로 지급 승인으로 넘긴다
        } else throw e;
      }
    }
    return (await this.payouts.get(approvalId, actor)) as unknown as Record<string, unknown>;
  }

  async approve(approvalId: string, actor: OpsActor, reauthToken: string | undefined, reason?: string, ifMatch?: string, body?: { excludeAccountIds?: string[]; excludeTicketIds?: string[] }): Promise<Record<string, unknown>> {
    if (this.abuse && (await this.abuse.exists(approvalId))) return this.abuse.approve(approvalId, actor, reauthToken, reason, ifMatch);
    if (this.lifecycle && (await this.lifecycle.find(approvalId))) return (await this.lifecycle.approve(approvalId, actor, reauthToken, reason, ifMatch)) as unknown as Record<string, unknown>;
    if (await this.contracts.exists(approvalId)) return (await this.contracts.approve(approvalId, actor, reauthToken, reason)) as unknown as Record<string, unknown>;
    if (await this.roleChanges.exists(approvalId)) return (await this.roleChanges.approve(approvalId, actor, reauthToken)) as unknown as Record<string, unknown>;
    if (this.adjustments && (await this.adjustments.exists(approvalId))) return (await this.adjustments.approve(approvalId, actor, reauthToken, reason)) as unknown as Record<string, unknown>;
    if (this.paymentOps && (await this.paymentOps.exists(approvalId))) return (await this.paymentOps.approve(approvalId, actor, reauthToken)) as unknown as Record<string, unknown>;
    if (this.fraud) {
      const found = await this.fraud.getApprovalOrNull(approvalId);
      if (found) return await this.fraud.approve(approvalId, actor, reauthToken, { ...(reason ? { reason } : {}), ...(body ?? {}) });
    }
    return (await this.payouts.approve(approvalId, actor, reauthToken)) as unknown as Record<string, unknown>;
  }

  async reject(approvalId: string, actor: OpsActor, reason: string, ifMatch?: string): Promise<Record<string, unknown>> {
    if (this.abuse && (await this.abuse.exists(approvalId))) return this.abuse.reject(approvalId, actor, reason, ifMatch);
    if (this.lifecycle && (await this.lifecycle.find(approvalId))) return (await this.lifecycle.reject(approvalId, actor, reason, ifMatch)) as unknown as Record<string, unknown>;
    if (await this.contracts.exists(approvalId)) return (await this.contracts.reject(approvalId, actor, reason)) as unknown as Record<string, unknown>;
    if (await this.roleChanges.exists(approvalId)) return (await this.roleChanges.reject(approvalId, actor, reason)) as unknown as Record<string, unknown>;
    if (this.adjustments && (await this.adjustments.exists(approvalId))) return (await this.adjustments.reject(approvalId, actor, reason)) as unknown as Record<string, unknown>;
    if (this.paymentOps && (await this.paymentOps.exists(approvalId))) return (await this.paymentOps.reject(approvalId, actor, reason)) as unknown as Record<string, unknown>;
    if (this.fraud && (await this.fraud.getApprovalOrNull(approvalId))) return await this.fraud.reject(approvalId, actor, reason);
    return (await this.payouts.reject(approvalId, actor, reason)) as unknown as Record<string, unknown>;
  }

  /** 남용 제한 승인은 시스템이 만들었으므로 철회할 요청자가 없다. 일반·계약·부정 예매 승인은 각 유스케이스가 철회 권한을 보고, 그 밖의 종류는 404다 */
  async withdraw(approvalId: string, actor: OpsActor, reason: string, ifMatch?: string): Promise<Record<string, unknown>> {
    // 시스템이 요청한 남용 제한 승인 업무는 철회할 요청자가 없다
    if (this.abuse && (await this.abuse.exists(approvalId))) throw new ProblemError({ type: 'approval-self-not-allowed', status: 403, title: '요청자는 승인할 수 없습니다', detail: '요청자만 철회할 수 있습니다' });
    if (this.lifecycle && (await this.lifecycle.find(approvalId))) return (await this.lifecycle.withdraw(approvalId, actor, reason, ifMatch)) as unknown as Record<string, unknown>;
    if (await this.contracts.exists(approvalId)) return (await this.contracts.withdraw(approvalId, actor, reason)) as unknown as Record<string, unknown>;
    if (this.fraud && (await this.fraud.getApprovalOrNull(approvalId))) return await this.fraud.withdraw(approvalId, actor, reason);
    throw notFound();
  }

  /** core-svc가 넘긴 양도 회수 소명(ADR-0623) */
  async receiveReclaimAppeal(approvalId: string, i: { appealId: string; accountId: string; submittedAt: string }): Promise<{ result: string }> {
    if (!this.lifecycle) throw new ProblemError({ type: 'approval-link-unavailable', status: 503, title: '승인 업무 연결을 사용할 수 없습니다' });
    return this.lifecycle.receiveReclaimAppeal(approvalId, i);
  }

  /** 내부 tick. 일반 수명주기와 지급 묶음 15시 만료를 함께 본다. */
  async tick(): Promise<{ escalated: number; expired: number; failed: number }> {
    if (!this.lifecycle) return { escalated: 0, expired: 0, failed: 0 };
    return this.lifecycle.tick();
  }
}
