// 대시보드의 탭(온세일 단계)과 서버 단계(readiness stage)를 잇는다.
export const DASHBOARD_TABS = [
  { key: 't30', label: 'T-30분 점검' },
  { key: 't0', label: 'T=0' },
  { key: 'live', label: '판매 중' },
  { key: 'after', label: '종료 후' },
  { key: 'entry', label: '입장(공연 당일)' },
] as const;
export type TabKey = (typeof DASHBOARD_TABS)[number]['key'];

export const isTabKey = (value: string | null | undefined): value is TabKey => DASHBOARD_TABS.some((t) => t.key === value);

/** 서버 단계의 탭. 지켜볼 단계가 아니거나(none) 모르면 null */
export const tabOfStage = (stage: string | undefined): TabKey | null => (isTabKey(stage) ? stage : null);
