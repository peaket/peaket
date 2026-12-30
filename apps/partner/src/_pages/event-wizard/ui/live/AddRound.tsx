'use client';
// 등록한 공연에 회차 더하기(openapi POST /v1/partner/productions/{productionId}/events, ADR-0093, ADR-0696).
// 시각만 새로 적고 나머지 설정은 앞 회차를 따른다. 답을 잃고 다시 보내도 같은 멱등 키라 회차가 둘이 되지 않는다.
import { useState } from 'react';
import { createPartnerProductionEvent, type PartnerHomeEvent } from '@/shared/api/partner-live';
import { useAttemptKeys } from '@/shared/lib/use-attempt-keys';
import { useSending } from '@/shared/lib/use-sending';
import { addedRoundDraft, roundCreateBody, roundSaveProblemOf, validateAddedRound, type RoundEditDraft, type RoundEditField, type RoundSaveProblem } from '../../model/edit-rounds';
import { warningText } from '../../model/form';
import { fillRoundTimes, nextTimeBasis, type RoundTimeField } from '../../model/round-times';
import { ReapprovalConfirm } from './EditRound';
import { ROUND_BOX_STYLE, RoundProblem } from './round-parts';
import { RoundSettingFields } from './RoundSettingFields';
import { RoundTimeFields } from './RoundTimeFields';

export interface AddRoundProps {
  productionId: string;
  /** 설정을 따라 쓸 앞 회차 */
  like: PartnerHomeEvent | undefined;
  runningMinutes: number | null;
  /** 더하면 승인된 공연이 재승인 대기로 바뀌는가 */
  startsReapproval: boolean;
  onAdded: (messages: string[]) => void;
  onCancel: () => void;
}

const HEAD_ID = 'e-add-t';
const idOf = (field: RoundEditField) => `e-add-${field}`;

export function AddRound({ productionId, like, runningMinutes, startsReapproval, onAdded, onCancel }: AddRoundProps) {
  const running = runningMinutes === null ? '' : String(runningMinutes);
  const [draft, setDraft] = useState(() => addedRoundDraft(like));
  const [basis, setBasis] = useState({ startsAt: '', runningMinutes: running });
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<RoundSaveProblem | null>(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const { isSending, send } = useSending();
  const keys = useAttemptKeys();

  const issuesNow = () => validateAddedRound(draft, running, Date.now());
  const issues = tried ? issuesNow() : [];
  const errorOf = (field: RoundEditField) => issues.find((x) => x.field === field)?.message ?? (problem?.field === field ? problem.text : undefined);

  function change(patch: Partial<RoundEditDraft>) {
    setDraft((d) => ({ ...d, ...patch }));
    setProblem(null);
  }

  /** 공연 시작을 넣으면 비어 있는 종료 예정과 입장 시작을 등록 화면처럼 채운다 */
  function changeTime(field: RoundTimeField, value: string) {
    if (field !== 'startsAt') return change({ [field]: value });
    const { endsAt, entryOpensAt } = fillRoundTimes({ ...draft, startsAt: value }, basis, running);
    setBasis((b) => nextTimeBasis(b, value, running));
    change({ startsAt: value, endsAt, entryOpensAt });
  }

  function requestAdd() {
    setTried(true);
    setProblem(null);
    const first = issuesNow()[0];
    if (first) document.getElementById(idOf(first.field))?.focus();
    else if (startsReapproval) setIsConfirming(true);
    else void send(add);
  }

  async function add() {
    const body = roundCreateBody(draft);
    try {
      const { warnings = [] } = await keys.send('round', JSON.stringify(body), (key) => createPartnerProductionEvent(productionId, body, key));
      onAdded(['회차를 더했습니다', ...warnings.map(warningText)]);
    } catch (e: unknown) {
      setProblem(roundSaveProblemOf(e));
      setIsConfirming(false);
    }
  }

  return (
    <div className="col" role="group" aria-labelledby={HEAD_ID} style={ROUND_BOX_STYLE}>
      <strong className="t-md" id={HEAD_ID}>
        새 회차
      </strong>
      <p className="hint">같은 공연장과 좌석맵으로 더합니다. 시각이 아닌 칸은 앞 회차의 값을 옮겨 두었습니다</p>
      <RoundTimeFields idOf={idOf} times={draft} errorOf={errorOf} disabled={isSending} onChange={changeTime} />
      <RoundSettingFields idOf={idOf} draft={draft} errorOf={errorOf} disabled={isSending} onChange={change} />
      <label className="check-row" style={{ alignItems: 'center', minHeight: 40, fontSize: 14 }}>
        <input className="sw" type="checkbox" role="switch" checked={draft.reentryAllowed} disabled={isSending} onChange={(e) => change({ reentryAllowed: e.target.checked })} />
        재입장 허용
      </label>
      {problem && problem.field === null ? <RoundProblem id={HEAD_ID} problem={problem} onReload={() => onAdded([])} /> : null}
      <div className="row wrap" style={{ gap: 8, justifyContent: 'flex-end' }}>
        <button className="btn btn-ghost btn-sm" type="button" disabled={isSending} onClick={onCancel}>
          더하지 않기
        </button>
        <button className="btn btn-primary btn-sm" type="button" disabled={isSending} aria-busy={isSending || undefined} onClick={requestAdd}>
          새 회차 저장
        </button>
      </div>
      {isConfirming ? <ReapprovalConfirm isBusy={isSending} onConfirm={() => void send(add)} onCancel={() => setIsConfirming(false)} /> : null}
    </div>
  );
}
