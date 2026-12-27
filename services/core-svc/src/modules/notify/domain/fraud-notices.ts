// 부정 예매 소명·조치 알림(notify §4.5, POL-046 ⑦, ADR-0171·0173·0558). 순수 함수다.
// 앞에 알린 상태(core DB fraud_appeal_notice)와 새 사본을 견주어 무엇을 알릴지 정한다. 문구 변수에는 사건의 다른 계정·점수·근거 신호·조사관 글을 넣지 않는다.
import type { FanNoticeKind, Vars } from './fan-notify.js';

export type FraudParty = 'PAYER' | 'HOLDER';
type AppealState = 'OPEN' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
type ObjectionState = 'NONE' | 'SUBMITTED' | 'ACCEPTED' | 'REJECTED';

/** 알림 판단에 쓰는 사본의 칸(support 모듈이 정규화한 SetFraudAppealView) */
export interface FraudAppealSnapshot {
  readonly accountId: string;
  readonly caseId: string;
  readonly eventId: string;
  readonly party: FraudParty;
  readonly version: number;
  readonly state: AppealState;
  readonly reasonCategories: readonly string[];
  readonly dueAtMs: number;
  readonly lockedTicketIds: readonly string[];
  readonly heldTicketIds: readonly string[];
  readonly excludedTicketIds: readonly string[];
  readonly lockActive: boolean;
  readonly lockExpiresAtMs: number | null;
  readonly objectionDueAtMs: number | null;
  readonly objectionState: ObjectionState;
  readonly actionResult: { readonly cancelledTicketIds: readonly string[]; readonly restrictedUntilMs?: number | null } | null;
  readonly priorityPurchases: readonly { readonly grantId: string; readonly price: number; readonly expiresAtMs: number; readonly status: string }[];
  readonly caseStatus?: string | undefined;
}

/** fraud_appeal_notice 한 행: 마지막으로 알린 상태 */
export interface FraudNoticeState {
  readonly accountId: string;
  readonly caseId: string;
  readonly version: number;
  readonly party: FraudParty;
  readonly appealState: AppealState;
  readonly objectionState: ObjectionState;
  readonly notifiedCancelledCount: number;
  readonly notifiedExcludedCount: number;
  readonly notifiedRestrictedUntil: Date | null;
  readonly notifiedGrantIds: readonly string[];
  readonly notifiedLockActive: boolean;
  /** 소명 요청(FRAUD_APPEAL_REQUESTED·FRAUD_HOLDER_NOTICE)을 적은 판. 전달 상태를 이 판의 이메일로 본다 */
  readonly requestVersion: number | null;
  /** 본인이 소명 화면을 처음 연 때 */
  readonly firstViewedAt: Date | null;
  readonly purgeAfter: Date;
  /** 사건이 끝났는지. 끝나기 전에는 지우지 않는다(ADR-0585) */
  readonly caseEnded: boolean;
  readonly updatedAt: Date;
}

export interface FraudEventInfo {
  readonly productionName: string;
  readonly eventStartsAt: string;
  readonly entryOpensAtMs: number | null;
}

export interface FraudNoticePlan {
  readonly kind: FanNoticeKind;
  /** 중복 키의 판 자리. 우선 구매만 권리 ID다(notify §4.5 '중복 키') */
  readonly discriminator: string;
  readonly vars: Vars;
}

const DAY = 86_400_000;
/** 이의 창이 닫힌 뒤 30일 [가정]에 지운다(docs/data.md fraud_appeal_notice) */
const PURGE_AFTER_MS = 30 * DAY;
/** 끝난 사건의 상태(ops-svc fraud_case.status). 이의가 들어오면 다시 OBJECTED가 되어 열린 것으로 본다 */
const ENDED_CASES: ReadonlySet<string> = new Set(['ACTIONED', 'CLEARED', 'REVERSED']);

const REASON: Readonly<Record<string, string>> = {
  MACRO_BOT: '자동화 프로그램(매크로·봇)',
  QUEUE_BYPASS: '대기열 우회 링크',
  CAPTCHA_BYPASS: '보안문자 우회',
  ACCOUNT_LENDING: '명의 대여·사들인 계정',
  LIMIT_EVASION: '1인 매수 제한 회피',
};
export const FRAUD_REQUEST_KINDS = { PAYER: 'FRAUD_APPEAL_REQUESTED', HOLDER: 'FRAUD_HOLDER_NOTICE' } as const satisfies Record<FraudParty, FanNoticeKind>;

export const fraudNoticeKey = (o: { kind: string; caseId: string; discriminator: string; accountId: string }): string => `${o.kind}:${o.caseId}:${o.discriminator}:${o.accountId}`;

interface NoticeDraft {
  readonly kind: FanNoticeKind;
  readonly vars: Vars;
  /** 없으면 사본의 판이다 */
  readonly discriminator?: string;
}

interface PlanInput {
  readonly prev: FraudNoticeState | undefined;
  readonly view: FraudAppealSnapshot;
  readonly event: FraudEventInfo | undefined;
  readonly nowMs: number;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const reasonsOf = (v: FraudAppealSnapshot): string => v.reasonCategories.map((c) => REASON[c]).filter((x): x is string => x !== undefined).join(', ');
const cancelledCountOf = (v: FraudAppealSnapshot): number => v.actionResult?.cancelledTicketIds.length ?? 0;
const restrictedUntilOf = (v: FraudAppealSnapshot): number | null => v.actionResult?.restrictedUntilMs ?? null;

/** 소명 요청. 아직 요청하지 않았고 조치 없이 열려 있는 사건에만 한 번 보낸다 */
function requestNoticeOf({ prev, view: v }: PlanInput): NoticeDraft | undefined {
  const alreadyRequested = (prev?.requestVersion ?? null) !== null;
  const closed = v.caseStatus === 'CLEARED' || v.caseStatus === 'REVERSED';
  const actioned = cancelledCountOf(v) !== 0 || restrictedUntilOf(v) !== null;
  if (alreadyRequested || v.state !== 'OPEN' || closed || actioned) return undefined;
  if (v.party === 'PAYER') {
    return {
      kind: 'FRAUD_APPEAL_REQUESTED',
      vars: { reasons: reasonsOf(v), dueAt: iso(v.dueAtMs), ticketCount: v.lockedTicketIds.length, ...(v.lockExpiresAtMs === null ? {} : { lockExpiresAt: iso(v.lockExpiresAtMs) }) },
    };
  }
  if (v.heldTicketIds.length > 0 && v.excludedTicketIds.length === 0) return { kind: 'FRAUD_HOLDER_NOTICE', vars: { dueAt: iso(v.dueAtMs), ticketCount: v.heldTicketIds.length } };
  return undefined;
}

/** 양도받은 사람: 받은 표가 새로 취소되거나 취소에서 빠진 것만 알린다 */
function holderNoticesOf({ prev, view: v }: PlanInput): NoticeDraft[] {
  const newlyCancelled = cancelledCountOf(v) - (prev?.notifiedCancelledCount ?? 0);
  const newlyExcluded = v.excludedTicketIds.length - (prev?.notifiedExcludedCount ?? 0);
  if (newlyCancelled <= 0 && newlyExcluded <= 0) return [];
  return [{ kind: 'FRAUD_HOLDER_RESULT', vars: { cancelledCount: Math.max(0, newlyCancelled), excludedCount: Math.max(0, newlyExcluded) } }];
}

/** 결제자: 소명 결과 → 조치 → 이의 결과 → 제한 풀림 → 우선 구매 → 양도 잠금 풀림 차례다 */
function payerNoticesOf(o: PlanInput): NoticeDraft[] {
  const { prev, view: v, nowMs } = o;
  const drafts: NoticeDraft[] = [];
  const cancelled = cancelledCountOf(v);
  const until = restrictedUntilOf(v);
  const before = prev?.notifiedRestrictedUntil?.getTime() ?? null;

  const appealDecided = v.state === 'ACCEPTED' || v.state === 'REJECTED' || v.state === 'EXPIRED';
  if (appealDecided && v.state !== (prev?.appealState ?? 'OPEN')) drafts.push({ kind: 'FRAUD_APPEAL_DECIDED', vars: { result: v.state } });

  const newlyCancelled = cancelled - (prev?.notifiedCancelledCount ?? 0);
  const newlyRestricted = until !== null && (before === null || until > before);
  if (newlyCancelled > 0 || newlyRestricted) {
    drafts.push({
      kind: 'FRAUD_ACTION_NOTICE',
      vars: {
        reasons: reasonsOf(v),
        ...(newlyCancelled > 0 ? { cancelledCount: newlyCancelled } : {}),
        ...(until === null ? {} : { restrictedUntil: iso(until) }),
        ...(v.objectionDueAtMs === null ? {} : { objectionDueAt: iso(v.objectionDueAtMs) }),
      },
    });
  }

  const objectionDecided = v.objectionState === 'ACCEPTED' || v.objectionState === 'REJECTED';
  if (objectionDecided && v.objectionState !== (prev?.objectionState ?? 'NONE')) {
    drafts.push({ kind: 'FRAUD_OBJECTION_DECIDED', vars: { result: v.objectionState, wasRestricted: before !== null, hadCancelled: cancelled > 0 } });
  }
  // 끝 시각이 지나 저절로 끝난 제한은 '풀었다'고 알리지 않는다
  if (before !== null && before > nowMs && until === null) drafts.push({ kind: 'FRAUD_RESTRICTION_LIFTED', vars: {} });
  for (const p of v.priorityPurchases) {
    if (p.status === 'OFFERED' && !(prev?.notifiedGrantIds ?? []).includes(p.grantId)) drafts.push({ kind: 'FRAUD_PRIORITY_PURCHASE', vars: { price: p.price, expiresAt: iso(p.expiresAtMs) }, discriminator: p.grantId });
  }
  if (isTransferLockReleased(o)) drafts.push({ kind: 'FRAUD_TRANSFER_LOCK_RELEASED', vars: {} });
  return drafts;
}

/** 알린 양도 잠금이 풀렸고, 취소되지 않은 표가 남았으며, 아직 입장 전이다 */
function isTransferLockReleased({ prev, view: v, event, nowMs }: PlanInput): boolean {
  const cancelledIds = v.actionResult?.cancelledTicketIds ?? [];
  const hasTicketLeft = v.lockedTicketIds.some((id) => !cancelledIds.includes(id));
  const entryOpensAtMs = event?.entryOpensAtMs ?? null;
  const entered = entryOpensAtMs !== null && nowMs >= entryOpensAtMs;
  return prev?.notifiedLockActive === true && !v.lockActive && hasTicketLeft && !entered;
}

/** 다음에 견줄 상태. 알린 수는 줄이지 않는다 */
function nextStateOf({ prev, view: v, nowMs }: PlanInput, requestVersion: number | null): FraudNoticeState {
  const until = restrictedUntilOf(v);
  return {
    accountId: v.accountId,
    caseId: v.caseId,
    version: v.version,
    party: v.party,
    appealState: v.state,
    objectionState: v.objectionState,
    notifiedCancelledCount: Math.max(cancelledCountOf(v), prev?.notifiedCancelledCount ?? 0),
    notifiedExcludedCount: Math.max(v.excludedTicketIds.length, prev?.notifiedExcludedCount ?? 0),
    notifiedRestrictedUntil: until === null ? null : new Date(until),
    notifiedGrantIds: [...new Set([...(prev?.notifiedGrantIds ?? []), ...v.priorityPurchases.filter((p) => p.status === 'OFFERED').map((p) => p.grantId)])],
    notifiedLockActive: v.party === 'PAYER' && v.lockActive,
    requestVersion,
    firstViewedAt: prev?.firstViewedAt ?? null,
    purgeAfter: new Date(Math.max(nowMs, v.dueAtMs, v.objectionDueAtMs ?? 0, v.lockExpiresAtMs ?? 0, until ?? 0) + PURGE_AFTER_MS),
    caseEnded: v.caseStatus !== undefined && ENDED_CASES.has(v.caseStatus),
    updatedAt: new Date(nowMs),
  };
}

/** 무엇을 알릴지와 다음에 견줄 상태. 판이 크지 않으면 null이다 */
export function planFraudNotices(o: { prev: FraudNoticeState | undefined; view: FraudAppealSnapshot; event: FraudEventInfo | undefined; nowMs: number }): { notices: FraudNoticePlan[]; next: FraudNoticeState } | null {
  const { prev, view: v } = o;
  if (prev && v.version <= prev.version) return null;
  const base: Vars = {
    ...(o.event ? { productionName: o.event.productionName, eventStartsAt: o.event.eventStartsAt } : {}),
    url: `/my/appeals/${v.caseId}`,
  };
  const request = requestNoticeOf(o);
  const drafts = [...(request ? [request] : []), ...(v.party === 'HOLDER' ? holderNoticesOf(o) : payerNoticesOf(o))];
  return {
    notices: drafts.map((d) => ({ kind: d.kind, discriminator: d.discriminator ?? String(v.version), vars: { ...base, ...d.vars } })),
    next: nextStateOf(o, request ? v.version : (prev?.requestVersion ?? null)),
  };
}

export interface FraudRequestDelivery {
  readonly status: 'NONE' | 'PENDING' | 'DELIVERED' | 'FAILED';
  readonly deliveredAt: Date | null;
}

/**
 * 소명 요청이 전달됐는가. 받는 메일 서버가 이메일을 받았거나 본인이 소명 화면을 열었으면 전달이다.
 * 이메일이 닿지 않아 문자를 보냈으면 통신사가 단말에 전했다고 알려 온 때도 전달이다(sms, 소유자 결정 2026-12-25).
 * 웹 푸시를 푸시 서비스가 받은 것과 알림함에 넣은 것은 사람이 받았다는 기록이 아니라 세지 않는다(ADR-0558)
 */
export function fraudRequestDeliveryOf(state: FraudNoticeState | undefined, email: DeliveryView | undefined, sms?: DeliveryView | 'WAITING'): FraudRequestDelivery {
  if (!state) return { status: 'NONE', deliveredAt: null };
  const text = sms === 'WAITING' ? undefined : sms;
  const times = [state.firstViewedAt, receivedAt(email), receivedAt(text)].filter((x): x is Date => x !== null);
  if (times.length > 0) return { status: 'DELIVERED', deliveredAt: new Date(Math.min(...times.map((x) => x.getTime()))) };
  if (state.requestVersion === null) return { status: 'NONE', deliveredAt: null };
  // 문자를 보내는 중이면 아직 실패가 아니다. 문자까지 실패하면 이메일이 살아 있는지로 본다
  if (sms === 'WAITING' || (text && !isFailed(text))) return { status: 'PENDING', deliveredAt: null };
  return { status: email && isFailed(email) ? 'FAILED' : 'PENDING', deliveredAt: null };
}

interface DeliveryView {
  readonly status: string;
  readonly providerStatus?: string | null;
  readonly providerUpdatedAt?: Date | null;
  readonly sentAt: Date;
}
/** 스팸 신고는 받은 사람만 할 수 있다 */
const receivedAt = (d: DeliveryView | undefined): Date | null => (d?.providerStatus === 'DELIVERED' || d?.providerStatus === 'COMPLAINED' ? (d.providerUpdatedAt ?? d.sentAt) : null);
const isFailed = (d: DeliveryView): boolean =>
  d.status === 'FAILED' || d.status === 'DEAD' || d.status === 'EXPIRED' || d.providerStatus === 'BOUNCED' || d.providerStatus === 'REJECTED' || d.providerStatus === 'FAILED';

const KST = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function appealDecisionLine(result: Vars[string] | undefined): string {
  if (result === 'ACCEPTED') return '보내 주신 소명을 받아들였습니다. 이 확인으로 달라지는 것은 없습니다.';
  if (result === 'REJECTED') return '보내 주신 소명을 검토했지만 받아들이지 않았습니다. 조치가 정해지면 결과와 이의 방법을 따로 알려 드립니다.';
  return '기한까지 소명이 오지 않았습니다. 조치가 정해지면 결과와 이의 방법을 따로 알려 드립니다.';
}

/**
 * 이메일 본문. 웹 푸시와 알림함은 잠금 화면이나 옆 사람에게 보일 수 있어 짧은 글(messageOf)만 쓰고, 사유 범주·기한·결과는 여기에만 싣는다.
 * 조사 중에는 정해진 것이 없음을 먼저 적고, 어느 글에서도 받는 사람을 부정 예매자라고 부르지 않는다(소유자 결정 D24-20)
 */
export function fraudEmailBodyOf(kind: FanNoticeKind, vars: Vars, origin: string): string | null {
  const text = (k: string): string => (typeof vars[k] === 'string' ? (vars[k] as string) : '');
  const num = (k: string): number => (typeof vars[k] === 'number' ? (vars[k] as number) : 0);
  const at = (k: string): string => (Number.isFinite(Date.parse(text(k))) ? `${KST.format(new Date(text(k)))}` : '');
  const show = text('productionName') ? `공연: ${text('productionName')}${at('eventStartsAt') ? ` · ${at('eventStartsAt')}` : ''}` : '';
  const reasons = text('reasons') ? `확인하려는 내용: ${text('reasons')}` : '';
  const objection = at('objectionDueAt') ? `결과에 동의하지 않으시면 ${at('objectionDueAt')}까지 이의를 낼 수 있습니다.` : '';
  const lines = ((): string[] | null => {
    switch (kind) {
      case 'FRAUD_APPEAL_REQUESTED':
        return [
          '예매 과정을 확인하고 있어 사정을 여쭙습니다. 아직 정해진 것은 없습니다.',
          show,
          reasons,
          `소명 기한: ${at('dueAt')}까지`,
          num('ticketCount') > 0 ? `확인하는 동안 표 ${num('ticketCount')}장의 양도를 잠갔습니다.${at('lockExpiresAt') ? ` 늦어도 ${at('lockExpiresAt')}에 풀립니다.` : ''} 양도만 막고, 입장과 본인 취소(보통의 취소 수수료가 붙습니다)는 됩니다.` : '',
          '돈이 오가지 않은 가족·지인 대리 예매는 부정 예매가 아닙니다. 그런 경우라면 사정을 적어 주세요.',
        ];
      case 'FRAUD_APPEAL_DECIDED':
        return [appealDecisionLine(vars.result), show];
      case 'FRAUD_ACTION_NOTICE':
        return [
          '검토 결과에 따라 아래와 같이 조치했습니다.',
          show,
          text('reasons') ? `사유: ${text('reasons')}` : '',
          num('cancelledCount') > 0 ? `표 ${num('cancelledCount')}장을 취소했습니다. 3영업일 안에 원래 결제 수단으로 전액 환급합니다.` : '',
          at('restrictedUntil') ? `${at('restrictedUntil')}까지 예매가 제한됩니다.` : '',
          objection,
        ];
      case 'FRAUD_OBJECTION_DECIDED':
        return [
          vars.result === 'ACCEPTED' ? '내신 이의를 받아들였습니다.' : '내신 이의를 검토했지만 받아들이지 않았습니다.',
          show,
          '이유는 소명 화면에서 볼 수 있습니다.',
          vars.result === 'ACCEPTED' && vars.wasRestricted === true ? '이용 제한 풀기를 진행합니다.' : '',
          vars.result === 'ACCEPTED' && vars.hadCancelled === true ? '우선 구매나 보상을 따로 알려 드립니다.' : '',
        ];
      case 'FRAUD_RESTRICTION_LIFTED':
        return ['예매 제한을 풀었습니다. 이제 예매할 수 있습니다.', show];
      case 'FRAUD_PRIORITY_PURCHASE':
        return ['취소했던 표를 원래 가격으로 먼저 살 수 있습니다. 수수료는 없습니다.', show, `가격: ${num('price').toLocaleString('ko-KR')}원`, `기한: ${at('expiresAt')}까지`];
      case 'FRAUD_TRANSFER_LOCK_RELEASED':
        return ['이 회차 표의 양도 잠금이 풀렸습니다.', show];
      case 'FRAUD_HOLDER_NOTICE':
        return [
          '양도로 받으신 표를 확인하고 있습니다. 결제한 예매를 확인하는 과정에 이 표가 포함되었고, 아직 정해진 것은 없습니다.',
          show,
          `가지고 계신 표: ${num('ticketCount')}장`,
          `알려 주실 기한: ${at('dueAt')}까지`,
          '표를 정당하게 받으셨다면 사정을 알려 주세요. 입장은 그대로 할 수 있습니다.',
        ];
      case 'FRAUD_HOLDER_RESULT':
        return [
          show,
          num('cancelledCount') > 0 ? `받으신 표 ${num('cancelledCount')}장이 취소되었습니다. 환급은 결제자에게 갑니다.` : '',
          num('excludedCount') > 0 ? `받으신 표 ${num('excludedCount')}장은 취소하지 않습니다. 그대로 입장할 수 있습니다.` : '',
          '궁금한 점은 고객 문의로 물어보실 수 있습니다.',
        ];
      case 'BOOKING_RESTRICTED':
        return [
          `예매를 여러 번 취소하거나 현장에서 확인이 필요했던 일이 있어 예매를 제한했습니다.${at('endsAt') ? ` 제한은 ${at('endsAt')}까지입니다.` : ''}`,
          '이미 예매하신 표는 그대로 쓰실 수 있습니다.',
          `사정이 있으셨다면 ${at('dueAt')}까지 소명 화면에서 알려 주세요. 담당자가 확인하고 제한을 풀 수 있습니다.`,
        ];
      case 'TRANSFER_RECLAIM_NOTICE':
        return [
          '양도로 받으신 표가 다른 사람의 계정에서 허락 없이 넘어왔다는 신고를 확인하고 있습니다. 아직 정해진 것은 없습니다.',
          show,
          `알려 주실 기한: ${at('dueAt')}까지`,
          '표를 정당하게 받으셨다면 언제, 누구에게서, 어떻게 받았는지 알려 주세요. 신고가 사실로 확인되면 표는 결제한 분에게 돌아갑니다.',
        ];
      case 'TRANSFER_RECLAIM_RESULT':
        return vars.result === 'RECLAIMED'
          ? ['계정 보호 절차로 표가 결제한 분에게 돌아갔습니다. 이 표로는 입장할 수 없습니다.', show, '궁금한 점은 고객 문의로 물어보실 수 있습니다.']
          : ['받으신 표를 회수하지 않습니다. 그대로 쓰실 수 있습니다.', show];
      default:
        return null;
    }
  })();
  if (!lines) return null;
  const url = text('url');
  return [...lines.filter((l) => l !== ''), ...(url.startsWith('/my/') ? [`자세히 보기: ${origin.replace(/\/+$/, '')}${url}`] : [])].join('\n\n');
}
