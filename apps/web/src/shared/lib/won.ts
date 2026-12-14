// 천 단위 쉼표와 원화 표기(d2 §4 '₩110,000'). Intl.NumberFormat은 처음 만들 때 서식 자료를 읽느라 첫 화면을 막으므로
// (docs/frontend.md §5.8 '첫 화면을 붙이는 작업을 짧게 둔다' ①) 안전한 정수는 글자로 쉼표를 넣고, 그 밖(소수·아주 큰 수)만 ko-KR 서식에 맡긴다.

/** 1234567 → '1,234,567'(ko-KR 숫자 서식과 같은 글) */
export function formatCount(value: number): string {
  return Number.isSafeInteger(value) ? String(value).replace(/\B(?=(\d{3})+$)/g, ',') : value.toLocaleString('ko-KR');
}

/** 110000 → '₩110,000' */
export function formatWon(value: number): string {
  return `₩${formatCount(value)}`;
}
