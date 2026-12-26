'use client';
// 밑그림 칸(ADR-0608 결정 2): 배치도를 고르고, 자리·크기·회전·투명도를 바꾸고, 두 점의 실제 거리로 축척을 맞춘다.
// 캔버스의 손잡이로 하는 일은 모두 숫자 칸으로도 할 수 있다(WCAG 2.5.7).
import { useRef, useState } from 'react';
import { useStore } from 'zustand';
import { calibrateTrace, placeTrace, type Pt, type Trace } from '@/entities/seatmap';
import { IMAGE_FILE_TEXT } from '@/shared/lib/image-file';
import type { EditorStore } from '../model/store';
import { NumField } from './fields';
import { decodeTrace, traceFileIssue } from './trace-image';

const ACCEPT = 'image/png,image/jpeg,image/webp';

export function TracePanel({ store }: { store: EditorStore }) {
  const trace = useStore(store, (s) => s.trace);
  const hasImage = useStore(store, (s) => s.traceImage !== null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const pick = async (file: File) => {
    const issue = await traceFileIssue(file);
    setError(issue);
    if (issue) return;
    try {
      const image = await decodeTrace(file);
      const s = store.getState();
      s.setTraceImage(image, file);
      s.setTrace(placeTrace(image, s.doc.canvas));
    } catch {
      setError(IMAGE_FILE_TEXT.unreadable);
    }
  };

  return (
    <section className="col" style={{ gap: 10 }} aria-labelledby="h-trace">
      <h2 className="t-md fw-b" id="h-trace">
        밑그림
      </h2>
      <p className="t-sm muted">공연장에서 받은 배치도를 깔고 따라 그립니다. 밑그림은 나만 보고, 좌석맵에는 저장되지 않습니다.</p>
      {trace && !hasImage ? <p className="t-sm" role="status">밑그림을 불러오지 못했습니다. 배치도를 다시 골라 주세요</p> : null}
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label="배치도 이미지"
        onChange={(e) => {
          const [file] = e.target.files ?? [];
          e.target.value = '';
          if (file) void pick(file);
        }}
      />
      <button className="btn btn-outline btn-sm" type="button" onClick={() => input.current?.click()}>
        {trace ? '다른 배치도 고르기' : '배치도 고르기'}
      </button>
      <p className="t-xs muted">PNG·JPEG·WebP, 10MB까지입니다.</p>
      {error ? (
        <span className="error-msg" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          {error}
        </span>
      ) : null}
      {trace ? <TraceFields store={store} trace={trace} /> : null}
    </section>
  );
}

function TraceFields({ store, trace }: { store: EditorStore; trace: Trace }) {
  const put = (patch: Partial<Trace>) => store.getState().setTrace({ ...trace, ...patch });
  const setWidth = (width: number) => {
    if (width > 0) put({ width, height: (trace.height * width) / trace.width });
  };
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <NumField id="trace-x" label="위치 x" unit="cm" value={Math.round(trace.x)} onCommit={(x) => put({ x })} />
        <NumField id="trace-y" label="위치 y" unit="cm" value={Math.round(trace.y)} onCommit={(y) => put({ y })} />
        <NumField id="trace-w" label="가로" unit="cm" value={Math.round(trace.width)} onCommit={setWidth} />
        <NumField id="trace-rot" label="회전" unit="°" value={Math.round(trace.rotation * 10) / 10} onCommit={(rotation) => put({ rotation })} />
      </div>
      <div className="field" style={{ gap: 4 }}>
        <label className="label" htmlFor="trace-opacity">
          진하기
        </label>
        <input id="trace-opacity" type="range" min={10} max={100} step={5} value={Math.round(trace.opacity * 100)} onChange={(e) => put({ opacity: Number(e.target.value) / 100 })} />
      </div>
      <label className="check-row t-sm">
        <input className="cb" type="checkbox" checked={trace.isHidden} onChange={(e) => put({ isHidden: e.target.checked })} />
        밑그림 숨기기
      </label>
      <TraceScale store={store} trace={trace} />
      <button className="btn btn-outline btn-sm" type="button" onClick={() => store.getState().setTrace(null)}>
        밑그림 빼기
      </button>
    </>
  );
}

const POINT_GUIDES = ['배치도에서 실제 거리를 아는 두 점을 차례로 누르세요', '두 번째 점을 누르세요'];

function TraceScale({ store, trace }: { store: EditorStore; trace: Trace }) {
  const isPicking = useStore(store, (s) => s.tool === 'traceScale');
  const points = useStore(store, (s) => s.tracePoints);
  const [distance, setDistance] = useState<number | null>(null);
  if (!isPicking) {
    return (
      <button className="btn btn-outline btn-sm" type="button" onClick={() => store.getState().setTool('traceScale')}>
        두 점으로 축척 맞추기
      </button>
    );
  }
  const [from, to] = points;
  const apply = () => {
    const next = from && to && distance !== null ? calibrateTrace(trace, [from, to] satisfies [Pt, Pt], distance) : undefined;
    if (!next) return;
    const s = store.getState();
    s.setTrace(next);
    s.setTool('trace');
  };
  return (
    <fieldset className="card-flat col" style={{ gap: 8, padding: 8 }}>
      <legend className="label">축척 맞추기</legend>
      <p className="t-sm" role="status">
        {POINT_GUIDES[points.length] ?? '두 점 사이의 실제 거리를 넣으세요'}
      </p>
      <NumField id="trace-distance" label="두 점 사이 거리" unit="cm" value={distance} disabled={!to} onCommit={setDistance} />
      <div className="row" style={{ gap: 6 }}>
        <button className="btn btn-primary btn-sm" type="button" disabled={!to || distance === null || distance <= 0} onClick={apply}>
          맞추기
        </button>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => store.getState().setTool('trace')}>
          취소
        </button>
      </div>
    </fieldset>
  );
}
