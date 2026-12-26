/** 화면 값이 없으면 '—'를 보인다(서버가 가린 값과 없는 값을 섞지 않는다) */
export const shown = (value: string | null | undefined): string => (value === null || value === undefined || value === '' ? '—' : value);
