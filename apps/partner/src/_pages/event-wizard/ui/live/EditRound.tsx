'use client';
// 등록 정보 고치기의 회차 하나(openapi PATCH·DELETE /v1/partner/events/{eventId}, ADR-0507 결정 4, ADR-0696). 회차마다 따로 저장한다.
// 고치기 시작하면 그때 읽은 회차(값과 판)를 붙들고 바뀐 칸만 보낸다. 그사이 다른 회차를 저장해 새로 읽어도 남이 고친 칸을 옛 값으로 되돌리지 않는다.
// 이미 정해진 시각이라 등록 화면과 달리 다른 칸을 자동으로 바꾸지 않는다.
import { useEffect, useRef, useState } from 'react';
import { updatePartnerEvent, type PartnerEventUpdateBody, type PartnerHomeEvent } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { ConfirmDialog } from '@/shared/ui/ConfirmDialog';
import type { EditRoundRow } from '../../model/edit-live';
import { changedRoundFields, lockedFields, roundDraftOf, roundPatch, roundSaveProblemOf, validateRoundEdit, type RoundEditDraft, type RoundEditField, type RoundSaveProblem } from '../../model/edit-rounds';
import { warningText } from '../../model/form';
import { DeleteRound } from './DeleteRound';
import { ROUND_BOX_STYLE, RoundHead, RoundProblem } from './round-parts';
import { RoundSettingFields } from './RoundSettingFields';
import { RoundTimeFields } from './RoundTimeFields';

export interface EditRoundProps {
  no: number;
  event: PartnerHomeEvent;
  row: EditRoundRow;
  runningMinutes: number | null;
  hasApprovalHistory: boolean;
  /** 저장하면 승인된 공연이 재승인 대기로 바뀌는가. 그때만 저장하기 전에 묻는다 */
  startsReapproval: boolean;
  canDelete: boolean;
  onSaved: () => void;
}

/** 고치는 중인 회차: 고치기 시작할 때 읽은 값과 지금 칸의 값 */
interface Editing {
  base: PartnerHomeEvent;
  draft: RoundEditDraft;
}

/** 저장한 결과를 담은 회차. 새로 읽기 전에도 저장한 값과 새 판을 보인다 */
function savedEvent(base: PartnerHomeEvent, patch: PartnerEventUpdateBody, saved: { version: number; pending: boolean }): PartnerHomeEvent {
  if (saved.pending) return { ...base, pendingChange: { ...base.pendingChange, ...patch }, version: saved.version };
  return { ...base, ...patch, version: saved.version };
}

export function EditRound({ no, event, row, runningMinutes, hasApprovalHistory, startsReapproval, canDelete, onSaved }: EditRoundProps) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saved, setSaved] = useState<PartnerHomeEvent | null>(null);
  /** 저장을 눌러 본 뒤에만 규칙 오류를 보인다 */
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<RoundSaveProblem | null>(null);
  /** 저장한 뒤의 알림(저장됨과 간격 경고) */
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [isConfirming, setIsConfirming] = useState(false);
  /** 같은 틱에 두 번 눌러도 한 번만 보낸다 */
  const inFlight = useRef(false);
  /** 저장의 답을 잃은 적이 있는가. 새 판을 받을 때까지 기억한다 */
  const wasLost = useRef(false);

  const latest = saved && saved.version > event.version ? saved : event;
  const base = editing?.base ?? latest;
  const before = roundDraftOf(base);
  const now = editing?.draft ?? before;
  const dirty = changedRoundFields(before, now).length > 0;
  const locked = lockedFields(event, hasApprovalHistory, Date.now());
  const issuesNow = () => validateRoundEdit(before, now, runningMinutes === null ? '' : String(runningMinutes), Date.now());
  const issues = tried ? issuesNow() : [];

  const headId = `e-r${no}-t`;
  const idOf = (field: RoundEditField) => `e-r${no}-${field}`;
  const errorOf = (field: RoundEditField) => issues.find((x) => x.field === field)?.message ?? (problem?.field === field ? problem.text : undefined);
  /** 거절된 칸. 저장하는 동안 칸이 잠겨 초점을 받지 못하므로 풀린 뒤에 옮긴다 */
  const rejected = problem?.field ? idOf(problem.field) : undefined;
  useEffect(() => {
    if (!busy && rejected) document.getElementById(rejected)?.focus();
  }, [busy, rejected]);

  function change(patch: Partial<RoundEditDraft>) {
    const draft = { ...now, ...patch };
    setEditing(changedRoundFields(before, draft).length > 0 ? { base, draft } : null);
    setProblem(null);
    setDone([]);
  }

  /** 적던 값을 놓고 서버 값으로 돌아간다 */
  function discard() {
    setEditing(null);
    setTried(false);
    setProblem(null);
  }

  /** 규칙에 어긋난 칸이 있으면 그 칸으로 가고, 없으면 묻거나 보낸다 */
  function requestSave() {
    if (inFlight.current || !dirty) return;
    setTried(true);
    setProblem(null);
    const first = issuesNow()[0];
    if (first) {
      document.getElementById(idOf(first.field))?.focus();
      return;
    }
    if (startsReapproval) setIsConfirming(true);
    else void save();
  }

  async function save() {
    if (inFlight.current) return;
    const patch = roundPatch(before, now);
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await updatePartnerEvent(event.eventId, patch, base.version);
      wasLost.current = false;
      setSaved(savedEvent(base, patch, result));
      discard();
      setDone([result.pending ? `${no}회차의 고친 내용을 저장했습니다. 판매 승인을 받으면 공개됩니다` : `${no}회차를 저장했습니다`, ...result.warnings.map(warningText)]);
      onSaved();
    } catch (e: unknown) {
      setProblem(roundSaveProblemOf(e, wasLost.current));
      if (isAnswerLost(e)) wasLost.current = true;
    } finally {
      inFlight.current = false;
      setBusy(false);
      setIsConfirming(false);
    }
  }

  function reread() {
    discard();
    wasLost.current = false;
    onSaved();
  }

  return (
    <div className="col" role="group" aria-labelledby={headId} style={ROUND_BOX_STYLE}>
      <RoundHead id={headId} no={no} row={row} />
      {event.pendingChange ? <p className="t-sm muted">칸에는 승인을 기다리는 값이 들어 있습니다. 팬에게는 승인될 때까지 지금 공개된 값이 보입니다</p> : null}
      {locked.length > 0 ? <p className="t-sm muted">오픈한 회차라 오픈 시각, 공연 시작, 대기열 정렬, 좌석 배정은 바꿀 수 없습니다</p> : null}
      <RoundTimeFields idOf={idOf} times={now} errorOf={errorOf} locked={locked} disabled={busy} onChange={(field, value) => change({ [field]: value })} />
      <RoundSettingFields idOf={idOf} draft={now} errorOf={errorOf} locked={locked} disabled={busy} onChange={change} />
      {problem && problem.field === null ? <RoundProblem id={headId} problem={problem} onReload={reread} /> : null}
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col t-sm" role="status" style={{ gap: 4 }}>
          {done.map((text) => (
            <span key={text}>{text}</span>
          ))}
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          {canDelete ? <DeleteRound no={no} eventId={event.eventId} disabled={busy} onDeleted={onSaved} /> : null}
          <button className="btn btn-ghost btn-sm" type="button" disabled={!dirty || busy} onClick={discard}>
            {no}회차 되돌리기
          </button>
          <button className="btn btn-secondary btn-sm" type="button" disabled={!dirty || busy} aria-busy={busy || undefined} onClick={requestSave}>
            {no}회차 저장
          </button>
        </div>
      </div>
      {isConfirming ? <ReapprovalConfirm isBusy={busy} onConfirm={() => void save()} onCancel={() => setIsConfirming(false)} /> : null}
    </div>
  );
}

/** 승인된 공연의 회차를 바꾸기 전에 묻는다(d5 §6.4 '승인 뒤 중요 항목 변경') */
export function ReapprovalConfirm({ isBusy, onConfirm, onCancel }: { isBusy: boolean; onConfirm: () => void; onCancel: () => void }) {
  return (
    <ConfirmDialog title="판매 승인을 다시 받습니다" tone="primary" cancelLabel="더 고치기" confirmLabel="변경을 저장하고 판매 승인 요청" isBusy={isBusy} onConfirm={onConfirm} onCancel={onCancel}>
      <p>다시 판매 승인을 받아야 하고, 오픈 전이면 오픈 예약이 멈춥니다. 공개 중인 내용과 판매는 승인될 때까지 그대로입니다.</p>
    </ConfirmDialog>
  );
}
