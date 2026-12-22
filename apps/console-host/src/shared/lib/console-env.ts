// 위 상태 바의 환경 배지(d5 §3.3 '<운영> 환경 배지'). 빌드 값(PEAKET_ENV)이 정하고, 모르는 값을 '운영 환경'이라고 적지 않는다.
export interface EnvLabel {
  label: string;
  short: string;
}

const LABELS: Record<string, EnvLabel> = {
  prod: { label: '운영 환경', short: '운영' },
  staging: { label: '스테이징 환경', short: '스테이징' },
  demo: { label: '데모 환경', short: '데모' },
  ci: { label: '시험 환경', short: '시험' },
  local: { label: '로컬 환경', short: '로컬' },
};

/** 환경 값 → 배지 글. 값이 비면 개발 서버는 로컬이고, 그 밖은 모른다고 적는다 */
export function envLabelOf(env: string, devServer: boolean): EnvLabel {
  return LABELS[env] ?? (env === '' && devServer ? LABELS.local! : { label: '환경 확인 안 됨', short: '환경 ?' });
}
