// S3 대체 원본 사본의 실패 지표(docs/features/queue-admission.md §4 'S3 사본'). 버킷을 잇지 않은 환경에서도 0으로 낸다.
import { Counter, type Registry } from '@peaket/platform';
import type { StateMirrorSignals } from '../domain/ports.js';

export class PromStateMirrorSignals implements StateMirrorSignals {
  readonly #failed = new Counter({ name: 'queue_state_mirror_failures_total', help: '대기 상태 파일의 S3 대체 원본 사본을 쓰지 못한 수(파일 생성은 계속한다)', registers: [] });

  register(registry: Registry): void {
    registry.registerMetric(this.#failed);
  }

  failed(): void {
    this.#failed.inc();
  }
}
