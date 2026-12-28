// SCR-071 소명·이의 판단. 이유는 꼭 적는다: 이의의 이유는 고객에게 그대로 보이고(POL-046 ⑦), 소명의 이유는 사건 기록에 남는다.
import { useId, useState, type FormEvent } from 'react';
import { toast } from '@peaket/ds/Toast';
import { Overlay } from '@/shared/ui/Overlay';
import type { CaseMember, Verdict } from '../model/investigation-case';
import type { PatchCase } from '../model/use-case-patch';

export type JudgementKind = 'appeal' | 'objection';

export interface JudgementDialogProps {
  kind: JudgementKind;
  member: CaseMember;
  verdict: Verdict;
  /** 이 계정이 낸 글을 화면이 보이지 못했다 */
  isUnread: boolean;
  isBusy: boolean;
  patch: PatchCase;
  onClose(): void;
}

const REASON_MAX = 1000;
const TEXTS: Readonly<Record<JudgementKind, Record<Verdict, { title: string; effect: string; submit: string }>>> = {
  appeal: {
    ACCEPTED: { title: '소명 인정', effect: '이 계정의 양도 잠금이 바로 풀리고 조치 대상에서 빠집니다. 모든 계정이 인정되면 사건이 정상 종료됩니다', submit: '소명을 인정합니다' },
    REJECTED: { title: '소명 불인정', effect: '이 계정을 표 취소나 이용 제한의 대상으로 고를 수 있게 됩니다. 조치는 다른 승인자가 확인해야 실행됩니다', submit: '소명을 인정하지 않습니다' },
  },
  objection: {
    ACCEPTED: { title: '이의 인정', effect: '이용 제한이 걸려 있으면 풀기 승인을 요청하고, 취소한 표는 우선 구매나 보상으로 되돌립니다', submit: '이의를 인정합니다' },
    REJECTED: { title: '이의 기각', effect: '조치를 그대로 두고 결과를 고객에게 알립니다', submit: '이의를 기각합니다' },
  },
};
const HINTS: Readonly<Record<JudgementKind, string>> = {
  appeal: '사건 기록에 남습니다. 고객에게는 보이지 않습니다',
  objection: '적은 글이 고객에게 그대로 보입니다. 다른 계정·점수·근거 신호를 적지 마세요',
};

export function JudgementDialog({ kind, member, verdict, isUnread, isBusy, patch, onClose }: JudgementDialogProps) {
  const id = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const text = TEXTS[kind][verdict];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim() === '') return setError(kind === 'objection' ? '고객에게 보일 이유를 적어 주세요' : '판단한 이유를 적어 주세요');
    setError('');
    const decision = { accountId: member.accountId, decision: verdict, reason: reason.trim() };
    const result = await patch(kind === 'appeal' ? { appealDecisions: [decision] } : { objectionDecisions: [decision] });
    if (!result.isDone) return setError(result.message);
    onClose();
    toast.success(`${member.label} · ${text.title}으로 저장했습니다`);
  };

  return (
    <Overlay onClose={() => (isBusy ? undefined : onClose())}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`} style={{ maxWidth: 480 }} onSubmit={(e) => void submit(e)}>
        <h2 className="dialog-title" id={`${id}-t`}>{member.label} · {text.title}</h2>
        <p className="t-sm" id={`${id}-d`}>{text.effect}</p>
        {isUnread ? <p className="banner banner-warning" role="note">이 계정이 낸 글을 읽지 못한 상태입니다. 글을 확인한 뒤 판단하기를 권합니다</p> : null}
        <div className="field">
          <label className="label" htmlFor={`${id}-r`}>{kind === 'objection' ? '고객에게 보일 이유(필수)' : '판단 이유(필수)'}</label>
          <textarea className="textarea" id={`${id}-r`} maxLength={REASON_MAX} aria-describedby={`${id}-h`} value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="hint" id={`${id}-h`}>{HINTS[kind]}</span>
        </div>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button className="btn btn-outline" type="button" disabled={isBusy} onClick={onClose}>판단하지 않고 닫기</button>
          <button className="btn btn-primary" type="submit" disabled={isBusy}>{isBusy ? '보내는 중…' : text.submit}</button>
        </div>
      </form>
    </Overlay>
  );
}
