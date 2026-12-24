// 꺼진 기능 알림(소유자 결정 D25-6, docs/architecture.md §5 '프로브 규칙'): 바깥 값이 아직 없어 기능 하나를 끄고 뜬 서비스가 그 사실을 네 곳에 남긴다.
// 시작 로그 한 줄(kind feature-disabled), /ready 답의 disabledFeatures, 지표 service_feature_disabled{service,feature}, 그 지표를 보는 경보.
// 준비 상태는 막지 않는다(나머지 기능은 정상이라 200이다). 비밀 값이나 값의 원문은 싣지 않고 변수 이름만 싣는다.
import { Gauge, type Registry } from '@prometheus-io/client';

export interface DisabledFeature {
  /** 기능 이름(지표 라벨이라 고정한 짧은 이름만 쓴다). 예 image-processing */
  readonly feature: string;
  /** 없어서 기능을 끈 환경 변수 이름 */
  readonly missing: string;
  /** 사용자에게 무엇이 안 되는지 한 문장 */
  readonly effect: string;
}

export function announceDisabledFeatures(o: { service: string; features: readonly DisabledFeature[]; registry: Registry; logger: { warn(o: object, m: string): void } }): void {
  if (o.features.length === 0) return;
  const gauge = new Gauge({ name: 'service_feature_disabled', help: '바깥 값이 없어 끄고 뜬 기능(1이면 꺼짐). 켜진 기능은 시계열이 없다', labelNames: ['service', 'feature'] as const, registers: [o.registry] });
  for (const f of o.features) {
    gauge.set({ service: o.service, feature: f.feature }, 1);
    o.logger.warn({ kind: 'feature-disabled', feature: f.feature, missing: f.missing }, `${f.missing}이 없어 기능을 끄고 뜬다: ${f.effect}`);
  }
}
