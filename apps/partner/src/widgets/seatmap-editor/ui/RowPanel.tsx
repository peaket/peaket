'use client';
// 행 속성(ADR-0608 결정 3): 행을 통째로 골랐을 때만 보인다. 여러 행을 고르면 휜 깊이와 간격만 함께 바꾼다.
// 손으로 옮긴 차이와 빈자리는 그대로 두고 고친다(model/row-edit.ts).
import { useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { EditorDoc } from '@/entities/seatmap';
import { addRow, bendRow, editRows, numberRow, renameRow, resizeRow, rowDepth, type RowRef, type RowResult, type RowShape, rowShapeOf, rowSpacing, spaceRow, wholeRowsOf } from '../model/row-edit';
import { type EditorStore, seatsCmd } from '../model/store';
import { NumField, TextField } from './fields';

interface RowPanelProps {
  store: EditorStore;
  onMessage: (text: string) => void;
}

/** 모든 행의 값이 같으면 그 값, 다르면 null(빈 칸) */
function shared(shapes: readonly RowShape[], valueOf: (shape: RowShape) => number | undefined): number | null {
  const [first, ...rest] = shapes.map((x) => Math.round(valueOf(x) ?? 0));
  return first !== undefined && rest.every((v) => v === first) ? first : null;
}

export function RowPanel({ store, onMessage }: RowPanelProps) {
  const doc = useStore(store, (s) => s.doc);
  const picked = useStore(store, (s) => s.seatSel);
  const isLocked = useStore(store, (s) => s.locked);
  const rows = useMemo(() => wholeRowsOf(doc, picked), [doc, picked]);
  const shapes = useMemo(() => rows.flatMap((ref) => rowShapeOf(doc, ref) ?? []), [doc, rows]);
  /** 받지 않은 값이 칸에 남지 않게, 거절할 때마다 칸을 새로 그려 지금 값을 보인다 */
  const [refusals, setRefusals] = useState(0);
  if (shapes.length === 0) return null;

  /** 바꾸고 나면 고른 행들의 지금 좌석을 다시 고른다(좌석이 늘거나 이름이 바뀌어도 이어서 고치게) */
  const apply = (label: string, result: RowResult, after: readonly RowRef[]) => {
    if (!result.ok) {
      setRefusals((n) => n + 1);
      return onMessage(result.reason);
    }
    const s = store.getState();
    if (!s.exec(seatsCmd(s.doc, label, result.changes))) return;
    onMessage('');
    const { doc: next } = store.getState();
    s.selectSeats(after.flatMap(({ sectionId, row }) => next.sections[sectionId]!.seats.filter((x) => x.row === row).map((x) => x.seatId)));
  };
  const editAll = (label: string, edit: (d: EditorDoc, ref: RowRef) => RowResult) => apply(label, editRows(store.getState().doc, rows, edit), rows);
  const isSingle = rows.length === 1;

  return (
    <section key={refusals} className="col" style={{ gap: 10 }} aria-labelledby="h-row">
      <h2 className="t-md fw-b" id="h-row">
        {isSingle ? `${rows[0]!.row}열` : `행 ${rows.length.toLocaleString('ko-KR')}개`}
      </h2>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <NumField id="row-depth" label="휜 깊이" unit="cm" value={shared(shapes, rowDepth)} disabled={isLocked} onCommit={(depth) => editAll('행 휘기', (d, ref) => bendRow(d, ref, depth))} />
        <NumField id="row-spacing" label="좌석 간격" unit="cm" value={shared(shapes, rowSpacing)} disabled={isLocked} onCommit={(spacing) => editAll('좌석 간격', (d, ref) => spaceRow(d, ref, spacing))} />
      </div>
      <p className="t-xs muted">휜 깊이가 양수면 양 끝이 무대 쪽으로 옵니다. 손으로 옮긴 좌석과 비워 둔 자리는 그대로 둡니다.</p>
      {isSingle ? <SingleRowFields store={store} row={rows[0]!} shape={shapes[0]!} isLocked={isLocked} onApply={apply} /> : null}
    </section>
  );
}

interface SingleRowFieldsProps {
  store: EditorStore;
  row: RowRef;
  shape: RowShape;
  isLocked: boolean;
  onApply: (label: string, result: RowResult, after: readonly RowRef[]) => void;
}

function SingleRowFields({ store, row, shape, isLocked, onApply }: SingleRowFieldsProps) {
  const now = () => store.getState().doc;
  const newId = () => store.getState().newSeatId();
  const first = shape.seats[0]!.seat.number;
  const add = (where: 'front' | 'back') => {
    const result = addRow(now(), row, where, newId);
    onApply('행 더하기', result, result.row === undefined ? [] : [{ ...row, row: result.row }]);
  };
  return (
    <>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <TextField id="row-name" label="행 이름" value={row.row} disabled={isLocked} onCommit={(name) => onApply('행 이름', renameRow(now(), row, name), [{ ...row, row: name.trim() }])} />
        <NumField id="row-count" label="좌석 수" value={shape.seats.length} disabled={isLocked} onCommit={(count) => onApply('좌석 수', resizeRow(now(), row, count, newId), [row])} />
        <NumField id="row-first" label="첫 번호" value={first} disabled={isLocked} onCommit={(number) => onApply('번호 매기기', numberRow(now(), row, number, false), [row])} />
      </div>
      <div className="row wrap" style={{ gap: 6 }}>
        <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => onApply('번호 방향', numberRow(now(), row, first, true), [row])}>
          번호를 반대쪽부터
        </button>
        <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => add('front')}>
          무대 쪽에 행 더하기
        </button>
        <button className="btn btn-outline btn-sm" type="button" disabled={isLocked} onClick={() => add('back')}>
          뒤쪽에 행 더하기
        </button>
      </div>
    </>
  );
}
