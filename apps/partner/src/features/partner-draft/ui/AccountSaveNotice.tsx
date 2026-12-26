'use client';
// [임시저장]의 결과와 사람이 고를 일(ADR-0607 결정 4). 성공은 상태 글(accountSaveText)이 말하고, 여기서는 막힌 것만 보인다.
import type { ReactNode } from 'react';
import { savedAtText } from '../lib/saved-at.ts';
import type { AccountSaveState } from '../model/account-save.ts';

interface AccountSaveNoticeProps {
  state: AccountSaveState;
  /** 다른 곳에서 저장한 내용을 연다. 이 브라우저의 변경은 버린다 */
  onOpenTheirs: () => void;
  onOverwrite: () => void;
  /** 다른 곳에서 지운 초안을 다시 만든다 */
  onRecreate: () => void;
  /** 이 내용을 새 초안으로 저장한다. 공연마다 하나인 좌석맵 초안에는 없다 */
  onSaveAsNew?: () => void;
}

function Notice({ tone, text, children }: { tone: 'warning' | 'danger'; text: string; children?: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role="alert" style={{ flexWrap: 'wrap' }}>
      <div className="banner-body" style={{ flex: '1 1 300px' }}>
        {text}
      </div>
      {children}
    </div>
  );
}

const Action = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <button className="btn btn-outline btn-sm" type="button" onClick={onClick}>
    {label}
  </button>
);

export function AccountSaveNotice({ state, onOpenTheirs, onOverwrite, onRecreate, onSaveAsNew }: AccountSaveNoticeProps) {
  if (state.status === 'failed') return <Notice tone="danger" text={state.message} />;
  if (state.status === 'gone') {
    return (
      <Notice tone="warning" text="다른 곳에서 이 임시저장을 지웠습니다. 지금 내용은 이 브라우저에만 있습니다.">
        <Action label="새 초안으로 저장" onClick={onRecreate} />
      </Notice>
    );
  }
  if (state.status !== 'conflict') return null;
  return (
    <Notice tone="warning" text={`다른 곳에서 ${savedAtText(state.updatedAt)}에 먼저 임시저장했습니다. 지금 내용은 아직 계정에 저장하지 않았습니다.`}>
      <Action label="그 내용 열기" onClick={onOpenTheirs} />
      {onSaveAsNew ? <Action label="새 초안으로 저장" onClick={onSaveAsNew} /> : null}
      <Action label="덮어쓰기" onClick={onOverwrite} />
    </Notice>
  );
}
