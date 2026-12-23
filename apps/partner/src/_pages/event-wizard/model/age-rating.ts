// 관람 연령(ADR-0507 결정 6). 계약은 글자 칸이고, 화면은 '전체 관람가'와 '만 N세 이상'만 고르게 한다.
const MIN_AGE = 1;
const MAX_AGE = 19;
const ALL_TEXT = '전체 관람가';
/** 앞에 0이 붙은 나이는 받지 않는다. 다시 적을 때 글자가 바뀌어 고치지 않은 값을 보내게 된다 */
const MIN_AGE_TEXT = /^만 ([1-9]\d?)세 이상$/;

export type AgeRating = { kind: 'ALL' } | { kind: 'MIN'; age: number } | { kind: 'OTHER'; text: string };

/** 글자 → 고른 값. 아직 고르지 않았으면 null, 고를 수 있는 꼴이 아닌 옛 값은 OTHER다 */
export function parseAgeRating(v: string): AgeRating | null {
  if (v === '') return null;
  if (v === ALL_TEXT) return { kind: 'ALL' };
  const age = Number(MIN_AGE_TEXT.exec(v)?.[1]);
  return age >= MIN_AGE && age <= MAX_AGE ? { kind: 'MIN', age } : { kind: 'OTHER', text: v };
}

export function ageRatingText(kind: 'ALL'): string;
export function ageRatingText(kind: 'MIN', age: number): string;
export function ageRatingText(kind: 'ALL' | 'MIN', age?: number): string {
  return kind === 'ALL' ? ALL_TEXT : `만 ${age}세 이상`;
}

/** 목록에 보이는 차례대로의 글자 */
export const AGE_RATING_OPTIONS: readonly string[] = [
  ageRatingText('ALL'),
  ...Array.from({ length: MAX_AGE - MIN_AGE + 1 }, (_, i) => ageRatingText('MIN', MIN_AGE + i)),
];

export const isSelectableAgeRating = (v: string): boolean => AGE_RATING_OPTIONS.includes(v);
