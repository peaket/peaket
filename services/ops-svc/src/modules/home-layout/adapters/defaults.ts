// 닫힌 기본값(F-03-5 OPS-410). 감사 체인을 넘기지 않은 조립(단위 시험·local)에서 기록을 건너뛴다.
// 판매 승인 확인 원천이 없으면 포트 자체가 없고, 응용이 공연을 참조하는 저장을 503으로 닫는다(닫힌 쪽).
import type { HomeLayoutAudit } from '../domain/ports.js';

export class NoopHomeLayoutAudit implements HomeLayoutAudit {
  async record(): Promise<void> {}
}
