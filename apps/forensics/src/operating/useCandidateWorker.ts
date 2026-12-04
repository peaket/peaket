// F-04-18 후보 Worker 연결. 정본: docs/features/forensic-replay.md §3.1·§3.3, 계획 §4.2·§4.4.
// 후보 계산은 복사본을 전송해 Worker에 맡기고, Worker가 없거나 실패하면 같은 순수 함수로 메인에서 계산한다.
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

export function useCandidateWorker(
  columns: EventColumns,
  keep: Uint8Array,
  source: ForensicSource,
): CandidateModel {
  const fallback = useMemo(() => candidateModel(columns, keep, source), [columns, keep, source]);
  const workerRef = useRef<Worker | null>(null);
  const versionRef = useRef(0);
  const [remote, setRemote] = useState<{ version: number; model: CandidateModel } | null>(null);

  // Worker는 화면이 붙을 때 하나만 만들고 떠날 때만 끝낸다. 조건이 바뀔 때마다 모듈을 읽는 중인 Worker를 끝내고 새로 띄우면
  // WebKit이 그 모듈 읽기를 'access control checks' 페이지 오류로 낸다(F-04-17 D6). 만들지 못하면 메인 스레드 계산을 쓴다.
  useEffect(() => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/candidate.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      return;
    }
    const onMessage = (event: MessageEvent): void => {
      const message = decodeWorkerMessage(event.data);
      if (message === null || message.kind !== 'candidate-done') return;
      // 지난 판(조건이 바뀌기 전 요청)의 응답은 버린다
      if (message.version !== versionRef.current) return;
      setRemote({ version: message.version, model: modelFromDone(message) });
    };
    worker.addEventListener('message', onMessage);
    workerRef.current = worker;
    return () => {
      worker.removeEventListener('message', onMessage);
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // 조건(columns·keep·source)이 바뀌면 같은 Worker에 판 번호를 올린 새 요청만 보낸다. 응답이 오기 전에는 메인 스레드 계산을 보인다
  useEffect(() => {
    const worker = workerRef.current;
    if (worker === null) return;
    const version = versionRef.current + 1;
    versionRef.current = version;
    setRemote(null);
    const { message, transfer } = candidateRequest(version, source, columns, keep);
    try {
      worker.postMessage(message, transfer);
    } catch {
      // 보내지 못한 판은 메인 스레드 계산(fallback)으로 보인다
    }
  }, [columns, keep, source]);

  return remote !== null && remote.version === versionRef.current ? remote.model : fallback;
}
