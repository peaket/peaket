// 생성 파일: 손으로 고치지 않는다. `pnpm --filter @peaket/web color-mode`가 public/theme-preference.js의 SHA-256으로 다시 만든다(ADR-0326).
export const THEME_PREFERENCE_SRI = 'sha256-Ze0CfnMyNzc5tklEymIuq7jCf/0IgE6nx7N6tP+KJ6g=';

if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(THEME_PREFERENCE_SRI)) {
  throw new Error('THEME_PREFERENCE_SRI가 sha256-… 꼴이 아니다: pnpm --filter @peaket/web color-mode');
}
