// 결과 파일을 객체 저장소에 쓴다(BUILD_ORDER HOT-050, ADR-0232 결정 1, ADR-0058 결정 5). 실제 저장(S3 PUT)은 ResultObjectStore 포트이고 어댑터는 @peaket/platform의 공용 S3 쓰기다(result-store-from-env.ts, ADR-0456 결정 9).
// 키는 CloudFront S3 원본의 원본 경로 + 요청 경로와 같다: queue/fallback/v1/queues/{회차 ID}/{shuffle-results|batch-results}/{앞 세 자리}.json. 회차 ID가 접두사라 회차마다 S3 파티션이 갈린다.
import type { ResultFiles, ResultObjectStore, ShuffleGroup } from '../domain/ports.js';

/** 파일 캐시 60초 [가정, Phase 2 부하 시험에서 확정](docs/api/guidelines.md) */
export const RESULT_CACHE_CONTROL = 'public, max-age=60';
const CONTENT_TYPE = 'application/json; charset=utf-8';
/** 동시 쓰기 64개 [가정]. 접두사마다 초당 PUT 3,500건 안이다(4,096개를 5초 안에) */
export const MAX_CONCURRENT_PUTS = 64;

const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PREFIX = /^[0-9a-f]{3}$/;

export const resultObjectKey = (eventId: string, group: ShuffleGroup, prefix: string): string => `queue/fallback/v1/queues/${eventId}/${group === 'lobby' ? 'shuffle-results' : 'batch-results'}/${prefix}.json`;
/** resultObjectKey가 만드는 키만. 공용 S3 쓰기가 이 꼴 밖의 키를 보내지 않는다 */
export const RESULT_OBJECT_KEY = /^queue\/fallback\/v1\/queues\/[A-Za-z0-9_-]{1,64}\/(?:shuffle-results|batch-results)\/[0-9a-f]{3}\.json$/;

export class ObjectStoreResultFiles implements ResultFiles {
  constructor(private readonly objects: ResultObjectStore) {}

  /**
   * 파일 4,096개를 하나씩 꺼내 최대 64개씩 동시에 쓴다. 하나라도 실패하면 새 PUT을 시작하지 않고,
   * 진행 중인 PUT이 끝난 뒤 첫 오류를 던진다. 그래서 게시 표시를 쓰지 않고 다음 주기에 다시 시도할 수 있다(ADR-0232 결정 12).
   */
  async write(eventId: string, group: ShuffleGroup, files: Iterable<readonly [string, Record<string, number>]>): Promise<void> {
    if (!EVENT_ID.test(eventId)) throw new Error(`회차 ID 모양이 틀렸다: ${eventId}`);
    // 일꾼들이 이 하나에서 다음 파일을 꺼내 간다
    const remaining = files[Symbol.iterator]();
    let failed = false;
    let cause: unknown;
    const worker = async (): Promise<void> => {
      // 하나가 실패하면 새 PUT을 시작하지 않는다. 진행 중인 PUT이 끝난 뒤에 던져야 다음 재시도와 겹치지 않는다
      while (!failed) {
        try {
          const next = remaining.next();
          if (next.done) return;
          const [prefix, body] = next.value;
          if (!PREFIX.test(prefix)) throw new Error(`결과 파일 앞자리 모양이 틀렸다: ${prefix}`);
          await this.objects.put({ key: resultObjectKey(eventId, group, prefix), body: JSON.stringify(body), contentType: CONTENT_TYPE, cacheControl: RESULT_CACHE_CONTROL });
        } catch (err) {
          if (!failed) cause = err;
          failed = true;
        }
      }
    };
    await Promise.all(Array.from({ length: MAX_CONCURRENT_PUTS }, worker));
    if (failed) throw cause;
  }
}
