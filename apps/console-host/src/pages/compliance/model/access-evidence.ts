// SCR-032 접속기록 점검 탭의 이상 건 근거(F-06-5 OPS-275 잔여 2026-12-03, C-T24, ADR-0405 결정 3).
// 정본: openapi AccessFindingEvidence(GET /v1/ops/compliance/access-findings/{findingId}/evidence, commander만, no-store),
// docs/data.md access_finding_evidence(접속지 원문·사유·대상 팬 계정은 넣지 않는다). 칸 이름·오류 글은 계획 F-06-5 '잔여 — 콘솔 이상 건 근거'의 [가정]이다.
// 화면은 계약 칸만 옮기고, 가린 대역 꼴(IPv4 /24, IPv6 /48, unknown)이 아닌 접속지 값은 버린다(원문 IP가 잘못 와도 그리지 않는다, ASVS 8.1.2).
import { complianceProblemMessage, FINDING_RULE_LABELS } from './compliance';

export interface FindingEvidenceView {
  readonly findingId: string;
  readonly rule: string;
  readonly accessCount: number;
  readonly targetCountTotal: number;
  readonly firstOccurredAt: string;
  readonly lastOccurredAt: string;
  readonly accessIds: readonly string[];
  readonly kstHours: readonly number[];
  readonly sourceNetworks: readonly string[];
  readonly updatedAt: string;
}

/** 이상 건 하나의 근거 읽기 상태(펼친 것만 둔다) */
export type EvidenceLoad = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly view: FindingEvidenceView } | { readonly kind: 'error'; readonly text: string };

const ACCESS_IDS_MAX = 100;
const NETWORKS_MAX = 20;
const HOUR = 60 * 60_000;

const isInt = (v: unknown, min: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min;
const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** 서버가 남기는 가린 대역 꼴(ops-svc maskedNetwork): a.b.c.0/24, x:y:z::/48, 그리고 IP가 아니었던 unknown */
export function isMaskedNetwork(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  if (v === 'unknown') return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0\/24$/.exec(v);
  if (v4) return v4.slice(1).every((o) => Number(o) <= 255);
  return /^[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,2}::\/48$/i.test(v);
}

/** 근거 응답 → 화면 모델. 계약 칸 열 개만 옮기고 모양이 틀리면 null */
export function findingEvidenceOf(raw: unknown): FindingEvidenceView | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.findingId !== 'string' || v.findingId === '') return null;
  if (!isInt(v.accessCount, 1) || !isInt(v.targetCountTotal, 0)) return null;
  if (!isTime(v.firstOccurredAt) || !isTime(v.lastOccurredAt) || !isTime(v.updatedAt)) return null;
  const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const hours = [...new Set(list(v.kstHours).filter((h): h is number => isInt(h, 0) && h <= 23))].sort((a, b) => a - b);
  return {
    findingId: v.findingId,
    rule: typeof v.rule === 'string' ? v.rule : '',
    accessCount: v.accessCount,
    targetCountTotal: v.targetCountTotal,
    firstOccurredAt: v.firstOccurredAt,
    lastOccurredAt: v.lastOccurredAt,
    accessIds: list(v.accessIds).filter((id): id is string => typeof id === 'string').slice(0, ACCESS_IDS_MAX),
    kstHours: hours,
    sourceNetworks: list(v.sourceNetworks).filter(isMaskedNetwork).slice(0, NETWORKS_MAX),
    updatedAt: v.updatedAt,
  };
}

/** 'YYYY-MM-DD HH:mm KST'(브라우저 지역과 상관없이 같은 글) */
export function kstStamp(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const s = new Date(t + 9 * HOUR).toISOString();
  return `${s.slice(0, 10)} ${s.slice(11, 16)} KST`;
}

/** 펼친 근거의 칸(이름·값). 시간대는 OFF_HOURS, 대역은 OUTSIDE_IP처럼 값이 있을 때만 싣는다 */
export function evidenceFieldsOf(view: FindingEvidenceView): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = [
    { label: '규칙', value: FINDING_RULE_LABELS[view.rule] ?? (view.rule || '이상 건') },
    { label: '걸린 접속기록', value: `${view.accessCount.toLocaleString('ko-KR')}건` },
    { label: '대상 건수 합', value: `${view.targetCountTotal.toLocaleString('ko-KR')}건` },
    { label: '처음 접근', value: kstStamp(view.firstOccurredAt) },
    { label: '마지막 접근', value: kstStamp(view.lastOccurredAt) },
  ];
  if (view.kstHours.length > 0) fields.push({ label: '근무 시간 밖 시각(KST)', value: view.kstHours.map((h) => `${String(h).padStart(2, '0')}시`).join(' · ') });
  if (view.sourceNetworks.length > 0) fields.push({ label: '허용 IP 밖 접속 대역', value: view.sourceNetworks.map((n) => (n === 'unknown' ? '알 수 없음' : n)).join(' · ') });
  fields.push({ label: '접속기록 ID', value: `${view.accessIds.length}개` });
  fields.push({ label: '근거 갱신', value: kstStamp(view.updatedAt) });
  return fields;
}

/** 근거 읽기 오류 → 화면 글. 403·404는 근거 전용 글, 그 밖은 법정 조치 공용 글(서버 title·detail은 쓰지 않는다) */
export function evidenceProblemMessage(e: { status?: number; type?: string }): string {
  if (e.status === 403) return '이상 건 근거는 commander만 봅니다';
  if (e.status === 404 && e.type === 'access-finding-evidence-not-recorded') return '이 이상 건에는 자동 탐지 근거가 없습니다(수동 검토 건 등)';
  if (e.status === 404) return '이상 건을 찾을 수 없습니다. 목록을 새로 고쳐 주세요';
  return complianceProblemMessage(e);
}
