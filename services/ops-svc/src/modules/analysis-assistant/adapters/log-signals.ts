// 분석 도우미의 운영 사건(docs/features/analytics.md §16). 질문 글, SQL, AI의 글은 싣지 않는다. 대시보드와 경보는 이 줄을 센다.
import type { PlatformLogger } from '@peaket/platform';
import type { AssistantSignals } from '../domain/ports.js';

type Log = Pick<PlatformLogger, 'info' | 'warn' | 'error'>;

export class LogSignals implements AssistantSignals {
  constructor(private readonly log: Log) {}

  answered(event: Readonly<Record<string, string | number | boolean | null>>): void {
    this.log.info({ kind: 'ops_event', opsEvent: 'ANALYSIS_ANSWER', ...event }, '분석 도우미가 질문을 마쳤다');
  }

  accountProblem(provider: 'ROUTER' | 'SQL'): void {
    this.log.error({ kind: 'ops_event', opsEvent: 'ANALYSIS_AI_ACCOUNT', provider }, '분석 도우미의 AI 접속 키나 잔액, 사용 한도를 확인해야 한다');
  }

  storeError(code: number | null): void {
    this.log.warn({ kind: 'ops_event', opsEvent: 'ANALYSIS_STORE_ERROR', code }, '분석 도우미의 질의를 저장소가 거절했다');
  }
}
