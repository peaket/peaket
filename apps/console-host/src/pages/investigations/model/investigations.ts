// F-04-15 SCR-070 부정 거래 조사 사건 목록의 순수 모델(동결 로컬, LCH-310).
// 정본: docs/features/forensic-replay.md §6.7.3~§6.7.8, docs/design/d3-screens.md SCR-070.
// 서버 응답을 목록·요약 값으로 바꾸고(map*), 후보 다시 돌리기·사건 만들기·외부 게시물 등록의 화면 검사와 본문을 만든다.
// 서버가 같은 규칙을 다시 보고, 화면 검사는 왕복을 줄이는 편의다. 실행 때 가져오는 것이 없어 시험(investigations.test.mjs)이 그대로 읽는다.
import type { ExternalPostCreate } from '@peaket/api-client/model';

export type CaseStatus = 'INVESTIGATING' | 'APPEAL_PENDING' | 'DECISION_PENDING' | 'OBJECTED' | 'ACTIONED' | 'CLEARED' | 'REVERSED';
export type CaseFilter = 'ALL' | CaseStatus;
/** 후보 묶음의 정렬(openapi listOpsFraudClusters의 sort) */
export type ClusterSort = 'SCORE_DESC' | 'PURCHASE_RATIO_DESC' | 'LATEST';

export interface InvestigationsOverview {
  eventId: string;
  snapshot: { version: number; frozenAt: string; invHash: string; late: boolean } | null;
  latestRun: { generation: number; status: 'RUNNING' | 'DONE' | 'FAILED'; startedAt: string | null; finishedAt: string | null; clusterCount: number | null; autoRetriesLeft: number } | null;
  rerunAllowed: boolean;
  summary: { clusterCount: number; caseCount: number; byStatus: Record<string, number>; actionedTicketCount: number; restrictedAccountCount: number; appealAcceptedRatio: number | null };
  cancelDeadlineAt: string | null;
  sourceExpiresAt: string | null;
  /** 원래 IP와 행동 요약을 지우는 때. 나눠 두지 않는 환경이면 null */
  ipExpiresAt: string | null;
  ipRemovedAt: string | null;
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
  status: CaseStatus;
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
const STATUSES: readonly CaseStatus[] = ['INVESTIGATING', 'APPEAL_PENDING', 'DECISION_PENDING', 'OBJECTED', 'ACTIONED', 'CLEARED', 'REVERSED'];
const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null;

/** 요약 응답을 화면 값으로. 스냅숏·마지막 실행·집계가 없거나 모양이 다르면 null·0으로 두고 화면이 빈 자리를 밝힌다 */
export function mapOverview(raw: Record<string, unknown>, eventId: string): InvestigationsOverview {
  const s = isObj(raw.snapshot) ? raw.snapshot : null;
  const r = isObj(raw.latestRun) ? raw.latestRun : null;
  const sum = isObj(raw.summary) ? raw.summary : {};
  return {
    eventId: str(raw.eventId, eventId),
    snapshot: s ? { version: num(s.version), frozenAt: str(s.frozenAt), invHash: str(s.invHash), late: s.late === true } : null,
    latestRun: r ? { generation: num(r.generation, 1), status: r.status === 'DONE' || r.status === 'FAILED' ? r.status : 'RUNNING', startedAt: typeof r.startedAt === 'string' ? r.startedAt : null, finishedAt: typeof r.finishedAt === 'string' ? r.finishedAt : null, clusterCount: typeof r.clusterCount === 'number' ? r.clusterCount : null, autoRetriesLeft: num(r.autoRetriesLeft) } : null,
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
    ipExpiresAt: typeof raw.ipExpiresAt === 'string' ? raw.ipExpiresAt : null,
    ipRemovedAt: typeof raw.ipRemovedAt === 'string' ? raw.ipRemovedAt : null,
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
    status: STATUSES.find((x) => x === raw.status) ?? 'INVESTIGATING',
    reasonCategory: str(raw.reasonCategory),
    accountCount: num(raw.accountCount),
    ticketCount: num(raw.ticketCount),
    assigneeId: str(raw.assigneeId),
    appealDueAt: typeof raw.appealDueAt === 'string' ? raw.appealDueAt : null,
    cancelDeadlineAt: str(raw.cancelDeadlineAt),
    transferLocked: raw.transferLocked === true,
  };
}

/** 다음 쪽을 이어 붙인다. 이미 있는 행은 겹쳐 넣지 않는다 */
export function appendRows<T>(rows: readonly T[], more: readonly T[], idOf: (row: T) => string): T[] {
  const seen = new Set(rows.map(idOf));
  return [...rows, ...more.filter((r) => !seen.has(idOf(r)))];
}

/** 조사용 기록의 보존 기간이 지났는가. 지나면 후보를 다시 셀 수 없고 증거 묶음만 남는다(ADR-0173 결정 7) */
export const isSourceExpired = (o: InvestigationsOverview, now: string): boolean => o.sourceExpiresAt !== null && Date.parse(o.sourceExpiresAt) <= Date.parse(now);

const DAY_MS = 86_400_000;
const NOTICE_DAYS = 7;

export interface RemovalNotice {
  what: string;
  at: string;
  /** 7일 안에 지운다 */
  isSoon: boolean;
}
/** 다음에 지울 것과 그때. 다 지웠으면 null이다(ADR-0700) */
export function nextRemoval(o: InvestigationsOverview, now: string): RemovalNotice | null {
  const [next] = [
    ...(o.ipExpiresAt && !o.ipRemovedAt ? [{ what: '원래 IP와 행동 요약', at: o.ipExpiresAt }] : []),
    ...(o.sourceExpiresAt ? [{ what: '조사 기록 전부', at: o.sourceExpiresAt }] : []),
  ].filter((x) => Date.parse(x.at) > Date.parse(now));
  return next ? { ...next, isSoon: Date.parse(next.at) - Date.parse(now) <= NOTICE_DAYS * DAY_MS } : null;
}

const UUID_IN_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** 적은 글(건 번호만이거나 CS 처리함 건의 주소)에서 건 번호를 찾는다. 없으면 undefined */
export const reportCaseIdIn = (text: string): string | undefined => UUID_IN_TEXT.exec(text)?.[0].toLowerCase();

/** 사람이 다시 돌릴 수 있는 때: 서버가 허용하고, 마지막 실행이 실패했고, 자동 다시 시도가 남지 않았을 때 */
export function canRerun(o: InvestigationsOverview): boolean {
  return o.rerunAllowed && o.latestRun?.status === 'FAILED' && o.latestRun.autoRetriesLeft === 0;
}

/** 사건을 만들 묶음: 후보 묶음이나 규칙 돌려 보기에서 새로 걸린 줄 */
export type CaseSource = { clusterId: string } | { ruleTrialClusterId: string };
export function createCaseBody(source: CaseSource, reasonCategory: string): CaseSource & { reasonCategory: string } {
  return { ...source, reasonCategory };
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
  if (size > 10 * 1024 * 1024) return '10MB 이하 파일만 올릴 수 있습니다';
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
  if (input.source === 'REPORT' && !input.reportCaseId) issues.push('신고가 접수된 CS 처리함 건 번호를 적어 주세요');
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
    scanLabel: status === 'CLEAN' ? (view ? '위협 없음' : '위협 없음 · 보기용 사본 없음(PDF)') : status === 'THREAT' ? '위협 발견' : '검사 중',
    viewAvailable: view,
    matchedTicketCount: num(p.matchedTicketCount),
    capturedAt: str(p.capturedAt),
    claimedSeats: str(p.claimedSeats),
  };
}

const PROBLEM_TEXTS: Readonly<Record<string, string>> = {
  'fraud-case-exists': '이 묶음으로 만든 사건이 이미 있습니다',
  'fraud-run-in-progress': '이미 후보를 다시 계산하고 있습니다',
  'fraud-run-retrying': '자동으로 다시 하고 있습니다. 끝난 뒤에 다시 돌릴 수 있습니다',
  'fraud-run-not-failed': '마지막 계산이 실패하지 않아 다시 돌리지 않습니다. 화면을 새로 고쳐 확인해 주세요',
  'fraud-run-not-done': '이 회차의 후보 묶음이 나온 뒤에 돌릴 수 있습니다',
  'fraud-rule-trial-in-progress': '이 회차에서 다른 시험을 계산하고 있습니다. 끝난 뒤 다시 돌려 주세요',
  'fraud-rule-trial-rate-limited': '오늘 돌릴 수 있는 횟수를 다 썼습니다. 내일 다시 돌릴 수 있습니다',
  'fraud-rule-trial-invalid': '바꿀 값이 범위를 벗어났거나 지금 값과 같습니다',
  'fraud-rule-trial-list-expired': '걸린 목록은 보존 기간이 지나 지웠습니다. 결과 수만 남아 있습니다',
  'investigation-source-expired': '이 회차의 조사용 기록은 보존 기간이 지났습니다. 증거 묶음만 볼 수 있습니다',
  'external-post-source-invalid': "신고 출처에는 문의 유형이 '외부 되팔이 게시물 신고'인 건 번호만 넣을 수 있습니다",
  'external-post-capture-type-invalid': 'PNG·JPEG·PDF 파일만 올릴 수 있습니다',
  'external-post-capture-too-large': '10MB 이하 파일만 올릴 수 있습니다',
  'external-post-capture-pixel-too-large': '캡처를 읽을 수 없거나 화소가 너무 많습니다. 더 작은 그림으로 다시 캡처해 주세요',
  'external-post-scan-pending': '악성 코드 검사가 아직 끝나지 않았습니다. 잠시 뒤 다시 열어 주세요',
  'external-post-view-unavailable': '이 게시물에는 볼 수 있는 사본이 없습니다',
};

/** 조사 화면의 문제 응답을 우리 글로. 서버가 준 까닭(type)을 먼저 보고, 모르면 상태 코드로 적는다 */
export function investigationsProblem(e: unknown): string {
  const { status, type } = (isObj(e) ? e : {}) as { status?: unknown; type?: unknown };
  const known = typeof type === 'string' ? PROBLEM_TEXTS[type.split('/').pop() ?? ''] : undefined;
  if (known) return known;
  switch (status) {
    case 403:
      return '조사 화면을 볼 권한이 없습니다(부정 거래 조사관 지정 필요)';
    case 404:
      return '찾을 수 없습니다. 회차를 다시 골라 주세요';
    case 409:
      return '그사이 상태가 바뀌었습니다. 화면을 새로 고쳐 확인해 주세요';
    case 413:
      return PROBLEM_TEXTS['external-post-capture-too-large']!;
    case 415:
      return PROBLEM_TEXTS['external-post-capture-type-invalid']!;
    case 400:
    case 422:
      return '입력한 값을 다시 확인해 주세요';
    case 503:
      return '지금은 처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
    default:
      return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요';
  }
}
