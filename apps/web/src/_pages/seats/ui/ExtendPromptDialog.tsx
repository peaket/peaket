'use client';
// SCR-010 세션·홀드 연장 안내 대화상자. 세션 또는 홀드 남은 시간이 2분 이하가 되면 한 번 띄운다.
import { useRef } from 'react';
import { Dialog } from '@peaket/ds/Dialog';

export function ExtendPromptDialog({ onClose, onExtend }: { onClose(): void; onExtend(): void }) {
  const extendRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      layout="auto"
      icon="clock"
      iconTone="warning"
      title="시간을 연장하시겠어요?"
      description="남은 시간이 2분 이하입니다. 1회에 한해 예매 세션과 좌석 홀드 시간을 3분 늘릴 수 있습니다."
      initialFocus={extendRef}
      actions={
        <>
          <button className="btn btn-outline btn-lg max-md:w-full" type="button" onClick={onClose}>
            괜찮아요
          </button>
          <button ref={extendRef} className="btn btn-primary btn-lg max-md:w-full" type="button" onClick={onExtend}>
            연장하기
          </button>
        </>
      }
    />
  );
}
