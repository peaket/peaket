// 공연 리포트의 절(docs/features/analytics.md §8.2, F-04-25, ADR-0703). 지표 뷰가 센 수를 계약 EventReport의 칸으로 옮긴다.
// 여기서 새로 세지 않는다. 비율과 평균은 뷰가 준 분자·분모로만 나눈다. 원천이 없는 칸은 0으로 채우지 않고 비운다.
// 아래 모양은 openapi EventReport의 절과 같다(도메인은 계약 생성물을 가져오지 않는다).

export interface StageLine {
  kind: string;
  line: string;
  count?: number;
  isCounted: boolean;
  averageSeconds?: number;
}

export interface MinuteFlow {
  minute: number;
  entries: number;
  admissions: number;
  approvals: number;
  challenges?: number;
  isChallengeHidden: boolean;
}

export interface TierCurve {
  tier: string;
  tierName?: string;
  seats: number;
  soldOutMinute?: number;
  /** 매진 분이 없을 때만 있다. 참이면 유보석 기록이 없어 셀 수 없고, 거짓이면 매진되지 않았다(ADR-0720) */
  isSoldOutUnknown?: boolean;
  points: { minute: number; soldSeats: number }[];
}

export interface Contention {
  tier: string;
  tierName?: string;
  minuteFrom: number;
  attempts: number;
  conflicts: number;
}

export interface Share {
  name: string;
  count: number;
  share?: number;
}

export interface ProviderResult {
  pg: string;
  approvalRate?: number;
  approvedCount?: number;
  attemptCount?: number;
  p99Ms?: number;
}

export interface RefundRoute {
  route: string;
  count: number;
  amount: number;
}

/** 사람이 확인한 표본으로 추정한 놓친 봇(SCR-067). 판단 못 함을 뺀 답이 하나도 없으면 비율이 없다 */
export interface MissedBots {
  reviewedCount: number;
  targetCount: number;
  missedBotRate?: number;
  ci95Low?: number;
  ci95High?: number;
}

export interface BotReviewSection extends Partial<MissedBots> {
  postLabelBotSessions?: number;
  postLabelHumanSessions?: number;
  shadowComparedSessions?: number;
  shadowDisagreedSessions?: number;
  unlinkedSessions?: number;
  totalSessions?: number;
}

export interface AppealSection {
  openedCount: number;
  decidedCount: number;
  upheldCount: number;
}

export interface FraudActionSection {
  caseCount: number;
  appealRequestedAccounts: number;
  appealAcceptedAccounts: number;
  objectionAcceptedAccounts: number;
  actionedAccounts: number;
  actionedTickets: number;
}

export interface CloseDifferences {
  seats?: number;
  salesWon?: number;
  funnelRatio?: number;
  settlementWon?: number;
}

/** 차원이 있는 지표 한 줄(결제사·실패 범주·환불 경로 등) */
export interface MetricBreakdown {
  readonly metric: string;
  readonly name: string;
  readonly value?: number;
  readonly numerator?: number;
  readonly denominator?: number;
  readonly sampleSize?: number;
}

/** 뷰의 회차 합계 줄(mtr_event_report.bot). 원천이 없으면 isCounted가 거짓이다 */
export interface EventCount {
  readonly line: string;
  readonly count: number;
  readonly isCounted: boolean;
}

/** 원천(ClickHouse)이 절을 만들려고 넘기는 값 */
export interface SectionSource {
  readonly stageFlow: readonly StageLine[];
  readonly minuteFlow: readonly MinuteFlow[];
  readonly salesCurve: readonly TierCurve[];
  readonly seatContention: readonly Contention[];
  readonly breakdowns: readonly MetricBreakdown[];
  readonly counts: readonly EventCount[];
  readonly fraudActions?: FraudActionSection;
  readonly differences?: CloseDifferences;
  readonly qualityNotes: readonly string[];
}

/** 운영 명령이나 경보 한 줄(openapi OpsTimelineEntry). 사유 글과 계정은 싣지 않는다 */
export interface TimelineLine {
  kind: 'COMMAND' | 'ALERT';
  at: string;
  commandId?: string;
  commandType?: string;
  stage?: string;
  actorRole?: string;
  severity?: string;
  title?: string;
  endedAt?: string;
}

/** 리포트를 만들 때 ops-svc가 자기 기록에서 더하는 것 */
export interface ReportExtras {
  readonly missedBots?: MissedBots;
  readonly timeline?: { readonly lines: readonly TimelineLine[]; readonly isTruncated: boolean };
}

export interface ReportSections {
  stageFlow?: StageLine[];
  minuteFlow?: MinuteFlow[];
  salesCurve?: TierCurve[];
  seatContention?: Contention[];
  autoAssignments?: Share[];
  paymentFailures?: Share[];
  paymentProviders?: ProviderResult[];
  refunds?: RefundRoute[];
  botReview?: BotReviewSection;
  appeals?: AppealSection;
  fraudActions?: FraudActionSection;
  timeline?: TimelineLine[];
  timelineTruncated?: boolean;
}

const sharesOf = (rows: readonly MetricBreakdown[], metric: string): Share[] =>
  rows
    .filter((r) => r.metric === metric)
    .map((r) => ({ name: r.name, count: r.numerator ?? 0, ...(r.value !== undefined ? { share: r.value } : {}) }))
    .sort((a, b) => b.count - a.count);

function providersOf(rows: readonly MetricBreakdown[]): ProviderResult[] {
  const p99 = new Map(rows.filter((r) => r.metric === 'pg_latency_p99_ms').map((r) => [r.name, r.value]));
  return rows
    .filter((r) => r.metric === 'pg_approval_rate')
    .map((r) => {
      const slowest = p99.get(r.name);
      return {
        pg: r.name,
        ...(r.value !== undefined ? { approvalRate: r.value } : {}),
        ...(r.numerator !== undefined ? { approvedCount: r.numerator } : {}),
        ...(r.denominator !== undefined ? { attemptCount: r.denominator } : {}),
        ...(slowest !== undefined ? { p99Ms: slowest } : {}),
      };
    });
}

function botReviewOf(counts: ReadonlyMap<string, EventCount>, missed: MissedBots | undefined): BotReviewSection {
  const counted = (line: string): number | undefined => {
    const c = counts.get(line);
    return c?.isCounted ? c.count : undefined;
  };
  const section = {
    ...missed,
    postLabelBotSessions: counted('POST_LABEL_BOT'),
    postLabelHumanSessions: counted('POST_LABEL_HUMAN'),
    shadowComparedSessions: counted('SHADOW_COMPARED'),
    shadowDisagreedSessions: counted('SHADOW_DISAGREED'),
    unlinkedSessions: counted('SESSION_UNLINKED'),
    totalSessions: counted('SESSION'),
  };
  return Object.fromEntries(Object.entries(section).filter(([, v]) => v !== undefined));
}

/** 지표 뷰의 값과 ops-svc의 기록을 리포트의 절로 옮긴다 */
export function sectionsOf(s: SectionSource, extras: ReportExtras = {}): ReportSections {
  const counts = new Map(s.counts.map((c) => [c.line, c]));
  const countOf = (line: string): number => counts.get(line)?.count ?? 0;
  const isAppealCounted = counts.get('APPEAL_OPENED')?.isCounted === true;
  return {
    stageFlow: [...s.stageFlow],
    minuteFlow: [...s.minuteFlow],
    salesCurve: [...s.salesCurve],
    seatContention: [...s.seatContention],
    autoAssignments: sharesOf(s.breakdowns, 'auto_assignment_share'),
    paymentFailures: sharesOf(s.breakdowns, 'payment_failure_share'),
    paymentProviders: providersOf(s.breakdowns),
    refunds: s.breakdowns.filter((r) => r.metric === 'refunds').map((r) => ({ route: r.name, count: r.sampleSize ?? 0, amount: r.value ?? 0 })),
    botReview: botReviewOf(counts, extras.missedBots),
    // 운영 기록이 실리지 않은 회차는 0건인지 모른다(ADR-0703 결정 2)
    ...(isAppealCounted ? { appeals: { openedCount: countOf('APPEAL_OPENED'), decidedCount: countOf('APPEAL_DECIDED'), upheldCount: countOf('APPEAL_UPHELD') } } : {}),
    ...(s.fraudActions ? { fraudActions: s.fraudActions } : {}),
    ...(extras.timeline ? { timeline: [...extras.timeline.lines], timelineTruncated: extras.timeline.isTruncated } : {}),
  };
}
