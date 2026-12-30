// 기관에 제공한 자료의 반기 현황(FR-034, control-tower §9, ADR-0679). 반기는 한국 시각의 달력 반기다.
// 전기통신사업법 §83⑥·⑦(통신이용자정보)과 통신비밀보호법 §13⑧(통신사실확인자료)의 보고에 쓸 수를 제공 대장에서 센다.
import type { DataRequestRecord } from './data-request.js';

export interface HalfYear {
  readonly year: number;
  readonly half: 1 | 2;
}

export interface ProvisionCount {
  readonly kind: DataRequestRecord['kind'];
  readonly agencyName: string;
  /** 제공한 문서(요청서) 수 */
  readonly documents: number;
  /** 요청서에 적힌 대상자 수. 보존 끝으로 대상자를 지운 요청이 섞였으면 null이다(적게 센 수를 보고하지 않게 한다) */
  readonly subjects: number | null;
}

export interface ProvisionStatisticsReader {
  /** 그 기간[fromMs, toMs)에 제출한 요청을 종류·기관마다 센다. 종류, 기관 이름 차례다 */
  provisionCounts(period: { readonly fromMs: number; readonly toMs: number }): Promise<readonly ProvisionCount[]>;
}

/** 'YYYY-H1'·'YYYY-H2'를 읽는다. 모양이 틀리면 undefined */
export function halfYearOf(raw: string): HalfYear | undefined {
  const m = /^(\d{4})-H([12])$/.exec(raw);
  return m ? { year: Number(m[1]), half: m[2] === '1' ? 1 : 2 } : undefined;
}

const kstStartOf = (year: number, month: number): number => Date.parse(`${year}-${String(month).padStart(2, '0')}-01T00:00:00+09:00`);

export function halfYearPeriod({ year, half }: HalfYear): { fromMs: number; toMs: number } {
  return half === 1 ? { fromMs: kstStartOf(year, 1), toMs: kstStartOf(year, 7) } : { fromMs: kstStartOf(year, 7), toMs: kstStartOf(year + 1, 1) };
}
