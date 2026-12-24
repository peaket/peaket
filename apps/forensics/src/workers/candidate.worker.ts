// F-04-18 후보 Worker. 정본: docs/features/forensic-replay.md §3.1·§3.3, 계획 §4.2.
// 메인이 넘긴 열 복사본으로 후보 모델을 계산하고, 응답 배열은 전송 목록으로 돌려준다.
import type { EventColumns } from '../lib/forensics/events.ts';
import { candidateModel } from '../lib/replay/candidate.ts';
import {
  candidateDoneBuffers,
  decodeWorkerMessage,
  type CandidateDone,
} from '../lib/replay/chart-runtime.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

// 메인은 열을 처음 한 번만 보낸다. 그 뒤 요청은 keep만 오고 여기 든 열로 계산한다
let held: EventColumns | null = null;

// 받은 메시지는 정해진 종류·판 번호·형이 아니면 버린다(다른 창이나 오염된 값이 계산을 시작하지 못하게).
scope.onmessage = (event: MessageEvent): void => {
  const message = decodeWorkerMessage(event.data);
  if (message === null || message.kind !== 'candidate') return;

  held = message.columns ?? held;
  if (held === null || held.t_ms.length !== message.keep.length) return;

  // 점은 구조가 아니라 평행 배열(x·y 쌍, 세션, 봇 표시)로 담는다. 응답 때 버퍼째 넘겨 복사 비용을 줄인다.
  const model = candidateModel(held, message.keep, message.source);
  const sessions = new Uint32Array(model.points.length);
  const points = new Float32Array(model.points.length * 2);
  const bots = new Uint8Array(model.points.length);
  for (let i = 0; i < model.points.length; i += 1) {
    const point = model.points[i];
    sessions[i] = point.session;
    points[i * 2] = point.x;
    points[i * 2 + 1] = point.y;
    bots[i] = point.bot ? 1 : 0;
  }
  const done: CandidateDone = {
    kind: 'candidate-done',
    version: message.version,
    panel: model.kind,
    points,
    sessions,
    bots,
    totalSessions: model.totalSessions,
    totalBots: model.totalBots,
    bursts: [...model.bursts],
    histogram:
      model.histogram === null
        ? null
        : { bins: Uint32Array.from(model.histogram.bins), edges: Float64Array.from(model.histogram.edges) },
  };
  scope.postMessage(done, candidateDoneBuffers(done));
};
