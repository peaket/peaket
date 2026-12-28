// SCR-071 묶음에서 계정 빼기·더하기(forensic-replay §6.7.4 C14). 이유는 필수이고 사건 기록에 남는다.
import { useId, useState, type FormEvent } from 'react';
import { toast } from '@peaket/ds/Toast';
import { Overlay } from '@/shared/ui/Overlay';
import type { PatchCase } from '../model/use-case-patch';

export interface MemberChange {
  kind: 'add' | 'remove';
  accountId: string;
  /** 화면에 보이는 계정 이름 */
  label: string;
}

export interface MemberChangeDialogProps {
  change: MemberChange;
  isBusy: boolean;
  patch: PatchCase;
  /** 바꾼 뒤 그래프의 묶음 안팎을 다시 읽는다 */
  onChanged(): Promise<unknown>;
  onClose(): void;
}

const TEXTS = {
  add: { title: '묶음에 계정 더하기', reason: '더할 이유(필수)', note: '사건 기록에 남습니다. 더한 계정에는 따로 소명을 요청해야 합니다', submit: '이유를 남기고 묶음에 더합니다', done: '계정을 묶음에 더했습니다' },
  remove: { title: '묶음에서 계정 빼기', reason: '뺄 이유(필수)', note: '사건 기록에 남습니다. 뺀 계정에 걸린 양도 잠금은 바로 풀립니다. 남은 계정이 없으면 사건이 정상 종료됩니다', submit: '이유를 남기고 묶음에서 뺍니다', done: '계정을 묶음에서 뺐습니다' },
} as const;

export function MemberChangeDialog({ change, isBusy, patch, onChanged, onClose }: MemberChangeDialogProps) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const text = TEXTS[change.kind];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim() === '') return setError('이유를 적어 주세요');
    setError('');
    const item = { accountId: change.accountId, reason: reason.trim() };
    const result = await patch(change.kind === 'add' ? { addMembers: [item] } : { removeMembers: [item] });
    if (!result.isDone) return setError(result.message);
    onClose();
    toast.success(text.done);
    await onChanged();
  };

  return (
    <Overlay onClose={() => (isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 460 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>{text.title}</h2>
        <p className="t-sm fw-b">{change.label}</p>
        <label className="field">
          <span className="label">{text.reason}</span>
          <textarea className="textarea" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <p className="t-sm" id={`${id}-d`}>{text.note}</p>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={isBusy} onClick={onClose}>닫기</button>
          <button className={change.kind === 'remove' ? 'btn btn-danger' : 'btn btn-primary'} type="submit" disabled={isBusy}>{isBusy ? '보내는 중…' : text.submit}</button>
        </div>
      </form>
    </Overlay>
  );
}
