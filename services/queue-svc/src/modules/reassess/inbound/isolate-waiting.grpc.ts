// 받는 층: QueueService.IsolateWaiting(queue.proto 13~55행, F-04-21-consume).
// 요청 모양이 틀리면 INVALID_ARGUMENT(저장소를 읽지 않는다), 대기열 Redis에 닿지 못하면 UNAVAILABLE,
// 예상하지 못한 오류는 INTERNAL이다. 문구는 고정 글이고 받은 값을 싣지 않는다(docs/api/proto/README.md §2).
import * as grpc from '@grpc/grpc-js';
import { QueueStoreUnavailable } from '../../entry/index.js';
import type { IsolationResult, ReassessPattern } from '../domain/reassess.js';

type Req = Record<string, unknown>;
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const PATTERN: Readonly<Record<string, ReassessPattern>> = {
  REASSESS_PATTERN_DEVICE_SHARE: 'DEVICE_SHARE',
  REASSESS_PATTERN_BEHAVIOR_REPLAY: 'BEHAVIOR_REPLAY',
};

const RESULT: Readonly<Record<IsolationResult, string>> = {
  ISOLATED: 'ISOLATE_RESULT_ISOLATED',
  NOT_WAITING: 'ISOLATE_RESULT_NOT_WAITING',
  ALREADY_ISOLATED: 'ISOLATE_RESULT_ALREADY_ISOLATED',
  CAP_REACHED: 'ISOLATE_RESULT_CAP_REACHED',
};

function invalid(details: string): Partial<grpc.StatusObject> {
  return { code: grpc.status.INVALID_ARGUMENT, details };
}

export function isolateWaitingHandlers(uc: { run(i: { eventId: string; pid: string; eventKey: string; pattern: ReassessPattern }): Promise<{ result: string }> }, log: (message: string) => void): grpc.UntypedServiceImplementation {
  const IsolateWaiting: grpc.handleUnaryCall<Req, object> = (call, cb) => {
    const r = call.request;
    const eventId = text(r.event_id);
    const pid = text(r.pid);
    const eventKey = text(r.event_key);
    const pattern = PATTERN[text(r.pattern)];
    if (eventId === '' || eventId.length > 64) return cb(invalid('회차 ID가 틀렸다'));
    if (pid === '' || pid.length > 200) return cb(invalid('사람 식별값이 틀렸다'));
    if (!UUID.test(eventKey)) return cb(invalid('eventKey가 UUID가 아니다'));
    if (pattern === undefined) return cb(invalid('재평가 패턴이 없다'));
    uc.run({ eventId, pid, eventKey, pattern }).then(
      (x) => {
        const result = RESULT[x.result as IsolationResult];
        if (result === undefined) {
          log('QueueService.IsolateWaiting: 모르는 결과');
          cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
          return;
        }
        cb(null, { result });
      },
      (err: unknown) => {
        if (err instanceof QueueStoreUnavailable) {
          cb({ code: grpc.status.UNAVAILABLE, details: '지금 처리할 수 없다' });
          return;
        }
        log(`QueueService.IsolateWaiting: ${err instanceof Error ? err.name : 'unknown'}`);
        cb({ code: grpc.status.INTERNAL, details: '처리하지 못했다' });
      },
    );
  };
  return { IsolateWaiting };
}
