// 공연 리포트의 절을 Markdown으로 쓴다(docs/features/analytics.md §8.2, ADR-0703). 화면과 같은 값만 쓰고 사람이 읽는 말로 적는다.
import { cell, countText, kstText, percentText, table, wonText } from './markdown.js';
import type { ReportSections, Share, StageLine, TimelineLine } from './report-sections.js';

const LINE_LABEL: Readonly<Record<string, string>> = {
  ENTERED: '대기열에 들어온 사람',
  ADMITTED: '입장',
  FIRST_HOLD: '첫 좌석 잡기',
  PAYMENT_ACCEPTED: '결제 접수',
  APPROVED: '결제 승인',
  ISSUED: '발권',
  CHALLENGE_FAILED: '추가 검증을 통과하지 못함',
  TURN_MISSED: '차례가 왔는데 들어오지 않음',
  SEAT_CONFLICT: '다른 사람이 먼저 잡은 좌석',
  LIMIT_REJECTED: '1인 한도를 넘음',
  PAYMENT_FAILED: '결제 실패',
  BOT_ORDER: '봇으로 판정된 주문',
};
const ASSIGNMENT_LABEL: Readonly<Record<string, string>> = { FIRST: '원한 등급, 붙은 자리', FIRST_SPLIT: '원한 등급, 떨어진 자리', SECOND: '다음 등급, 붙은 자리', SECOND_SPLIT: '다음 등급, 떨어진 자리', MANUAL_REQUIRED: '직접 고르기로 넘어감' };
const FAILURE_LABEL: Readonly<Record<string, string>> = { CARD_DECLINED: '카드사 거절', USER_ABORTED: '결제창을 닫음', VALIDATION: '금액 확인 실패', EXPIRED: '승인 시간 지남', PG_ERROR: '결제사 오류', THROTTLED: '결제사 한도 초과', DEPOSIT_CANCELED: '입금 취소' };
const REFUND_LABEL: Readonly<Record<string, string>> = { SELF: '본인 취소', EVENT_CANCELLATION: '회차 취소', EXCEPTION: '예외 환불', COMPENSATED: '발권하지 못해 돌려줌', BOX_OFFICE: '매표소 취소' };
const PG_LABEL: Readonly<Record<string, string>> = { TOSS: '토스페이먼츠', PORTONE: '포트원' };
/** 관제 콘솔의 이름표(apps/console-host/src/entities/command/model/labels.ts)와 같은 말이다. test/report-sections.test.ts가 지킨다 */
const COMMAND_LABEL: Readonly<Record<string, string>> = {
  ADMISSION_TARGET: '동시 예매 인원',
  ADMISSION_PAUSE: '대기열 들여보내기 멈춤',
  KILL_SWITCH: '판매 일시정지',
  BLOCK_ASN_IP: '대역 차단',
  BOT_LEVEL: '봇 판정 강도',
  DEGRADED_MODE: '장애 대응 전환',
  LOBBY_BANNER: '대기실 공지',
  LOG_LEVEL: '로그 레벨',
  FEATURE_OFF: '비핵심 기능 끄기',
  TAKEDOWN: '게시물 노출 차단',
  AUTOMATION_STOP: '자동화 정지',
  PG_ASSIGN: '결제사 지정',
  EVENT_CANCEL: '회차 취소·일괄 환불',
  EVENT_REFUND_PAUSE: '일괄 환불 멈춤',
  EVENT_REFUND_RESUME: '일괄 환불 재개',
  SCALE_CHANGE: '회차 규모 올리기',
  SALE_STOP: '판매 중지',
  SALE_RESUME: '판매 재개',
};
const STAGE_LABEL: Readonly<Record<string, string>> = {
  CREATED: '요청', APPROVED: '승인', REJECTED: '반려', ACKED: '적용됨', SUCCEEDED: '적용됨', FAILED: '실패', EXTENDED: '연장', REVERT_REQUESTED: '되돌리기 요청', REVERTED: '되돌림', AUTO_EXPIRED: '시간이 다 되어 풀림', RELEASE_HELD: '정상이 아니라 멈춘 채 둠',
};
/** 관제 콘솔의 이름표(apps/console-host/src/entities/cs-case/kind-label.ts)와 같은 말이다. test/report-sections.test.ts가 지킨다 */
const CS_CASE_LABEL: Readonly<Record<string, string>> = {
  UNKNOWN_PAYMENT: '결제 상태 불명',
  TICKET_NOT_ISSUED: '결제 뒤 미발권',
  CHARGED_ON_CLOSED_ORDER: '닫힌 주문에 과금',
  REFUND_FAILED: '환급 실패',
  FLAGGED: '이상 표시',
  REFUND_ACCOUNT_PENDING: '환불 대기',
  COMPENSATION_PENDING: '배상 대기',
  ABUSE_FLAG: '남용 표시',
  APPEAL: '소명',
  DISPUTE: '분쟁 접수',
  INQUIRY: '문의',
  CONTENT_REPORT: '게시물 신고',
  RIGHTS_REQUEST: '권리 침해 삭제 요청',
  VERIFICATION_APPEAL: '추가 검증 이의',
  JUDGEMENT_PENDING: '판정 대기',
  NOTIFICATION_UNDELIVERED: '알림 미도달',
  SETTLEMENT_ADJUSTMENT_SUGGESTED: '정산 조정 제안',
  STATEMENT_DISPUTE: '정산 이의',
  MINOR_CONTRACT_CANCEL: '미성년자 계약 취소',
  SELLER_KYC_REQUIRED: 'KYC 필요',
  PAYOUT_ERROR: '지급 요청 오류',
  PAYOUT_FAILED: '지급 요청 실패',
  PAYOUT_DELAYED: '지급 요청 지연',
  PORTONE_PAYOUT_EXECUTION: '포트원 일괄 지급 실행',
  PORTONE_LEDGER_MISMATCH: '포트원 원장 불일치',
  PG_BALANCE_MISMATCH: '결제사 잔액 대사 차이',
  SCANNER_UNREPORTED: '미보고 스캐너',
  KOPIS_REPORT_FAILED: '전산망 전송 실패',
  APPROVAL_EXECUTION_FAILED: '승인 업무 실행 실패',
  RETURN_DELAYED: '반품 처리 지연',
  FRAUD_OBJECTION_COMPENSATION: '부정 예매 이의 보상',
};
export const csCaseLabel = (kind: string): string => CS_CASE_LABEL[kind] ?? '기타 건';
/** 관제 콘솔 shared/config/journeys.ts와 같은 말이다 */
const JOURNEY_LABEL: Readonly<Record<string, string>> = { detail: '공연 상세', queue_entry: '대기열 진입', queue_state: '대기 상태 전파', hold: '좌석 홀드', seat_status: '좌석 상태 전파', payment_accept: '결제 접수', payment_confirm: '결제 확정' };
export const journeyLabel = (journey: string): string => JOURNEY_LABEL[journey] ?? '기타 여정';
const label = (words: Readonly<Record<string, string>>, name: string): string => words[name] ?? '그 밖';

/** 시간순 기록 한 줄의 글. 모르는 사건 이름은 '상태 바뀜'으로 적는다 */
export function timelineText(line: TimelineLine): string {
  if (line.kind === 'ALERT') return `경보 ${line.severity ?? ''} · ${line.title ?? ''}${line.endedAt ? ` (${kstText(line.endedAt)}에 풀림)` : ''}`;
  return `명령 · ${commandLabel(line.commandType)} · ${STAGE_LABEL[line.stage ?? ''] ?? '상태 바뀜'}`;
}
export const commandLabel = (type: string | undefined): string => COMMAND_LABEL[type ?? ''] ?? '기타 명령';

const timelineTable = (lines: readonly TimelineLine[]): string[] => table(['시각(KST)', '무슨 일'], lines.map((l) => [kstText(l.at), timelineText(l)]));
export { timelineTable };

function stageSection(flow: readonly StageLine[]): string[] {
  const stages = flow.filter((l) => l.kind === 'STAGE');
  const rows = stages.map((l, i) => {
    const before = i === 0 ? undefined : stages[i - 1]?.count;
    const hasBoth = before !== undefined && l.count !== undefined;
    return [
      LINE_LABEL[l.line] ?? '그 밖',
      countText(l.count),
      hasBoth && before > 0 ? percentText(l.count! / before) : '—',
      hasBoth ? countText(Math.max(before - l.count!, 0)) : '—',
      l.averageSeconds === undefined ? '—' : `${l.averageSeconds.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}초`,
    ];
  });
  return [
    '## 어디서 얼마나 걸렀나', '',
    ...table(['단계', '남은 수', '앞 단계에 대한 비율', '떠난 수', '걸린 평균 시간'], rows),
    ...table(['걸러낸 까닭', '수'], flow.filter((l) => l.kind === 'FILTERED').map((l) => [LINE_LABEL[l.line] ?? '그 밖', countText(l.count)])),
  ];
}

const minuteName = (minute: number): string => (minute < -60 ? '60분보다 앞' : minute > 60 ? '60분 뒤 전부' : `${minute}분`);

function saleSections(r: ReportSections): string[] {
  const out: string[] = [];
  if (r.minuteFlow?.length) {
    out.push('## 분 단위 흐름', '', ...table(['판매 시작 기준', '진입', '입장', '결제 승인', '추가 검증'], r.minuteFlow.map((m) => [minuteName(m.minute), countText(m.entries), countText(m.admissions), countText(m.approvals), m.isChallengeHidden ? '5 미만' : countText(m.challenges)])));
  }
  if (r.salesCurve?.length) {
    out.push('## 등급별 판매', '');
    const at = (points: { minute: number; soldSeats: number }[], minute: number): number => points.filter((p) => p.minute <= minute).at(-1)?.soldSeats ?? 0;
    out.push(...table(['등급', '판매 대상', '5분', '10분', '30분', '60분', '매진'], r.salesCurve.map((t) => [t.tierName ?? t.tier, countText(t.seats), ...[5, 10, 30, 60].map((m) => (t.seats > 0 ? percentText(at(t.points, m) / t.seats) : '—')), t.soldOutMinute !== undefined ? `${t.soldOutMinute}분` : t.isSoldOutUnknown === false ? '매진되지 않음' : countText(undefined)])));
  }
  if (r.seatContention?.length) {
    out.push('## 좌석 경합', '', ...table(['등급', '오픈 뒤', '시도', '먼저 잡힌 좌석', '비율'], r.seatContention.map((c) => [c.tierName ?? (c.tier || '정하지 못함'), c.minuteFrom >= 60 ? '60분 뒤' : `${c.minuteFrom}~${c.minuteFrom + 9}분`, countText(c.attempts), countText(c.conflicts), c.attempts > 0 ? percentText(c.conflicts / c.attempts) : '—'])));
  }
  if (r.autoAssignments?.length) out.push('자동 배정 결과', '', ...shareTable(r.autoAssignments, ASSIGNMENT_LABEL));
  return out;
}

const shareTable = (rows: readonly Share[], words: Readonly<Record<string, string>>): string[] => table(['결과', '수', '비율'], rows.map((r) => [label(words, r.name), countText(r.count), percentText(r.share)]));

function paymentSection(r: ReportSections): string[] {
  if (!r.paymentFailures?.length && !r.paymentProviders?.length) return [];
  return [
    '## 결제', '',
    ...(r.paymentProviders?.length ? table(['결제사', '승인율', '승인', '시도', '응답 시간(100건 중 99건)'], r.paymentProviders.map((p) => [PG_LABEL[p.pg] ?? '그 밖', percentText(p.approvalRate), countText(p.approvedCount), countText(p.attemptCount), p.p99Ms === undefined ? '5초 넘음' : `${p.p99Ms / 1_000}초 안`])) : []),
    ...(r.paymentFailures?.length ? table(['실패한 까닭', '수', '비율'], r.paymentFailures.map((f) => [label(FAILURE_LABEL, f.name), countText(f.count), percentText(f.share)])) : ['결제 실패가 없습니다.', '']),
  ];
}

function fairnessSection(r: ReportSections): string[] {
  const bot = r.botReview;
  const lines: string[] = ['## 공정', ''];
  if (bot?.missedBotRate !== undefined) {
    lines.push(`- 놓친 봇 비율(추정): ${percentText(bot.missedBotRate)}, 95% 구간 ${percentText(bot.ci95Low)}~${percentText(bot.ci95High)} (표본 ${countText(bot.reviewedCount)}/${countText(bot.targetCount)}건 확인)`);
  } else {
    lines.push(bot?.targetCount === undefined ? '- 놓친 봇 비율: 표본 검토가 아직 없습니다.' : `- 놓친 봇 비율: 표본 ${countText(bot.reviewedCount)}/${countText(bot.targetCount)}건을 확인했고 아직 추정할 수 없습니다.`);
  }
  if (bot?.postLabelBotSessions !== undefined) lines.push(`- 판매 뒤 봇으로 확인된 세션: ${countText(bot.postLabelBotSessions)}`);
  lines.push(bot?.shadowComparedSessions === undefined ? '- 새 판정 규칙 시험: 이 회차에는 돌리지 않았습니다.' : `- 새 판정 규칙이 지금 규칙과 다르게 본 세션: ${countText(bot.shadowDisagreedSessions)} / ${countText(bot.shadowComparedSessions)}`);
  lines.push(r.appeals ? `- 추가 검증 이의: 접수 ${countText(r.appeals.openedCount)}, 결론 ${countText(r.appeals.decidedCount)}, 인정 ${countText(r.appeals.upheldCount)}` : '- 추가 검증 이의: 아직 셀 수 없습니다.');
  lines.push(
    r.fraudActions
      ? `- 부정 예매 조치: 사건 ${countText(r.fraudActions.caseCount)}, 조치한 계정 ${countText(r.fraudActions.actionedAccounts)}, 조치한 표 ${countText(r.fraudActions.actionedTickets)}, 소명 인정 ${countText(r.fraudActions.appealAcceptedAccounts)}/${countText(r.fraudActions.appealRequestedAccounts)}`
      : '- 부정 예매 조치: 아직 집계가 없습니다.',
  );
  return [...lines, ''];
}

function trustSection(r: ReportSections): string[] {
  const lines = r.timeline ?? [];
  return [
    '## 신뢰', '',
    '### 단계별 목표', '',
    '판매 시작 10분 전부터 60분 뒤까지 서비스 전체의 요청입니다. 같은 때 열린 다른 회차의 요청도 들어 있습니다.', '',
    ...(r.stageTargets?.length
      ? table(['단계', '요청', '실패', '목표', '허용한 실패를 쓴 몫'], r.stageTargets.map((t) => [journeyLabel(t.journey), countText(t.requestCount), countText(t.failedCount), t.target === undefined ? '—' : `${Number((t.target * 100).toFixed(3))}%`, t.budgetUsed === undefined ? '—' : `${percentText(t.budgetUsed)}${t.budgetUsed > 1 ? ' (목표를 놓침)' : ''}`]))
      : ['이 회차의 기록이 없습니다.', '']),
    '### 고객센터에 열린 일', '',
    ...(r.csCases === undefined ? ['아직 셀 수 없습니다.', ''] : r.csCases.length === 0 ? ['이 회차로 열린 일이 없습니다.', ''] : table(['종류', '수'], r.csCases.map((c) => [csCaseLabel(c.kind), countText(c.count)]))),
    '예매를 고르지 않은 문의처럼 회차를 모르는 일은 세지 않았습니다.', '',
    '### 명령과 경보의 시간순 기록', '',
    ...(lines.length > 0 ? timelineTable(lines) : ['기록된 명령과 경보가 없습니다.', '']),
    ...(r.timelineTruncated ? ['줄이 많아 앞의 것만 실었습니다. 나머지는 감사 로그 화면에서 봅니다.', ''] : []),
  ];
}

function moneySection(r: ReportSections): string[] {
  return [
    '## 환불', '',
    ...(r.refunds?.length ? table(['경로', '건수', '금액'], r.refunds.map((x) => [label(REFUND_LABEL, x.route), countText(x.count), wonText(x.amount)])) : ['환불이 없습니다.', '']),
    '비용은 클라우드 청구 자료를 아직 받지 않아 싣지 않았습니다.', '',
  ];
}

/** 절을 만들기 전에 저장한 판(칸이 없음)은 빈 배열이다 */
export function sectionMarkdown(r: ReportSections): string[] {
  if (!r.stageFlow) return [];
  return [...stageSection(r.stageFlow), ...saleSections(r), ...paymentSection(r), ...fairnessSection(r), ...trustSection(r), ...moneySection(r)];
}

const signed = (n: number, unit: string): string => `${n > 0 ? '+' : ''}${n.toLocaleString('ko-KR')}${unit}`;
/** 데이터 품질 절에 더하는 줄: 실시간 숫자·정산서와의 차이와 경고 */
export function differenceLines(q: { realtimeDiffSeats?: number; realtimeDiffSalesWon?: number; realtimeDiffFunnelRatio?: number; settlementDiffWon?: number; notes?: string[] } | undefined): string[] {
  const NOT_COMPARED = '견주지 않음';
  return [
    `- 실시간 숫자와의 차이: 판매 좌석 ${q?.realtimeDiffSeats === undefined ? NOT_COMPARED : signed(q.realtimeDiffSeats, '석')}, 판매 금액 ${q?.realtimeDiffSalesWon === undefined ? NOT_COMPARED : signed(q.realtimeDiffSalesWon, '원')}, 구매 단계 ${q?.realtimeDiffFunnelRatio === undefined ? NOT_COMPARED : percentText(q.realtimeDiffFunnelRatio)}`,
    `- 정산서와의 차이: ${q?.settlementDiffWon === undefined ? NOT_COMPARED : wonText(q.settlementDiffWon)}`,
    ...(q?.notes ?? []).map((n) => `- 참고: ${cell(n)}`),
  ];
}
