// F-04-15 SCR-070 부정 거래 조사 사건 목록의 순수 모델(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.3~§6.7.8, docs/design/d3-screens.md SCR-070.
// 서버 응답을 목록·요약 값으로 바꾸고(map*), 후보 다시 돌리기·사건 만들기·외부 게시물 등록의 화면 검사와 본문을 만든다.
// 서버가 같은 규칙을 다시 보고, 화면 검사는 왕복을 줄이는 편의다. 실행 때 가져오는 것이 없어 시험(investigations.test.mjs)이 그대로 읽는다.
import type { ExternalPostCreate } from '@peaket/api-client/model';
import type { ConsoleRole } from '@peaket/ds/ConsoleShell';

export type CaseFilter = 'ALL' | 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'OBJECTED' | 'ACTIONED' | 'CLEARED';

export interface InvestigationsOverview {
  eventId: string;
  snapshot: { version: number; frozenAt: string; invHash: string; late: boolean } | null;
  latestRun: { status: 'RUNNING' | 'DONE' | 'FAILED'; startedAt: string | null; finishedAt: string | null; clusterCount: number | null; autoRetriesLeft: number } | null;
  rerunAllowed: boolean;
  summary: { clusterCount: number; caseCount: number; byStatus: Record<string, number>; actionedTicketCount: number; restrictedAccountCount: number; appealAcceptedRatio: number | null };
  cancelDeadlineAt: string | null;
  sourceExpiresAt: string | null;
}

export interface ClusterRow {
  clusterId: string;
  generation: number;
  scoreBand: 'HIGH' | 'MEDIUM' | 'LOW';
  accountCount: number;
  purchaseCount: number;
  limitPerPerson: number;
  sharedAttributes: readonly string[];
  signals: readonly string[];
  caseId: string | null;
}

export interface CaseRow {
  caseId: string;
  status: string;
  reasonCategory: string;
  accountCount: number;
  ticketCount: number;
  assigneeId: string;
  appealDueAt: string | null;
  cancelDeadlineAt: string;
  transferLocked: boolean;
}

export interface MaskRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ExternalPostFormInput {
  eventId: string;
  url: string;
  capturedAt: string;
  postedAt?: string;
  source: 'REPORT' | 'MANUAL';
  reportCaseId?: string;
  claimedSeats?: string;
  capture: { name: string; type: string; sizeBytes: number; bytes?: Uint8Array };
  maskRegions?: readonly MaskRegion[];
  checks: readonly boolean[];
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null;

/** 요약 응답을 화면 값으로. 스냅숏·마지막 실행·집계가 없거나 모양이 다르면 null·0으로 두고 화면이 빈 자리를 밝힌다 */
export function mapOverview(raw: Record<string, unknown>, eventId: string): InvestigationsOverview {
  const s = isObj(raw.snapshot) ? raw.snapshot : null;
  const r = isObj(raw.latestRun) ? raw.latestRun : null;
  const sum = isObj(raw.summary) ? raw.summary : {};
  return {
    eventId: str(raw.eventId, eventId),
    snapshot: s ? { version: num(s.version), frozenAt: str(s.frozenAt), invHash: str(s.invHash), late: s.late === true } : null,
    latestRun: r ? { status: r.status === 'DONE' || r.status === 'FAILED' ? r.status : 'RUNNING', startedAt: typeof r.startedAt === 'string' ? r.startedAt : null, finishedAt: typeof r.finishedAt === 'string' ? r.finishedAt : null, clusterCount: typeof r.clusterCount === 'number' ? r.clusterCount : null, autoRetriesLeft: num(r.autoRetriesLeft) } : null,
    rerunAllowed: raw.rerunAllowed === true,
    summary: {
      clusterCount: num(sum.clusterCount),
      caseCount: num(sum.caseCount),
      byStatus: isObj(sum.byStatus) ? Object.fromEntries(Object.entries(sum.byStatus).map(([k, v]) => [k, num(v)])) : {},
      actionedTicketCount: num(sum.actionedTicketCount),
      restrictedAccountCount: num(sum.restrictedAccountCount),
      appealAcceptedRatio: typeof sum.appealAcceptedRatio === 'number' ? sum.appealAcceptedRatio : null,
    },
    cancelDeadlineAt: typeof raw.cancelDeadlineAt === 'string' ? raw.cancelDeadlineAt : null,
    sourceExpiresAt: typeof raw.sourceExpiresAt === 'string' ? raw.sourceExpiresAt : null,
  };
}

export function mapCluster(raw: Record<string, unknown>): ClusterRow {
  return {
    clusterId: str(raw.clusterId),
    generation: num(raw.generation, 1),
    scoreBand: raw.scoreBand === 'MEDIUM' || raw.scoreBand === 'LOW' ? raw.scoreBand : 'HIGH',
    accountCount: num(raw.accountCount, 1),
    purchaseCount: num(raw.purchaseCount),
    limitPerPerson: num(raw.limitPerPerson, 1),
    sharedAttributes: arr(raw.sharedAttributes),
    signals: arr(raw.signals),
    caseId: typeof raw.caseId === 'string' ? raw.caseId : null,
  };
}

export function mapCase(raw: Record<string, unknown>): CaseRow {
  return {
    caseId: str(raw.caseId),
    status: str(raw.status, 'INVESTIGATING'),
    reasonCategory: str(raw.reasonCategory),
    accountCount: num(raw.accountCount),
    ticketCount: num(raw.ticketCount),
    assigneeId: str(raw.assigneeId),
    appealDueAt: typeof raw.appealDueAt === 'string' ? raw.appealDueAt : null,
    cancelDeadlineAt: str(raw.cancelDeadlineAt),
    transferLocked: raw.transferLocked === true,
  };
}

/** 목록의 커서: 다음 쪽이 없으면 null */
export function nextCursorOf(data: unknown): string | null {
  return isObj(data) && typeof data.nextCursor === 'string' && data.nextCursor !== '' ? data.nextCursor : null;
}

/** 다음 쪽을 이어 붙인다. 이미 있는 행은 겹쳐 넣지 않는다 */
export function appendRows<T>(rows: readonly T[], more: readonly T[], idOf: (row: T) => string): T[] {
  const seen = new Set(rows.map(idOf));
  return [...rows, ...more.filter((r) => !seen.has(idOf(r)))];
}

export function filterCases(rows: readonly CaseRow[], filter: CaseFilter): CaseRow[] {
  return filter === 'ALL' ? [...rows] : rows.filter((r) => r.status === filter);
}

export function caseFilterLabel(filter: CaseFilter): string {
  return { ALL: '전체', INVESTIGATING: '조사 중', APPEAL_PENDING: '소명 대기', DECISION_PENDING: '결정 대기', OBJECTED: '이의 접수', ACTIONED: '조치됨', CLEARED: '정상 종료' }[filter];
}

/** 사유 범주 다섯(POL-046 ①). 글은 entities/fraud-case REASON_LABEL과 같다(시험이 맞춘다) */
export const REASON_OPTIONS: readonly { value: string; label: string }[] = [
  { value: 'MACRO_BOT', label: '자동화 프로그램(매크로·봇)' },
  { value: 'QUEUE_BYPASS', label: '대기열 우회 링크' },
  { value: 'CAPTCHA_BYPASS', label: '보안문자 우회' },
  { value: 'ACCOUNT_LENDING', label: '명의 대여·사들인 계정' },
  { value: 'LIMIT_EVASION', label: '1인 매수 제한 회피' },
];

/** 외부 게시물 등록 전 확인 셋(ADR-0173 결정 9). 글은 entities/fraud-case POST_CHECKS와 같다(시험이 맞춘다) */
export const POST_CHECK_LABELS: readonly string[] = [
  '로그인 없이 누구나 볼 수 있는 공개 게시물입니다(비공개 모임·받은 메시지가 아닙니다)',
  '게시물 한 건의 화면만 캡처했습니다',
  '작성자 프로필·다른 글을 찾거나 닉네임·연락처를 검색하지 않았습니다',
];

export const scoreBandText = (band: ClusterRow['scoreBand']): string => ({ HIGH: '높음', MEDIUM: '중간', LOW: '낮음' })[band];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 주소의 회차. 다른 관제 화면과 같은 ?event=를 먼저 읽고, 옛 링크의 ?eventId=도 받는다. 꼴이 틀리면 빈 글 */
export function eventIdOf(sp: { get(name: string): string | null }): string {
  const raw = (sp.get('event') ?? sp.get('eventId') ?? '').trim();
  return UUID.test(raw) ? raw.toLowerCase() : '';
}

/** 이 기기 시각(datetime-local)을 서버가 받는 UTC 시각으로. 비었거나 읽지 못하면 지금 */
export function capturedAtIso(local: string, nowMs: number): string {
  const t = Date.parse(local);
  return new Date(local !== '' && Number.isFinite(t) ? t : nowMs).toISOString();
}

/** 사람이 다시 돌릴 수 있는 때: 서버가 허용하고, 마지막 실행이 실패했고, 자동 다시 시도가 남지 않았을 때 */
export function canRerun(o: InvestigationsOverview): boolean {
  return o.rerunAllowed && o.latestRun?.status === 'FAILED' && o.latestRun.autoRetriesLeft === 0;
}

/** 자동 다시 시도가 남은 동안의 안내. 끝나면 [다시 돌리기]가 보인다는 것을 미리 알린다 */
export function candidateRetryText(left: number): string {
  return `자동으로 ${left}번 더 다시 시도합니다. 끝나면 [다시 돌리기]가 보입니다`;
}

export function createCaseBody(clusterId: string, reasonCategory: string): { clusterId: string; reasonCategory: string } {
  return { clusterId: clusterId.trim(), reasonCategory: reasonCategory.trim() };
}

/**
 * 주소에서 호스트·경로·쿼리만 보인다. 사용자 정보(아이디·비밀번호)는 숨기고 주소 조각은 뺀다.
 * http·https가 아니거나 읽지 못하면 형식이 아니라고 적는다(링크로 만들지 않는다).
 */
export function postUrlDisplay(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '주소 형식이 아닙니다';
    return `${u.host}${u.pathname}${u.search}`;
  } catch {
    return '주소 형식이 아닙니다';
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 캡처 위에서 끈 사각형을 가릴 자리로 바꾼다. 값은 그림 크기에 대한 0~1 비율이고, 끈 방향과 상관없이 왼쪽 위부터 센다.
 * 그림 밖으로 끈 부분은 0~1로 자르고, 폭이나 높이가 0인 사각형은 null이다. 값은 소수 여섯 자리로 줄여 보낸다.
 */
export function maskRegionOfDrag(start: { x: number; y: number }, end: { x: number; y: number }, size: { width: number; height: number }): MaskRegion | null {
  if (size.width <= 0 || size.height <= 0) return null;
  const x1 = clamp(Math.min(start.x, end.x) / size.width, 0, 1);
  const x2 = clamp(Math.max(start.x, end.x) / size.width, 0, 1);
  const y1 = clamp(Math.min(start.y, end.y) / size.height, 0, 1);
  const y2 = clamp(Math.max(start.y, end.y) / size.height, 0, 1);
  if (x2 - x1 === 0 || y2 - y1 === 0) return null;
  const round = (n: number) => Math.round(n * 1_000_000) / 1_000_000;
  return { x: round(x1), y: round(y1), w: round(x2 - x1), h: round(y2 - y1) };
}

/** 가릴 자리 검사: 20개까지, 모두 0~1 비율 안에서 그림을 벗어나지 않아야 한다 */
export function maskRegionsValid(regions: readonly MaskRegion[]): boolean {
  if (regions.length > 20) return false;
  return regions.every((r) => Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h) && r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0 && r.x + r.w <= 1 && r.y + r.h <= 1);
}

const PNG = [0x89, 0x50, 0x4e, 0x47];
const JPEG = [0xff, 0xd8, 0xff];
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d];
const starts = (b: Uint8Array | undefined, sig: readonly number[]) => b !== undefined && b.length >= sig.length && sig.every((v, i) => b[i] === v);

/**
 * 캡처 파일 검사. 확장자나 내용 종류가 PNG·JPEG·PDF 가운데 하나여야 하고,
 * 첫 바이트(파일 고유 서명)도 그 종류와 같아야 한다(확장자만 바꾼 파일을 막는다). 크기는 10MB까지다.
 */
function captureIssue(c: ExternalPostFormInput['capture']): string | undefined {
  const lower = c.name.toLowerCase();
  const png = lower.endsWith('.png') || c.type === 'image/png';
  const jpg = lower.endsWith('.jpg') || lower.endsWith('.jpeg') || c.type === 'image/jpeg';
  const pdf = lower.endsWith('.pdf') || c.type === 'application/pdf';
  if (!png && !jpg && !pdf) return 'PNG·JPEG·PDF 파일만 올릴 수 있습니다';
  if (png && !starts(c.bytes, PNG)) return 'PNG·JPEG·PDF 파일만 올릴 수 있습니다';
  if (jpg && !starts(c.bytes, JPEG)) return 'PNG·JPEG·PDF 파일만 올릴 수 있습니다';
  if (pdf && !starts(c.bytes, PDF)) return 'PNG·JPEG·PDF 파일만 올릴 수 있습니다';
  const size = typeof c.sizeBytes === 'number' ? c.sizeBytes : c.bytes?.length ?? 0;
  if (size > 10 * 1024 * 1024) return '캡처는 10MB까지 올릴 수 있습니다';
  return undefined;
}

/**
 * 외부 게시물 등록 전 화면 검사. 확인 칸 셋, 주소(http·https·2,048자·사용자 정보 없음), 수집 시각,
 * 신고 출처의 건 번호, 캡처 파일, 가릴 자리 차례로 모은다. 서버가 같은 규칙을 다시 본다.
 */
export function externalPostIssues(input: ExternalPostFormInput): string[] {
  const issues: string[] = [];
  if (!input.checks.every(Boolean)) issues.push('등록 전 확인 칸 셋을 모두 체크해 주세요');
  let url: URL | undefined;
  try {
    url = new URL(input.url);
  } catch {
    issues.push('http·https 주소만 받습니다');
  }
  if (url) {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') issues.push('http·https 주소만 받습니다');
    if (input.url.length > 2048) issues.push('주소는 2,048자까지 쓸 수 있습니다');
    if (url.username || url.password) issues.push('사용자 정보가 든 주소는 받지 않습니다');
  }
  if (!input.capturedAt) issues.push('수집 시각을 적어 주세요');
  if (input.source === 'REPORT' && !input.reportCaseId) issues.push('신고 출처는 CS 처리함 건 번호가 필요합니다');
  const cap = captureIssue(input.capture);
  if (cap) issues.push(cap);
  if (input.maskRegions && !maskRegionsValid(input.maskRegions)) issues.push('가릴 자리는 20개까지, 캡처 안의 0~1 비율이어야 합니다');
  return issues;
}

/** 등록 본문. multipart로 바꾸는 일은 생성 호출(createOpsExternalPost)이 한다. 캡처는 이름이 있는 File이어야 원래 파일 이름이 함께 나간다 */
export function externalPostBody(input: ExternalPostFormInput): ExternalPostCreate {
  const { eventId, url, capturedAt, postedAt, source, reportCaseId, claimedSeats, maskRegions, capture } = input;
  return {
    eventId,
    url,
    capturedAt,
    source,
    ...(postedAt ? { postedAt } : {}),
    ...(reportCaseId ? { reportCaseId } : {}),
    ...(claimedSeats ? { claimedSeats } : {}),
    ...(maskRegions ? { maskRegions: [...maskRegions] } : {}),
    capture: new File([(capture.bytes ?? new Uint8Array()) as unknown as BlobPart], capture.name, { type: capture.type }),
  };
}

/** 등록한 외부 게시물의 한 줄 요약. 검사 결과가 CLEAN이어도 보기용 사본이 없으면(PDF) 그렇게 적는다 */
export function externalPostSummary(p: Record<string, unknown>): { urlText: string; sourceLabel: string; scanLabel: string; viewAvailable: boolean; matchedTicketCount: number; capturedAt: string; claimedSeats: string } {
  const status = str(p.scanStatus, 'PENDING');
  const view = p.viewAvailable === true;
  return {
    urlText: postUrlDisplay(str(p.url)),
    sourceLabel: p.source === 'REPORT' ? '신고' : '직접 찾음',
    scanLabel: status === 'CLEAN' ? (view ? '검사 · 위협 없음' : '보기용 사본 없음(PDF)') : status === 'THREAT' ? '검사 · 위협' : '검사 중',
    viewAvailable: view,
    matchedTicketCount: num(p.matchedTicketCount),
    capturedAt: str(p.capturedAt),
    claimedSeats: str(p.claimedSeats),
  };
}

/** 조사 목록의 문제 응답을 우리 글로. 권한 없음·원천 만료·다른 사람이 먼저 고침·이미 사건이 있음을 나눈다 */
export function investigationsProblem(e: unknown): { kind: 'forbidden' | 'config' | 'expired' | 'conflict' | 'error'; message: string; reload: boolean; code?: string } {
  const o = isObj(e) ? e : {};
  const status = typeof o.status === 'number' ? o.status : 0;
  const code = typeof o.code === 'string' ? o.code : typeof o.type === 'string' ? o.type : undefined;
  if (status === 403) return { kind: 'forbidden', message: '조사 화면을 볼 권한이 없습니다(부정 거래 조사관 지정 필요)', reload: false, ...(code ? { code } : {}) };
  if (status === 410) return { kind: 'expired', message: '이 회차의 조사 원천이 만료되었습니다', reload: false, ...(code ? { code } : {}) };
  if (status === 409) return { kind: 'conflict', message: code === 'fraud-case-exists' ? '이 묶음에는 이미 사건이 있습니다' : '다른 조사관이 먼저 고쳤습니다', reload: true, ...(code ? { code } : {}) };
  if (status === 503) return { kind: 'error', message: '잠시 뒤 다시 시도해 주세요', reload: true, ...(code ? { code } : {}) };
  return { kind: 'error', message: '조사 정보를 불러오지 못했습니다', reload: true, ...(code ? { code } : {}) };
}

/** 부정 거래 조사관인가: commander·cs_lead이면서 조사관 지정(FRAUD_INVESTIGATOR)을 받아야 한다 */
export function isInvestigator(role: string, designations: readonly string[]): boolean {
  return (role === 'commander' || role === 'cs_lead') && designations.includes('FRAUD_INVESTIGATOR');
}

/** 서버가 준 역할 글자를 셸이 쓰는 역할 타입으로 맞춘다(서버가 이미 허용한 값이라 다시 검사하지 않는다) */
export const CONSOLE_ROLE = (r: string): ConsoleRole => r as ConsoleRole;
