'use client';
// SCR-024 규칙 목록 아래의 저장 줄: 저장하지 않은 변경, [판매 정책 저장], 저장 결과와 실패의 까닭.
import { useState } from 'react';
import { Button } from '@peaket/ds/Button';
import { problemMessage } from '@/shared/api/problem';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import type { PolicyRules } from '../../model/use-policy-rules';

const STATUS_ID = 'policy-save-status';

export interface SaveBarProps {
  rules: PolicyRules;
  /** 저장할 수 없는 까닭이 적힌 곳. 이 줄의 글이면 text도 준다 */
  block: { id: string; text?: string } | null;
  /** 서버의 규칙으로 바꾼 뒤 */
  onReread: () => void;
}

export function SaveBar({ rules, block, onReread }: SaveBarProps) {
  const { outcome, work, hasChanges } = rules;
  const [isAskingReread, setIsAskingReread] = useState(false);
  const isIdle = work === 'idle';

  async function reread() {
    setIsAskingReread(false);
    if (await rules.reread()) onReread();
  }

  return (
    <div className="col max-md:hidden" style={{ gap: 8, padding: '12px 16px 16px' }}>
      <p className="t-sm" id={STATUS_ID} role="status">
        {hasChanges ? '저장하지 않은 변경이 있습니다. 저장해야 서버에 갑니다' : outcome.kind === 'saved' ? '저장했습니다' : '바뀐 것이 없습니다'}
      </p>
      {block?.text ? (
        <p className="t-sm tx-warning" id={block.id}>
          {block.text}
        </p>
      ) : null}
      {outcome.kind === 'failed' ? (
        <div className="banner banner-danger" role="alert">
          <i className="ic ic-alert-circle" aria-hidden="true" />
          <div className="banner-body col" style={{ gap: 8, alignItems: 'flex-start' }}>
            {outcome.lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
            {rules.rereadError === null ? null : <span>판매 정책을 다시 불러오지 못했습니다. {problemMessage(rules.rereadError, '잠시 뒤 다시 눌러 주세요.')}</span>}
            {outcome.isConflict ? (
              <Button variant="outline" size="sm" loading={work === 'rereading'} disabled={!isIdle} onClick={() => setIsAskingReread(true)}>
                다시 불러오기
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <Button
        style={{ alignSelf: 'flex-start' }}
        size="sm"
        loading={work === 'saving'}
        disabled={!isIdle}
        disabledReasonId={block?.id ?? (hasChanges ? undefined : STATUS_ID)}
        onClick={() => void rules.save()}
      >
        판매 정책 저장
      </Button>
      {isAskingReread ? (
        <ConfirmDialog title="저장하지 않은 규칙을 버릴까요?" confirmLabel="버리고 다시 불러오기" onCancel={() => setIsAskingReread(false)} onConfirm={() => void reread()}>
          <p>서버의 판매 정책을 다시 불러옵니다. 저장하지 않은 규칙은 사라지고, 고치던 규칙이 있으면 폼에 적은 값도 사라집니다.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
