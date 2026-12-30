// SCR-032 ⑥ 기관에 제공한 자료의 반기 현황(FR-034, ADR-0679): 고를 반기, 질의, 내려받을 표.
import { FRESHNESS } from '@peaket/api-client/query';
import { apiKey } from '@peaket/api-client/query/key';
import type { OpsProvisionStatistics } from '@peaket/api-client/model';
import { queryOptions } from '@tanstack/react-query';
import { readOps } from '@/shared/api/ops-read';

export const provisionStatisticsQuery = (halfYear: string) =>
  queryOptions({
    queryKey: apiKey('/v1/ops/compliance/provision-statistics/{halfYear}', { params: { halfYear } }),
    queryFn: ({ signal }) => readOps((ops) => ops.getOpsProvisionStatistics(halfYear, { signal })),
    ...FRESHNESS.decision,
  });

const KST_OFFSET_MS = 9 * 60 * 60_000;
export interface HalfYearChoice {
  value: string;
  label: string;
}

/** 지금 반기부터 거꾸로 네 반기. 보고는 끝난 반기로 하므로 처음에는 바로 앞 반기를 고른다 */
export function halfYearChoices(nowMs: number): HalfYearChoice[] {
  const now = new Date(nowMs + KST_OFFSET_MS);
  const index = now.getUTCFullYear() * 2 + (now.getUTCMonth() < 6 ? 0 : 1);
  return [0, 1, 2, 3].map((back) => {
    const at = index - back;
    const year = Math.floor(at / 2);
    const half = (at % 2) + 1;
    return { value: `${year}-H${half}`, label: `${year}년 ${half === 1 ? '상반기' : '하반기'}${back === 0 ? '(진행 중)' : ''}` };
  });
}

export const PROVISION_KINDS: Readonly<Record<string, string>> = { REPORT: '신고기관 사실 확인 자료', CDR: '통신사실확인자료', SUBSCRIBER: '통신이용자정보' };
const UNKNOWN_SUBJECTS = '대상자를 지워 셀 수 없음';
export const subjectsText = (subjects: number | null): string => (subjects === null ? UNKNOWN_SUBJECTS : subjects.toLocaleString('ko-KR'));

/** 엑셀이 식으로 읽지 않게 막고 따옴표로 감싼다(ASVS 1.2.10) */
function cell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** 엑셀이 한글을 바로 읽게 앞에 BOM을 붙인다 */
export function provisionCsv({ halfYear, items }: OpsProvisionStatistics): string {
  const rows = [['반기', '자료 종류', '기관', '제공한 문서 수', '대상자 수'], ...items.map((i) => [halfYear, PROVISION_KINDS[i.kind] ?? i.kind, i.agencyName, i.documents, i.subjects ?? UNKNOWN_SUBJECTS])];
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
