// 법정 조치 CSV(조치 결과서·수사기관 제출 파일)의 칸 하나를 만드는 규칙(ADR-0162 결정 7 수식 정화, ADR-0400 결정 5~7).
// 모든 칸을 큰따옴표로 감싸고("는 ""), 값이 =·+·-·@·탭·CR·널로 시작하면 앞에 작은따옴표를 붙인다
// (openapi getOpsComplianceDocument 설명, docs/security/asvs/settlement.md 1.2.10과 같은 규칙). 두 파일이 같은 규칙을 쓰도록 한곳에 둔다.

const FORMULA_LEAD = /^[=+\-@\t\r\0]/;

/** 칸 하나: 수식으로 읽힐 첫 글자에 작은따옴표를 붙이고, 큰따옴표를 두 번 쓴 뒤 큰따옴표로 감싼다 */
export function csvCell(raw: string): string {
  const guarded = FORMULA_LEAD.test(raw) ? `'${raw}` : raw;
  return `"${guarded.replace(/"/g, '""')}"`;
}
