// 부정 예매 후보 묶음 R1~R6·구매 수 대 한도·점수 범주·결과 지문(docs/features/forensic-replay.md §6.7.3,
// FX-T11, F-04-11). 규칙은 입력만 보는 순수 함수다. 난수·지금 시각·저장소를 쓰지 않는다.
// - R1 강한 연결(기기·연락처·본인확인 충돌 2계정 이상, 결제 수단 3계정 이상)과
//   서로 다른 종류의 약한 연결 둘 이상이 계정을 잇는다.
// - R2~R6은 묶음을 잇지 않고 근거 신호로 붙는다.
// - 후보: R5(입장 토큰 없는 홀드)는 계정 하나도, R3의 다시 쓴 입장 링크·R6은 계정 둘 이상일 때,
//   그 밖에는 계정 둘 이상이고 구매 수 > 1인 한도일 때다.
import { canonicalize, sha256Hex } from './canonical.js';

/** 근거 신호. 번호는 정본 §6.7.3의 규칙과 같다(LINK_GRAPH=R1, SYNC_STEPS=R2, VELOCITY=R3, TIMING_BASELINE=R4, BYPASS_TRACE=R5, POST_MATCH=R6) */
export type FraudSignalName = 'LINK_GRAPH' | 'SYNC_STEPS' | 'VELOCITY' | 'TIMING_BASELINE' | 'BYPASS_TRACE' | 'POST_MATCH';
export type ScoreBand = 'HIGH' | 'MEDIUM' | 'LOW';

export const RULE_VERSION = 'fraud-rules-v1';
export const SIGNAL_ORDER: readonly FraudSignalName[] = [
  'LINK_GRAPH',
  'SYNC_STEPS',
  'VELOCITY',
  'TIMING_BASELINE',
  'BYPASS_TRACE',
  'POST_MATCH',
];

/** §6.7.3의 [가정] 점수. 묶음에 나타난 신호마다 가장 큰 점수를 더한다 */
export const RULE_SCORES = { LINK_GRAPH: 3, SYNC_STEPS: 2, VELOCITY: 2, TIMING_BASELINE: 1, BYPASS_TRACE: 4, POST_MATCH: 4 } as const;
export const VELOCITY_REUSE_SCORE = 3;
export const PURCHASE_SCORE = { ABOVE_LIMIT: 3, TRIPLE_LIMIT: 5 } as const;
/** 점수 범주 경계: 이 점수 이상이면 HIGH·MEDIUM, 모자라면 LOW */
export const SCORE_BANDS = { HIGH: 8, MEDIUM: 5 } as const;

/** R2: 같은 단계를 이 시간 안에 밟은 계정들을 동시 행동으로 본다 */
export const SYNC_WINDOW_MS = 200;
/** R2: 동시 행동이 이만큼의 단계에서 나와야 신호다 */
export const SYNC_MIN_STEPS = 3;
/** R3: 같은 IP·기기의 속도를 재는 창 */
export const VELOCITY_WINDOW_MS = 10 * 60_000;
/** R3: 창 안 계정이 이만큼이면 속도 신호다 */
export const VELOCITY_MIN_ACCOUNTS = 5;
/** R1 약한 연결: 같은 IP를 이 시간 안에 쓴 계정들을 잇는다 */
export const IP_WINDOW_MS = 10 * 60_000;
/** R1 약한 연결: 한 값에 이보다 많은 계정이면 통신사 NAT 같은 공용 값일 수 있어 잇지 않는다 */
export const WEAK_GROUP_MAX_ACCOUNTS = 20;
/** R1 강한 연결: 결제 수단 하나를 이만큼의 계정이 쓰면 강한 연결이다(2계정은 약한 연결) */
export const PAYMENT_STRONG_MIN_ACCOUNTS = 3;
/** R4: 판매 시작부터 단계까지 걸린 시간의 하위 0.1%를 빠른 기준선으로 본다 */
export const TIMING_PERCENTILE = 0.001;
/** R4: 표본이 이보다 적은 단계는 기준선을 만들지 않는다 */
export const TIMING_MIN_SAMPLES = 100;
/** R4: 빠른 단계가 이만큼이어야 신호다 */
export const TIMING_MIN_STEPS = 2;

export interface ClusterLink {
  kind: 'PID' | 'ACCOUNT' | 'DEVICE' | 'CONTACT' | 'PAYMENT_METHOD' | 'IDENTITY_CONFLICT';
  value: string;
  accountId: string;
  journeyId?: string;
  firstSeenAt: number;
  /** 마지막으로 본 시각(밀리초). 없으면 firstSeenAt과 같게 본다 */
  lastSeenAt?: number;
}

export interface ClusterRequest {
  accountId: string;
  ip: string;
  netClass: string;
  asn: number;
  ts: number;
}

export interface ClusterStep {
  accountId: string;
  journeyId: string;
  step: string;
  ts: number;
  queueEntryId?: string;
  seatIds?: readonly string[];
  /** 적재된 inv_step의 주문·구매 세션·결제 수단 연결값. 계정 칸을 여정·주문으로 잇는 데만 쓴다 */
  orderId?: string;
  purchaseSessionId?: string;
  paymentMethodRef?: string;
  /** 원천이 조사용 가명을 계산하지 못했다(refMissing). 이 사건으로 연결 행을 만들지 않는다 */
  refMissing?: boolean;
  /** 티켓 단위 취소(TicketEvent)를 주문 단위 취소(OrderEvent)와 겹치지 않게 세는 데 쓴다 */
  ticketId?: string;
  /** 원천 사건 키. 티켓 ID가 없는 취소를 한 번만 세는 마지막 구분자다 */
  sourceKey?: string;
  /** 원천의 결과·종류 코드(REFUNDED·PARTIALLY_REFUNDED·VOIDED·CANCEL_REQUESTED …) */
  result?: string;
}

export interface ExternalPost {
  postId: string;
  seatIds: readonly string[];
}

export interface ClusterInput {
  eventId: string;
  snapshotVersion: number;
  ruleVersion?: string;
  limitPerPerson: number;
  saleStartMs: number;
  links: readonly ClusterLink[];
  requests: readonly ClusterRequest[];
  steps: readonly ClusterStep[];
  posts?: readonly ExternalPost[];
}

export interface ClusterMember {
  accountId: string;
  signals: FraudSignalName[];
  ticketCount: number;
}

export interface CandidateCluster {
  accounts: string[];
  accountCount: number;
  purchaseCount: number;
  limitPerPerson: number;
  scoreBand: ScoreBand;
  sharedAttributes: string[];
  signals: FraudSignalName[];
  members: ClusterMember[];
  candidate: boolean;
}

export interface ClusterResult {
  eventId: string;
  snapshotVersion: number;
  ruleVersion: string;
  clusters: CandidateCluster[];
  candidateCount: number;
  resultFingerprint: string;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const sortAccounts = (xs: Iterable<string>): string[] => [...xs].sort(cmp);
const sortSignals = (xs: Iterable<FraudSignalName>): FraudSignalName[] => [...new Set(xs)].sort((a, b) => SIGNAL_ORDER.indexOf(a) - SIGNAL_ORDER.indexOf(b));

function pushTo<K, V>(groups: Map<K, V[]>, key: K, value: V): void {
  const list = groups.get(key) ?? [];
  list.push(value);
  groups.set(key, list);
}
function addTo<K, V>(groups: Map<K, Set<V>>, key: K, value: V): void {
  const set = groups.get(key) ?? new Set<V>();
  set.add(value);
  groups.set(key, set);
}

function assertInt(name: string, value: number, min: number): void {
  if (!Number.isInteger(value) || value < min) throw new Error(`${name}은 ${min} 이상 정수여야 한다(${value})`);
}
function assertTime(name: string, value: number): void {
  if (!Number.isFinite(value)) throw new Error(`${name} 시각이 유한한 밀리초가 아니다`);
}

/** 완료된 취소로 세는 결과 코드. CANCEL_REQUESTED 같은 요청 단계는 구매 수에서 빼지 않는다 */
const COMPLETED_CANCELS = new Set(['REFUNDED', 'PARTIALLY_REFUNDED', 'VOIDED']);

/** 계정별 판매 좌석 수(좌석 ID가 없는 판매는 1)와 주문별 판매 좌석 */
function soldOf(steps: readonly ClusterStep[]): { purchases: Map<string, number>; seatsByOrder: Map<string, Set<string>> } {
  const purchases = new Map<string, number>();
  const seatsByOrder = new Map<string, Set<string>>();
  for (const s of steps) {
    if (s.step !== 'SALE' || !s.accountId) continue;
    const seats = s.seatIds ?? [];
    purchases.set(s.accountId, (purchases.get(s.accountId) ?? 0) + (seats.length || 1));
    if (s.orderId) for (const seat of seats) addTo(seatsByOrder, s.orderId, seat);
  }
  return { purchases, seatsByOrder };
}

/** 계정·주문 하나의 취소. 주문 사건과 티켓 사건이 겹쳐 와도 여기서 한 묶음이 된다 */
interface OrderCancel {
  account: string;
  orderId: string;
  seats: Set<string>;
  wholeOrder: boolean;
  tickets: Set<string>;
}

/** 취소 사건 하나를 그 주문의 취소에 더한다 */
function addCancel(cancel: OrderCancel, s: ClusterStep): void {
  const seats = s.seatIds ?? [];
  for (const seat of seats) cancel.seats.add(seat);
  if (seats.length) return;
  const ticketKey = s.ticketId || s.sourceKey;
  if (ticketKey) cancel.tickets.add(ticketKey);
  else if (s.result !== 'PARTIALLY_REFUNDED') cancel.wholeOrder = true;
  // 부분 환불인데 좌석·티켓 ID가 없으면 사건 시각으로 한 번만 센다(같은 밀리초의 두 사건은 하나로 본다)
  else cancel.tickets.add(`@${s.ts}`);
}

/** 완료된 취소를 계정·주문마다 모은다 */
function cancelsByOrder(steps: readonly ClusterStep[]): Iterable<OrderCancel> {
  const cancels = new Map<string, OrderCancel>();
  for (const s of steps) {
    if (s.step !== 'CANCEL' || !s.accountId) continue;
    if (s.result && !COMPLETED_CANCELS.has(s.result)) continue;
    const orderId = s.orderId ?? '';
    const key = `${s.accountId}\u0000${orderId}`;
    const cancel = cancels.get(key) ?? { account: s.accountId, orderId, seats: new Set<string>(), wholeOrder: false, tickets: new Set<string>() };
    addCancel(cancel, s);
    cancels.set(key, cancel);
  }
  return cancels.values();
}

/**
 * SALE 좌석 수 합에서 CANCEL 좌석 수 합을 뺀 계정별 구매 수.
 * 같은 취소가 OrderEvent(REFUNDED·PARTIALLY_REFUNDED)와 TicketEvent(REFUNDED·VOIDED)로
 * 두 번 들어와도 주문 단위로 한 번만 뺀다(F-04-11 계획 §15.4 4). 주문마다
 * (주문 사건이 가리킨 좌석 수 | 전체 환불이면 그 주문의 판매 좌석 수 | 티켓 사건 수)의 최댓값을 쓴다.
 */
export function purchasesOfSteps(steps: readonly ClusterStep[]): Map<string, number> {
  const { purchases, seatsByOrder } = soldOf(steps);
  const cancelled = new Map<string, number>();
  for (const c of cancelsByOrder(steps)) {
    const soldSeats = c.orderId ? seatsByOrder.get(c.orderId)?.size ?? 0 : 0;
    const units = Math.max(c.seats.size, c.wholeOrder ? soldSeats || 1 : 0, c.tickets.size);
    cancelled.set(c.account, (cancelled.get(c.account) ?? 0) + units);
  }
  for (const [account, n] of cancelled) purchases.set(account, Math.max(0, (purchases.get(account) ?? 0) - n));
  return purchases;
}

export interface ResolvedClusterRefs {
  links: ClusterLink[];
  steps: ClusterStep[];
  /** PAY_TRY의 결제 수단 연결값에서 만든 PAYMENT_METHOD 연결(같은 값·계정은 가장 이른 시각 하나) */
  paymentLinks: ClusterLink[];
}

const putMin = (m: Map<string, string>, key: string, value: string): void => {
  if (!key || !value) return;
  const cur = m.get(key);
  if (cur === undefined || cmp(value, cur) < 0) m.set(key, value);
};

/** 여정→계정. 여정에 계정이 둘 이상이면 어느 계정의 사건인지 확정할 수 없다(여정 탈취 등). 그때는 비워 두고 잘못 잇지 않는다 */
function journeyAccountIndex() {
  const accountsByJourney = new Map<string, Set<string>>();
  const add = (journeyId: string, accountId: string): void => {
    if (!journeyId || !accountId) return;
    addTo(accountsByJourney, journeyId, accountId);
  };
  const accountOf = (journeyId: string): string | undefined => {
    const set = accountsByJourney.get(journeyId);
    return set?.size === 1 ? [...set][0] : undefined;
  };
  return { add, accountOf };
}

/**
 * 적재된 inv_step과 inv_link의 빈 계정·여정 칸을 잇는다(F-04-10 계획 §1.2 4 '읽는 쪽이 잇는다').
 * - HOLD_TRY·QUEUE_ENTER·ADMIT은 계정 칸이 비어 있고(원천에 accountId가 없다) 여정으로만 계정을 알 수 있다.
 * - PAY_TRY는 계정·여정이 없고 order_id로 ORDER/SALE 행에 이어진다. 그 주문의 결제 수단 연결값을 PAYMENT_METHOD 연결로 만든다.
 * - 계정이 빈 inv_link(TrustVerdict의 DEVICE)는 여정→계정으로 채운다. 여러 계정이 같은 여정에 있으면 작은 계정 ID를 쓴다(결정적).
 * 입력 배열은 바꾸지 않는다.
 */
export function resolveClusterRefs(o: { links: readonly ClusterLink[]; steps: readonly ClusterStep[] }): ResolvedClusterRefs {
  const journeys = journeyAccountIndex();
  const accountByOrder = new Map<string, string>();
  const journeyByOrder = new Map<string, string>();
  const accountBySession = new Map<string, string>();
  const journeyBySession = new Map<string, string>();
  for (const l of o.links) journeys.add(l.journeyId ?? '', l.accountId);
  for (const s of o.steps) {
    journeys.add(s.journeyId, s.accountId);
    if (s.orderId) {
      putMin(accountByOrder, s.orderId, s.accountId);
      putMin(journeyByOrder, s.orderId, s.journeyId);
    }
    if (s.purchaseSessionId) {
      putMin(accountBySession, s.purchaseSessionId, s.accountId);
      putMin(journeyBySession, s.purchaseSessionId, s.journeyId);
    }
  }
  const steps = o.steps.map((s) => {
    const accountId =
      s.accountId ||
      (s.orderId ? accountByOrder.get(s.orderId) : undefined) ||
      (s.purchaseSessionId ? accountBySession.get(s.purchaseSessionId) : undefined) ||
      journeys.accountOf(s.journeyId) ||
      '';
    const journeyId =
      s.journeyId || (s.orderId ? journeyByOrder.get(s.orderId) : undefined) || (s.purchaseSessionId ? journeyBySession.get(s.purchaseSessionId) : undefined) || '';
    return accountId === s.accountId && journeyId === s.journeyId ? s : { ...s, accountId, journeyId };
  });
  for (const s of steps) journeys.add(s.journeyId, s.accountId);
  const links = o.links.map((l) => {
    const accountId = l.accountId || journeys.accountOf(l.journeyId ?? '') || '';
    return accountId === l.accountId ? l : { ...l, accountId };
  });
  const payments = new Map<string, ClusterLink>();
  for (const s of steps) {
    if (s.step !== 'PAY_TRY' || s.refMissing || !s.paymentMethodRef || !s.accountId) continue;
    const key = `${s.paymentMethodRef}\u0000${s.accountId}`;
    const cur = payments.get(key);
    if (cur === undefined || s.ts < cur.firstSeenAt) {
      payments.set(key, {
        kind: 'PAYMENT_METHOD',
        value: s.paymentMethodRef,
        accountId: s.accountId,
        journeyId: s.journeyId || (s.orderId ? journeyByOrder.get(s.orderId) ?? '' : ''),
        firstSeenAt: s.ts,
      });
    }
  }
  const paymentLinks = [...payments.values()].sort((a, b) => cmp(a.value, b.value) || cmp(a.accountId, b.accountId));
  return { links, steps, paymentLinks };
}

/** 계정을 잇는 합집합 찾기. 뿌리는 항상 작은 계정 ID라 입력 순서가 달라도 같은 묶음이 나온다 */
function unionFind(accounts: Iterable<string>) {
  const parent = new Map<string, string>();
  for (const a of accounts) parent.set(a, a);
  const find = (a: string): string => {
    let r = a;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let c = a;
    while (parent.get(c) !== c) {
      const next = parent.get(c)!;
      parent.set(c, r);
      c = next;
    }
    return r;
  };
  const union = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  };
  return { find, union };
}

/** 두 계정을 순서 없이 가리키는 키(작은 ID가 앞). 같은 약한 연결을 한 번만 세려고 쓴다 */
function weakPairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function checkInputAndResolveRuleVersion(input: ClusterInput): string {
  if (!input.eventId) throw new Error('후보: 회차 ID가 필요하다');
  assertInt('후보 판(snapshotVersion)', input.snapshotVersion, 1);
  assertInt('1인 한도(limitPerPerson)', input.limitPerPerson, 1);
  assertTime('판매 시작', input.saleStartMs);
  const ruleVersion = input.ruleVersion ?? RULE_VERSION;
  if (!ruleVersion) throw new Error('후보: 규칙 판이 필요하다');
  for (const l of input.links) {
    if (!l.accountId) throw new Error('후보: 연결의 계정 ID가 필요하다');
    assertTime('연결 본 시각', l.firstSeenAt);
  }
  for (const r of input.requests) {
    if (!r.accountId || !r.ip) throw new Error('후보: 요청의 계정·IP가 필요하다');
    assertInt('ASN', r.asn, 0);
    assertTime('요청 시각', r.ts);
  }
  for (const s of input.steps) {
    if (!s.step) throw new Error('후보: 단계 이름이 필요하다');
    assertTime('단계 시각', s.ts);
  }
  return ruleVersion;
}

/** 묶음 대상은 홀드·주문을 시도했거나 구매가 남은 계정이다(신호만 있고 대상이 아닌 계정은 묶지 않는다) */
function targetAccounts(steps: readonly ClusterStep[], purchases: ReadonlyMap<string, number>): Set<string> {
  const targets = new Set<string>();
  for (const s of steps) {
    if (s.accountId && (s.step === 'HOLD_TRY' || s.step === 'ORDER')) targets.add(s.accountId);
  }
  for (const [a, n] of purchases) if (n > 0) targets.add(a);
  return targets;
}

/** 시각순 목록의 항목마다, 그 항목에서 끝나고 windowMs 안에 드는 구간을 차례로 넘긴다 */
function forEachTrailingWindow<T>(sorted: readonly T[], timeOf: (x: T) => number, windowMs: number, visit: (window: T[]) => void): void {
  for (let right = 0; right < sorted.length; right += 1) {
    let left = right;
    while (left > 0 && timeOf(sorted[right]!) - timeOf(sorted[left - 1]!) <= windowMs) left -= 1;
    visit(sorted.slice(left, right + 1));
  }
}

interface StrongGroup {
  kind: string;
  accounts: string[];
}
interface WeakPair {
  a: string;
  b: string;
  kinds: Set<string>;
}

/** 강한 연결을 만들 수 있는 연결 종류(이 차례로 묶는다) */
const STRONG_LINK_KINDS = ['DEVICE', 'CONTACT', 'IDENTITY_CONFLICT', 'PAYMENT_METHOD'] as const;

/** 연결 종류 → 값 → 그 값을 함께 쓴 대상 계정 */
function accountsByLink(targets: ReadonlySet<string>, links: readonly ClusterLink[]): Map<string, Map<string, Set<string>>> {
  const groups = new Map<string, Map<string, Set<string>>>();
  for (const kind of STRONG_LINK_KINDS) groups.set(kind, new Map());
  for (const l of links) {
    const byValue = groups.get(l.kind);
    if (byValue && targets.has(l.accountId)) addTo(byValue, l.value, l.accountId);
  }
  return groups;
}

/** 호스팅·프록시 망의 ASN마다 그 망을 쓴 계정 */
function accountsByHostingAsn(requests: readonly ClusterRequest[]): Map<number, Set<string>> {
  const byAsn = new Map<number, Set<string>>();
  for (const r of requests) {
    if (r.asn <= 0 || (r.netClass !== 'HOSTING' && r.netClass !== 'PROXY')) continue;
    addTo(byAsn, r.asn, r.accountId);
  }
  return byAsn;
}

/** R1 연결 그래프: 강한 연결, 그리고 서로 다른 종류의 약한 연결 둘 이상으로 대상 계정을 잇는다 */
function buildLinkGraph(targets: ReadonlySet<string>, links: readonly ClusterLink[], requests: readonly ClusterRequest[]) {
  const uf = unionFind(targets);
  const linkAccounts = new Set<string>();
  const strongGroups: StrongGroup[] = [];
  const weakPairs = new Map<string, WeakPair>();
  const markLinked = (accounts: readonly string[]): void => {
    for (const a of accounts) linkAccounts.add(a);
  };
  const addWeak = (kind: string, a: string, b: string): void => {
    if (a === b || !targets.has(a) || !targets.has(b)) return;
    const key = weakPairKey(a, b);
    const cur = weakPairs.get(key) ?? { a: a < b ? a : b, b: a < b ? b : a, kinds: new Set<string>() };
    cur.kinds.add(kind);
    weakPairs.set(key, cur);
  };
  const addStrong = (kind: string, list: string[]): void => {
    strongGroups.push({ kind, accounts: list });
    markLinked(list);
    for (let i = 1; i < list.length; i += 1) uf.union(list[0]!, list[i]!);
  };
  /** 한 값을 함께 쓴 계정들을 둘씩 약한 연결로 잇는다. 공용 값일 만큼 많으면 잇지 않는다 */
  const addWeakGroup = (kind: string, accounts: string[]): void => {
    if (accounts.length < 2 || accounts.length > WEAK_GROUP_MAX_ACCOUNTS) return;
    markLinked(accounts);
    for (let i = 0; i < accounts.length; i += 1) {
      for (let j = i + 1; j < accounts.length; j += 1) addWeak(kind, accounts[i]!, accounts[j]!);
    }
  };

  // R1 강한 연결과 결제 수단 약한 연결
  for (const [kind, byValue] of accountsByLink(targets, links)) {
    const strongMin = kind === 'PAYMENT_METHOD' ? PAYMENT_STRONG_MIN_ACCOUNTS : 2;
    for (const accounts of byValue.values()) {
      const list = sortAccounts(accounts);
      if (list.length >= strongMin) {
        addStrong(kind, list);
      } else if (kind === 'PAYMENT_METHOD' && list.length === 2) {
        markLinked(list);
        addWeak('PAYMENT_METHOD', list[0]!, list[1]!);
      }
    }
  }

  // R1 약한 연결: 10분 창의 같은 IP(20계정 이하), 호스팅·프록시 같은 ASN(20계정 이하)
  const byIp = new Map<string, ClusterRequest[]>();
  for (const r of requests) pushTo(byIp, r.ip, r);
  for (const list of byIp.values()) {
    list.sort((a, b) => a.ts - b.ts || cmp(a.accountId, b.accountId));
    forEachTrailingWindow(list, (r) => r.ts, IP_WINDOW_MS, (window) => addWeakGroup('IP', sortAccounts(new Set(window.map((r) => r.accountId)))));
  }
  for (const accounts of accountsByHostingAsn(requests).values()) addWeakGroup('ASN', sortAccounts(accounts));
  for (const p of weakPairs.values()) if (p.kinds.size >= 2) uf.union(p.a, p.b);

  return { uf, linkAccounts, strongGroups, weakPairs };
}

/** R2 여러 계정이 같은 단계를 200ms 안에 밟은 일이 세 단계 이상 */
function syncStepAccounts(steps: readonly ClusterStep[]): Set<string> {
  const participants = new Set<string>();
  let syncStepCount = 0;
  const byStep = new Map<string, ClusterStep[]>();
  for (const s of steps) {
    if (!s.accountId) continue;
    pushTo(byStep, s.step, s);
  }
  for (const list of byStep.values()) {
    list.sort((a, b) => a.ts - b.ts || cmp(a.accountId, b.accountId));
    let burst = false;
    forEachTrailingWindow(list, (s) => s.ts, SYNC_WINDOW_MS, (window) => {
      const accounts = new Set(window.map((s) => s.accountId));
      if (accounts.size < 2) return;
      burst = true;
      for (const a of accounts) participants.add(a);
    });
    if (burst) syncStepCount += 1;
  }
  return syncStepCount >= SYNC_MIN_STEPS ? participants : new Set<string>();
}

/** R3 같은 IP·기기에서 10분 안 계정 5개 이상 */
function velocityWindowAccounts(requests: readonly ClusterRequest[], deviceLinks: readonly ClusterLink[]): Set<string> {
  const velocityAccounts = new Set<string>();
  const addCrowded = (window: readonly { accountId: string }[]): void => {
    const accounts = new Set(window.map((x) => x.accountId));
    if (accounts.size >= VELOCITY_MIN_ACCOUNTS) for (const a of accounts) velocityAccounts.add(a);
  };
  const byVelocityIp = new Map<string, ClusterRequest[]>();
  for (const r of requests) pushTo(byVelocityIp, r.ip, r);
  for (const list of byVelocityIp.values()) {
    list.sort((a, b) => a.ts - b.ts);
    forEachTrailingWindow(list, (r) => r.ts, VELOCITY_WINDOW_MS, addCrowded);
  }
  // 기기 속도는 처음·마지막으로 본 시각을 모두 쓴다. 한 번 본 시각만 쓰면 오래 함께 쓴 기기를 놓친다.
  const byDeviceUses = new Map<string, { accountId: string; at: number }[]>();
  for (const l of deviceLinks) {
    pushTo(byDeviceUses, l.value, { accountId: l.accountId, at: l.firstSeenAt });
    const last = l.lastSeenAt ?? l.firstSeenAt;
    if (last !== l.firstSeenAt) pushTo(byDeviceUses, l.value, { accountId: l.accountId, at: last });
  }
  for (const list of byDeviceUses.values()) {
    list.sort((a, b) => a.at - b.at || cmp(a.accountId, b.accountId));
    forEachTrailingWindow(list, (u) => u.at, VELOCITY_WINDOW_MS, addCrowded);
  }
  return velocityAccounts;
}

interface DeviceSighting {
  value: string;
  firstSeenAt: number;
}

/**
 * ADMIT 하나가 쓴 기기 하나를 고른다. 그 여정에 기기가 여럿이면(사용자가 기기를 바꿈)
 * ADMIT 시각 전에 마지막으로 본 기기, 없으면 가장 이른 기기를 쓴다. 같은 시각이면 값 순서로 정한다.
 */
function deviceAt(sightings: readonly DeviceSighting[] | undefined, ts: number): string | undefined {
  if (!sightings?.length) return undefined;
  let best: DeviceSighting | undefined;
  for (const d of sightings) {
    if (d.firstSeenAt > ts) continue;
    if (!best || d.firstSeenAt > best.firstSeenAt || (d.firstSeenAt === best.firstSeenAt && d.value < best.value)) best = d;
  }
  if (best) return best.value;
  for (const d of sightings) {
    if (!best || d.firstSeenAt < best.firstSeenAt || (d.firstSeenAt === best.firstSeenAt && d.value < best.value)) best = d;
  }
  return best?.value;
}

/** R3 같은 입장 링크를 다른 기기에서 다시 쓴 계정 */
function admissionReuseAccounts(steps: readonly ClusterStep[], deviceLinks: readonly ClusterLink[]): Set<string> {
  const devicesByJourney = new Map<string, DeviceSighting[]>();
  for (const l of deviceLinks) {
    if (!l.journeyId) continue;
    pushTo(devicesByJourney, l.journeyId, { value: l.value, firstSeenAt: l.firstSeenAt });
  }
  const admissionReuse = new Set<string>();
  const byQueueEntry = new Map<string, ClusterStep[]>();
  for (const s of steps) {
    if (s.step !== 'ADMIT' || !s.queueEntryId) continue;
    pushTo(byQueueEntry, s.queueEntryId, s);
  }
  for (const list of byQueueEntry.values()) {
    // 입장 링크 하나를 다른 기기에서 다시 썼는지는 ADMIT마다 고른 기기로 센다.
    // 한 여정에서 기기를 바꾼 것(ADMIT 하나, 기기 둘)은 다시 쓴 입장 링크가 아니다.
    const admitted = list
      .map((s) => ({ s, device: deviceAt(devicesByJourney.get(s.journeyId), s.ts) }))
      .filter((x): x is { s: ClusterStep; device: string } => !!x.device);
    if (new Set(admitted.map((x) => x.device)).size < 2) continue;
    for (const { s } of admitted) {
      if (s.accountId) admissionReuse.add(s.accountId);
    }
  }
  return admissionReuse;
}

/** R4 판매 시작부터 단계까지 하위 0.1%보다 빠른 단계 둘 이상 */
function fastTimingAccounts(steps: readonly ClusterStep[], saleStartMs: number): Set<string> {
  const firstByStepAccount = new Map<string, Map<string, number>>();
  for (const s of steps) {
    if (!s.accountId) continue;
    const byAccount = firstByStepAccount.get(s.step) ?? new Map<string, number>();
    const duration = s.ts - saleStartMs;
    if (!byAccount.has(s.accountId) || duration < byAccount.get(s.accountId)!) byAccount.set(s.accountId, duration);
    firstByStepAccount.set(s.step, byAccount);
  }
  const fastStepCount = new Map<string, number>();
  for (const byAccount of firstByStepAccount.values()) {
    const durations = [...byAccount.entries()].filter(([, d]) => d >= 0).sort((a, b) => a[1] - b[1]);
    if (durations.length < TIMING_MIN_SAMPLES) continue;
    const threshold = durations[Math.floor(TIMING_PERCENTILE * (durations.length - 1))]![1];
    for (const [a, d] of durations) {
      if (d < threshold) fastStepCount.set(a, (fastStepCount.get(a) ?? 0) + 1);
    }
  }
  const timingAccounts = new Set<string>();
  for (const [a, n] of fastStepCount) if (n >= TIMING_MIN_STEPS) timingAccounts.add(a);
  return timingAccounts;
}

/** R5 입장 토큰 없는 홀드 시도(같은 여정에 ADMIT가 없다) */
function bypassHoldAccounts(links: readonly ClusterLink[], steps: readonly ClusterStep[]): Set<string> {
  const journeysWithAdmit = new Set(steps.filter((s) => s.step === 'ADMIT' && s.journeyId).map((s) => s.journeyId));
  // 여정의 계정이 하나일 때만 쓴다. 둘 이상이면(탈취 등) 어느 계정의 홀드인지 확정할 수 없고,
  // 입력 순서에 따라 답이 달라지면 안 된다(같은 입력이면 같은 결과).
  const journeys = journeyAccountIndex();
  for (const l of links) journeys.add(l.journeyId ?? '', l.accountId);
  for (const s of steps) journeys.add(s.journeyId, s.accountId);
  const bypassAccounts = new Set<string>();
  for (const s of steps) {
    if (s.step !== 'HOLD_TRY' || !s.journeyId || journeysWithAdmit.has(s.journeyId)) continue;
    const account = s.accountId || journeys.accountOf(s.journeyId);
    if (account) bypassAccounts.add(account);
  }
  return bypassAccounts;
}

function saleSeatsOfAccounts(steps: readonly ClusterStep[]): Map<string, string[]> {
  const saleSeatsByAccount = new Map<string, string[]>();
  for (const s of steps) {
    if (s.step !== 'SALE' || !s.accountId) continue;
    for (const seat of s.seatIds ?? []) pushTo(saleSeatsByAccount, s.accountId, seat);
  }
  return saleSeatsByAccount;
}

interface ClusterEvidence {
  limitPerPerson: number;
  purchases: ReadonlyMap<string, number>;
  accountSignals: readonly (readonly [FraudSignalName, ReadonlySet<string>])[];
  strongGroups: readonly StrongGroup[];
  weakPairs: ReadonlyMap<string, WeakPair>;
  admissionReuse: ReadonlySet<string>;
  saleSeatsByAccount: ReadonlyMap<string, string[]>;
  postSeats: ReadonlySet<string>;
}

/** 묶음 안의 강한·약한 연결과 공유한 속성 */
function connectionsWithin(accounts: readonly string[], evidence: ClusterEvidence) {
  let strong = false;
  let weak = false;
  const shared = new Set<string>();
  for (const g of evidence.strongGroups) {
    if (g.accounts.filter((a) => accounts.includes(a)).length >= 2) {
      strong = true;
      shared.add(g.kind);
    }
  }
  for (const p of evidence.weakPairs.values()) {
    const inA = accounts.includes(p.a);
    const inB = accounts.includes(p.b);
    if (inA || inB) weak = true;
    if (inA && inB) for (const k of p.kinds) shared.add(k);
  }
  return { strong, weak, shared };
}

/** 묶음 구성원마다의 근거 신호. R6은 게시물 좌석을 산 계정에만 붙는다 */
function memberSignalsOf(accounts: readonly string[], evidence: ClusterEvidence): Map<string, Set<FraudSignalName>> {
  const { saleSeatsByAccount, postSeats } = evidence;
  const memberSignals = new Map<string, Set<FraudSignalName>>();
  for (const a of accounts) memberSignals.set(a, new Set());
  const add = (a: string, s: FraudSignalName) => memberSignals.get(a)?.add(s);
  for (const a of accounts) {
    for (const [signal, flagged] of evidence.accountSignals) if (flagged.has(a)) add(a, signal);
  }
  const seatsOfCluster = accounts.flatMap((a) => saleSeatsByAccount.get(a) ?? []);
  for (const seat of seatsOfCluster) {
    if (!postSeats.has(seat)) continue;
    for (const a of accounts) if ((saleSeatsByAccount.get(a) ?? []).includes(seat)) add(a, 'POST_MATCH');
  }
  return memberSignals;
}

/** 강한 연결은 3점, 약한 연결만 있으면 1점. 그 위에 신호별 점수와 구매 수 점수를 더한다 */
function scoreBandOf(o: {
  strong: boolean;
  weak: boolean;
  signals: readonly FraudSignalName[];
  reuse: boolean;
  purchaseCount: number;
  limitPerPerson: number;
}): ScoreBand {
  let score = o.strong ? RULE_SCORES.LINK_GRAPH : o.weak ? 1 : 0;
  if (o.signals.includes('SYNC_STEPS')) score += RULE_SCORES.SYNC_STEPS;
  if (o.signals.includes('VELOCITY')) score += o.reuse ? VELOCITY_REUSE_SCORE : RULE_SCORES.VELOCITY;
  if (o.signals.includes('TIMING_BASELINE')) score += RULE_SCORES.TIMING_BASELINE;
  if (o.signals.includes('BYPASS_TRACE')) score += RULE_SCORES.BYPASS_TRACE;
  if (o.signals.includes('POST_MATCH')) score += RULE_SCORES.POST_MATCH;
  const purchaseScore =
    o.purchaseCount >= 3 * o.limitPerPerson
      ? PURCHASE_SCORE.TRIPLE_LIMIT
      : o.purchaseCount > o.limitPerPerson
        ? PURCHASE_SCORE.ABOVE_LIMIT
        : 0;
  score += purchaseScore;
  return score >= SCORE_BANDS.HIGH ? 'HIGH' : score >= SCORE_BANDS.MEDIUM ? 'MEDIUM' : 'LOW';
}

/** 연결 요소 하나를 묶음으로 만든다. 보고하지 않을 묶음이면 undefined */
function describeCluster(accounts: string[], evidence: ClusterEvidence): CandidateCluster | undefined {
  const { limitPerPerson, purchases } = evidence;
  const memberSignals = memberSignalsOf(accounts, evidence);
  const { strong, weak, shared } = connectionsWithin(accounts, evidence);
  const signals = sortSignals([...memberSignals.values()].flatMap((s) => [...s]));
  const purchaseCount = accounts.reduce((sum, a) => sum + (purchases.get(a) ?? 0), 0);
  const reuse = accounts.some((a) => evidence.admissionReuse.has(a));
  // R5(우회)는 계정 하나로도 후보, 그 밖에는 계정 둘 이상이고 한도 초과·R6·입장 링크 재사용 가운데 하나여야 후보다
  const candidate =
    signals.includes('BYPASS_TRACE') ||
    (accounts.length >= 2 && (purchaseCount > limitPerPerson || signals.includes('POST_MATCH') || reuse));
  // 계정 하나짜리 묶음은 근거 신호가 있을 때만 낸다(아무 근거 없는 계정 하나를 보고하지 않는다)
  if (accounts.length < 2 && signals.length === 0) return undefined;

  return {
    accounts,
    accountCount: accounts.length,
    purchaseCount,
    limitPerPerson,
    scoreBand: scoreBandOf({ strong, weak, signals, reuse, purchaseCount, limitPerPerson }),
    sharedAttributes: [...shared].sort(cmp),
    signals,
    members: accounts.map((a) => ({
      accountId: a,
      signals: sortSignals(memberSignals.get(a) ?? []),
      ticketCount: purchases.get(a) ?? 0,
    })),
    candidate,
  };
}

/**
 * R1~R6 신호로 계정 묶음을 만들고 점수 범주·후보 여부·결과 지문을 낸다.
 * 입력 배열의 순서를 바꿔도 같은 답이 나오게 계정·신호를 정렬한다.
 */
export function computeClusters(input: ClusterInput): ClusterResult {
  const ruleVersion = checkInputAndResolveRuleVersion(input);
  const purchases = purchasesOfSteps(input.steps);
  const targets = targetAccounts(input.steps, purchases);
  const { uf, linkAccounts, strongGroups, weakPairs } = buildLinkGraph(targets, input.links, input.requests);
  const syncAccounts = syncStepAccounts(input.steps);
  const deviceLinks = input.links.filter((l) => l.kind === 'DEVICE');
  const velocityAccounts = velocityWindowAccounts(input.requests, deviceLinks);
  const admissionReuse = admissionReuseAccounts(input.steps, deviceLinks);
  // 다시 쓴 입장 링크도 R3 속도 신호다
  for (const a of admissionReuse) velocityAccounts.add(a);
  const timingAccounts = fastTimingAccounts(input.steps, input.saleStartMs);
  const bypassAccounts = bypassHoldAccounts(input.links, input.steps);

  // 묶음(연결 요소) 만들기
  const components = new Map<string, string[]>();
  for (const a of targets) pushTo(components, uf.find(a), a);
  const evidence: ClusterEvidence = {
    limitPerPerson: input.limitPerPerson,
    purchases,
    accountSignals: [
      ['LINK_GRAPH', linkAccounts],
      ['SYNC_STEPS', syncAccounts],
      ['VELOCITY', velocityAccounts],
      ['TIMING_BASELINE', timingAccounts],
      ['BYPASS_TRACE', bypassAccounts],
    ],
    strongGroups,
    weakPairs,
    admissionReuse,
    saleSeatsByAccount: saleSeatsOfAccounts(input.steps),
    postSeats: new Set((input.posts ?? []).flatMap((p) => p.seatIds)),
  };

  const clusters: CandidateCluster[] = [];
  for (const raw of components.values()) {
    const cluster = describeCluster(sortAccounts(raw), evidence);
    if (cluster) clusters.push(cluster);
  }
  clusters.sort((a, b) => cmp(a.accounts[0]!, b.accounts[0]!));

  const body = {
    eventId: input.eventId,
    snapshotVersion: input.snapshotVersion,
    ruleVersion,
    clusters: clusters.map((c) => ({
      accounts: c.accounts,
      accountCount: c.accountCount,
      purchaseCount: c.purchaseCount,
      limitPerPerson: c.limitPerPerson,
      scoreBand: c.scoreBand,
      sharedAttributes: c.sharedAttributes,
      signals: c.signals,
      members: c.members.map((m) => ({ accountId: m.accountId, signals: m.signals, ticketCount: m.ticketCount })),
      candidate: c.candidate,
    })),
  };
  return {
    ...body,
    candidateCount: clusters.filter((c) => c.candidate).length,
    resultFingerprint: sha256Hex(canonicalize(body)),
  };
}
