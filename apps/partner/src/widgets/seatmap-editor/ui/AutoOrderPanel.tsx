'use client';
// 자동 배정 칸(ADR-0608 결정 4, POL-035): 먼저 나가는 좌석을 색으로 보고, 기준점을 옮긴다. 좌석을 고르지 않고 사는 회차에서만 쓰인다.
import { useEffect } from 'react';
import { useStore } from 'zustand';
import { ORDER_COLORS } from '@/features/seatmap-canvas';
import { autoOrderOf, focusOf } from '../model/auto-order';
import { type EditorStore, focusCmd } from '../model/store';
import { NumField } from './fields';

export function AutoOrderPanel({ store }: { store: EditorStore }) {
  const doc = useStore(store, (s) => s.doc);
  const isLocked = useStore(store, (s) => s.locked);
  const isShown = useStore(store, (s) => s.autoOrder !== null);
  const focus = focusOf(doc);
  const hasMoved = doc.autoAssignFocus !== undefined;
  const move = (next: { x: number; y: number } | null) => store.getState().exec(focusCmd(store.getState().doc, next));

  // 보는 동안에는 편집할 때마다 다시 셈한다
  useEffect(() => {
    if (isShown) store.getState().setAutoOrder(autoOrderOf(doc));
  }, [store, doc, isShown]);
  // 이 칸을 떠나면(도형을 고르거나 단계를 옮기면) 보통 색으로 돌아온다
  useEffect(() => () => store.getState().setAutoOrder(null), [store]);

  return (
    <section className="col" style={{ gap: 8 }} aria-labelledby="h-auto-order">
      <h2 className="t-md fw-b" id="h-auto-order">
        자동 배정 차례
      </h2>
      <p className="t-sm muted">좌석을 자동으로 배정하는 회차는 등급마다 기준점에 가깝고 가운데인 좌석부터 나갑니다.</p>
      {focus ? (
        <>
          <label className="check-row t-sm">
            <input className="cb" type="checkbox" checked={isShown} onChange={(e) => store.getState().setAutoOrder(e.target.checked ? autoOrderOf(doc) : null)} />
            먼저 나가는 좌석 보기
          </label>
          {isShown ? (
            <div className="row t-xs" style={{ gap: 6 }}>
              먼저
              {ORDER_COLORS.map((color) => (
                <span key={color} aria-hidden="true" style={{ width: 16, height: 12, borderRadius: 2, background: color }} />
              ))}
              나중
            </div>
          ) : null}
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <NumField id="focus-x" label="기준점 x" unit="cm" value={focus.x} disabled={isLocked} onCommit={(x) => move({ ...focus, x })} />
            <NumField id="focus-y" label="기준점 y" unit="cm" value={focus.y} disabled={isLocked} onCommit={(y) => move({ ...focus, y })} />
          </div>
          <p className="t-xs muted">{hasMoved ? '기준점을 옮겼습니다. 무대를 옮겨도 따라가지 않습니다.' : '기준점은 무대 가운데입니다.'}</p>
          {hasMoved ? (
            <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => move(null)}>
              무대 가운데로
            </button>
          ) : null}
        </>
      ) : (
        <p className="t-sm">무대를 그리면 무대에 가까운 좌석부터 나갑니다. 지금은 구역 차례대로 나갑니다.</p>
      )}
    </section>
  );
}
