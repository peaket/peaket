// 관제 콘솔 역할의 코드와 화면 이름. 코드 이름(commander 등)은 권한 판정과 기록에만 쓰고 화면에는 적지 않는다.
export type ConsoleRole = 'viewer' | 'operator' | 'commander' | 'cs_agent' | 'cs_lead';

export const CONSOLE_ROLE_LABELS: Readonly<Record<ConsoleRole, string>> = {
  viewer: '열람자',
  operator: '운영자',
  commander: '총괄 책임자',
  cs_agent: 'CS 담당자',
  cs_lead: 'CS 책임자',
};

/** 서버가 준 역할 값의 화면 이름. 모르는 값이면 undefined다 */
export const consoleRoleLabel = (role: string): string | undefined =>
  Object.hasOwn(CONSOLE_ROLE_LABELS, role) ? CONSOLE_ROLE_LABELS[role as ConsoleRole] : undefined;
