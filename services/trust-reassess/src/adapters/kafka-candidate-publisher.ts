// 후보 발행 어댑터(F-04-21-trust). TrustCandidate를 telemetry.trust-candidates에 acks=all·멱등 생산자로 낸다.
// 키는 pid, 값은 공용 Avro 인코더가 만든 Confluent 형식 바이트다(ADR-0357). 머리에는 지금 추적 문맥을 싣는다.
// 발행 확인(생산자 send가 끝남) 뒤에만 돌아간다. 실행기는 그 뒤에 입력 오프셋을 커밋한다(docs/streaming.md §2.6).
import type { AvroEncoder } from '@peaket/platform/avro';
import { withTraceHeaders, type KafkaProducer } from '@peaket/platform/stream-worker';
import { candidateEventKey } from '../domain/reassess.js';
import type { CandidatePublisher, CandidateSeed } from '../domain/ports.js';

export const TRUST_CANDIDATES_TOPIC = 'telemetry.trust-candidates';
export const TRUST_CANDIDATE_RECORD = 'peaket.telemetry.TrustCandidate';

export interface KafkaCandidatePublisherOptions {
  /** 보내기 면(@peaket/platform/stream-worker의 KafkaProducer가 맞는다) */
  readonly producer: Pick<KafkaProducer, 'send'>;
  readonly encoder: AvroEncoder;
  /** 기본 telemetry.trust-candidates(시험이 바꿔 끼울 수 있다) */
  readonly topic?: string;
}

/** 후보 씨앗 하나를 계약 모양(ISO 글·UUIDv8 eventKey)으로 바꾼다 */
export function candidateMessageOf(seed: CandidateSeed): Record<string, unknown> {
  return {
    eventId: seed.eventId,
    pid: seed.pid,
    pattern: seed.pattern,
    evidenceCount: seed.evidenceCount,
    windowStart: new Date(seed.windowStartMs).toISOString(),
    detectedAt: new Date(seed.detectedAtMs).toISOString(),
    eventKey: candidateEventKey(seed),
  };
}

export class KafkaCandidatePublisher implements CandidatePublisher {
  readonly #topic: string;

  constructor(private readonly o: KafkaCandidatePublisherOptions) {
    this.#topic = o.topic ?? TRUST_CANDIDATES_TOPIC;
  }

  async publish(candidates: readonly CandidateSeed[]): Promise<void> {
    if (candidates.length === 0) return;
    const messages = candidates.map((seed) => ({
      key: seed.pid,
      value: this.o.encoder.encode(this.#topic, TRUST_CANDIDATE_RECORD, candidateMessageOf(seed)),
      headers: withTraceHeaders(),
    }));
    await this.o.producer.send({ topic: this.#topic, messages });
  }
}
