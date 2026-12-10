// F-04-18 후보 Worker 연결. 정본: docs/features/forensic-replay.md §3.1·§3.3, 계획 §4.2·§4.4.
// 후보 계산은 복사본을 전송해 Worker에 맡기고, Worker가 없거나 실패하면 같은 순수 함수로 메인에서 계산한다.
// F-04-17 2차(계획 §17.11 1): Worker는 재생 화면(ReplayMain)이 들고 후보 패널은 빌려 쓴다. 크기가 바뀌어 패널이 떨어졌다 다시 붙어도
// Worker를 새로 만들거나 끝내지 않는다(WebKit이 읽는 중인 Worker 모듈을 'access control checks' 페이지 오류로 낸다).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { EventColumns, ForensicSource } from '../lib/forensics/events.ts';
import { candidateModel, type CandidateModel } from '../lib/replay/candidate.ts';
import {
  candidateRequest,
  decodeWorkerMessage,
  type CandidateDone,
} from '../lib/replay/chart-runtime.ts';

function modelFromDone(done: CandidateDone): CandidateModel {
  const points = [];
  for (let i = 0; i < done.sessions.length; i += 1) {
    points.push({
      session: done.sessions[i],
      x: done.points[i * 2],
      y: done.points[i * 2 + 1],
      bot: done.bots[i] === 1,
    });
  }
  const histogram =
    done.histogram === null
      ? null
      : {
          bins: [...done.histogram.bins],
          edges: [...done.histogram.edges],
          minMs: done.histogram.edges[0],
          maxMs: done.histogram.edges[done.histogram.edges.length - 1],
        };
  return {
    kind: done.panel,
    points,
    bursts: done.bursts,
    totalSessions: done.totalSessions,
    totalBots: done.totalBots,
    histogram,
  };
}

/** 재생 화면이 들고 후보 패널이 빌려 쓰는 후보 Worker 하나와 요청 판 번호 */
export interface CandidateWorkerHost {
  /** 처음 부를 때 Worker를 하나 만든다. 만들지 못하면 null이고 패널은 메인 스레드 계산을 쓴다 */
  acquire(): Worker | null;
  /** 새 요청의 판 번호. 패널이 다시 붙어도 이어서 올라 지난 패널의 요청에 온 응답을 가른다 */
  nextVersion(): number;
  /** 재생 화면이 붙어 있는 동안 Worker를 둔다. 돌려준 함수는 떨어질 때 부른다 */
  hold(): () => void;
}

function createWorkerHost(): CandidateWorkerHost {
  let worker: Worker | null = null;
  let unavailable = false;
  let version = 0;
  let pendingEnd: ReturnType<typeof setTimeout> | null = null;
  return {
    acquire() {
      if (worker !== null || unavailable) return worker;
      try {
        worker = new Worker(new URL('../workers/candidate.worker.ts', import.meta.url), { type: 'module' });
      } catch {
        unavailable = true;
      }
      return worker;
    },
    nextVersion() {
      version += 1;
      return version;
    },
    hold() {
      if (pendingEnd !== null) {
        clearTimeout(pendingEnd);
        pendingEnd = null;
      }
      // 화면을 떠날 때만 끝낸다. 한 틱 늦춰, 개발판 StrictMode가 붙자마자 떼었다 다시 붙일 때 읽는 중인 Worker를 끝내지 않는다
      return () => {
        pendingEnd = setTimeout(() => {
          pendingEnd = null;
          worker?.terminate();
          worker = null;
        }, 0);
      };
    },
  };
}

/** 재생 화면이 붙을 때 Worker 자리를 하나 만든다. Worker는 후보 패널이 처음 쓸 때 만든다(휴대폰처럼 패널이 없으면 만들지 않는다) */
export function useCandidateWorkerHost(): CandidateWorkerHost {
  const [host] = useState(createWorkerHost);
  useEffect(() => host.hold(), [host]);
  return host;
}

export function useCandidateWorker(
  columns: EventColumns,
  keep: Uint8Array,
  source: ForensicSource,
  host: CandidateWorkerHost,
): CandidateModel {
  const fallback = useMemo(() => candidateModel(columns, keep, source), [columns, keep, source]);
  // 이 패널이 마지막으로 보낸 요청의 판 번호
  const versionRef = useRef(0);
  const [remote, setRemote] = useState<{ version: number; model: CandidateModel } | null>(null);

  useEffect(() => {
    const worker = host.acquire();
    if (worker === null) return;
    const onMessage = (event: MessageEvent): void => {
      const message = decodeWorkerMessage(event.data);
      if (message === null || message.kind !== 'candidate-done') return;
      // 지난 판(조건이 바뀌기 전이나 앞서 붙었던 패널의 요청)의 응답은 버린다
      if (message.version !== versionRef.current) return;
      setRemote({ version: message.version, model: modelFromDone(message) });
    };
    worker.addEventListener('message', onMessage);
    return () => worker.removeEventListener('message', onMessage);
  }, [host]);

  // 조건(columns·keep·source)이 바뀌면 같은 Worker에 판 번호를 올린 새 요청만 보낸다. 응답이 오기 전에는 메인 스레드 계산을 보인다
  useEffect(() => {
    const worker = host.acquire();
    if (worker === null) return;
    const version = host.nextVersion();
    versionRef.current = version;
    setRemote(null);
    const { message, transfer } = candidateRequest(version, source, columns, keep);
    try {
      worker.postMessage(message, transfer);
    } catch {
      // 보내지 못한 판은 메인 스레드 계산(fallback)으로 보인다
    }
  }, [host, columns, keep, source]);

  return remote !== null && remote.version === versionRef.current ? remote.model : fallback;
}
