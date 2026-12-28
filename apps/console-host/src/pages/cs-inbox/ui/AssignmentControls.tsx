// SCR-045 배정과 진행 중. 맡은 사람이 있는 건을 바꾸는 것은 cs_lead다(cs_agent는 아무도 맡지 않은 건만 자기에게 맡고 자기 배정만 푼다, ADR-0364 결정 5).
import { useState } from 'react';
import type { CaseView } from '../model/live';
import type { CasePatch } from '../model/use-case-update';

interface AssignmentControlsProps {
  c: CaseView;
  role: string;
  myId: string;
  mine: boolean;
  busy: boolean;
  /** [진행 중]을 둘지. 처리 메모로 진행 중이 되는 건에는 두지 않는다 */
  canStart?: boolean;
  onPatch(body: CasePatch, done: string): void;
}

export function AssignmentControls({ c, role, myId, mine, busy, canStart = true, onPatch }: AssignmentControlsProps) {
  const [assignTo, setAssignTo] = useState('');
  const lead = role === 'cs_lead';
  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {!mine && (c.assignee === null || lead) ? (
          <button className="btn btn-outline" type="button" disabled={busy || !myId} onClick={() => onPatch({ assignee: myId }, '나에게 배정했습니다')}>
            나에게 배정
          </button>
        ) : null}
        {mine || (lead && c.assignee !== null) ? (
          <button className="btn btn-outline" type="button" disabled={busy} onClick={() => onPatch({ assignee: null }, '배정을 풀었습니다')}>
            배정 풀기
          </button>
        ) : null}
        {canStart && c.status === 'OPEN' ? (
          <button className="btn btn-outline" type="button" disabled={busy} onClick={() => onPatch({ status: 'IN_PROGRESS' }, '진행 중으로 바꿨습니다')}>
            진행 중
          </button>
        ) : null}
      </div>
      {lead ? (
        <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 0' }}>
            <span className="label">다른 담당자에게 맡기기(맡길 사람의 계정 번호)</span>
            <input className="input mono" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} autoComplete="off" spellCheck={false} />
          </label>
          <button className="btn btn-outline" type="button" disabled={busy || assignTo.trim() === ''} onClick={() => onPatch({ assignee: assignTo.trim() }, '담당자를 맡겼습니다')}>
            맡기기
          </button>
        </div>
      ) : null}
    </>
  );
}
