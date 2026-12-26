import { type KeyboardEvent, useEffect, useRef } from 'react';
import type { DecisionDialog } from '../model/use-appeal-decision';

interface DecisionConfirmProps {
  dialog: DecisionDialog;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
  onReload(): void;
}

/** 이의 결정 확인 대화상자(d5 §7.6 '이의 결정 확인'). 처음 초점은 [취소], Esc는 취소다 */
export function DecisionConfirm(p: DecisionConfirmProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  const accept = p.dialog.outcome === 'ACCEPTED';
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      p.onCancel();
    }
  };
  return (
    <div className="widget" role="dialog" aria-modal="true" aria-labelledby="h-decision" aria-describedby="d-decision" onKeyDown={onKeyDown}>
      <div className="widget-body col" style={{ gap: 10 }}>
        <h3 className="t-sm fw-b" id="h-decision">
          {accept ? '이의 인정' : '이의 기각'}
        </h3>
        <p className="t-sm" id="d-decision">
          {accept ? '이의를 인정할까요? 대기 순번이 돌아가고 사람 라벨이 남습니다. 판정 근거가 차단 기기 목록이면 그 기기를 목록에서 지웁니다' : '이의를 기각할까요? 이 대기 참여가 끝납니다. 계정 제재는 아닙니다'}
        </p>
        {p.dialog.pending ? (
          <div className="banner banner-warning" role="alert">
            <div className="banner-body">
              {p.dialog.pending}{' '}
              <button className="btn btn-outline btn-sm" type="button" onClick={p.onReload}>
                다시 불러오기
              </button>
            </div>
          </div>
        ) : null}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" type="button" disabled={p.busy} onClick={p.onConfirm}>
            {accept ? '인정' : '기각'}
          </button>
          <button className="btn btn-outline" type="button" ref={cancelRef} onClick={p.onCancel}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
