// 종이 표에 적는 고객센터 번호와 운영 시간(ADR-0719 결정 11, docs/features/box-office.md §7.1).
// 기본 번호는 국번이 0으로 시작해 실제로 걸리지 않는 예시다. 실제 번호가 생기면 이미지를 만들 때 빌드 값으로 바꾼다.
type BuildValues = Readonly<Record<string, string | boolean | undefined>>;

// type-escape: 시험(node)의 import.meta에는 Vite가 넣는 env가 없다 BX-T30
const BUILD: BuildValues = (import.meta as unknown as { env?: BuildValues }).env ?? {};

const EXAMPLE_PHONE = '02-0000-0000';
/** [가정] */
const DEFAULT_HOURS = '평일 10:00~18:00';

export function supportContactOf(build: BuildValues = BUILD): string {
  return `PEAKET 고객센터 ${filled(build.VITE_SUPPORT_PHONE) ?? EXAMPLE_PHONE}(${filled(build.VITE_SUPPORT_HOURS) ?? DEFAULT_HOURS})`;
}

const filled = (value: string | boolean | undefined): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);
