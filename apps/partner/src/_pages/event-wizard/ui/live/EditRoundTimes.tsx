'use client';
// 등록 정보 고치기의 회차 시각(ADR-0507 결정 4, openapi PATCH /v1/partner/events/{eventId}). 회차마다 따로 저장한다.
// 고치기 시작하면 그때 읽은 회차(시각과 판)를 붙들고 바뀐 칸만 보낸다. 그사이 다른 회차를 저장해 새로 읽어도 남이 고친 칸을 옛 값으로 되돌리지 않는다.
// 이미 정해진 시각이라 등록 화면과 달리 다른 칸을 자동으로 바꾸지 않는다.
import { useEffect, useRef, useState } from 'react';
import { updatePartnerEvent, type PartnerHomeEvent } from '@/shared/api/partner-live';
import { isAnswerLost } from '@/shared/api/problem';
import { routes } from '@/shared/config/routes';
import { roundRowsOf, type EditRoundRow } from '../../model/edit-live';
import { changedTimes, roundDraftOf, roundLock, roundPatch, roundSaveProblemOf, validateRoundEdit, type RoundSaveProblem } from '../../model/edit-rounds';
import { warningText, type RoundDraft } from '../../model/form';
import type { RoundTimeField } from '../../model/round-times';
import { FieldMessage } from './fields';
import { RoundTimeFields } from './RoundTimeFields';

export interface EditRoundTimesProps {
  events: readonly PartnerHomeEvent[];
  /** 서버에 저장된 러닝타임. 폼에 적던 값이 아니다 */
  runningMinutes: number | null;
  /** 판매 승인 이력이 있는 공연인가 */
  approved: boolean;
  /** 서버 값이 바뀌었거나 바뀐 것을 알았다. 공연 상세를 새로 읽는다 */
  onSaved: () => void;
}

export function EditRoundTimes({ events, runningMinutes, approved, onSaved }: EditRoundTimesProps) {
  const rows = roundRowsOf({ events: [...events] });
  return (
    <section className="card pad-lg col" style={{ gap: 16 }} aria-labelledby="h-rounds">
      <div className="section-title">
        <h2 id="h-rounds">회차</h2>
        <span className="t-xs muted">{events.length}개 · 시각은 모두 한국 시각(KST)입니다</span>
      </div>
      {events.length === 0 ? <p className="t-sm muted">등록된 회차가 없습니다.</p> : null}
      {approved ? (
        <div className="banner banner-info" role="note">
          <i className="ic ic-lock" aria-hidden="true" />
          <div className="banner-body">판매 승인 기록이 있는 공연은 이 화면에서 회차 시각을 고칠 수 없습니다. 연기나 취소는 회차 취소 화면에서 요청합니다</div>
        </div>
      ) : null}
      {events.map((event, i) => {
        const lock = roundLock(event, approved);
        const row = rows[i]!;
        return lock ? <LockedRound key={event.eventId} no={i + 1} row={row} cancelled={lock === 'CANCELLED'} /> : <EditRound key={event.eventId} no={i + 1} event={event} row={row} runningMinutes={runningMinutes} onSaved={onSaved} />;
      })}
    </section>
  );
}

const BOX_STYLE = { gap: 14, padding: 16, border: '1px solid var(--border)', borderRadius: 'var(--r-lg)' } as const;

function RoundHead({ id, no, row }: { id: string; no: number; row: EditRoundRow }) {
  return (
    <div className="row between wrap" style={{ gap: 8 }}>
      <strong className="t-md" id={id}>
        {no}회차
      </strong>
      <span className="row wrap" style={{ gap: 6 }}>
        <span className="t-xs muted">
          로비 {row.lobbyText} · 1인 한도 {row.limitText} · 판매율 {row.rateText}
        </span>
        {row.pending ? <span className="badge badge-warning">재승인 대기</span> : null}
        <span className="badge">{row.statusText}</span>
        <span className="badge">{row.saleText}</span>
      </span>
    </div>
  );
}

function LockedRound({ no, row, cancelled }: { no: number; row: EditRoundRow; cancelled: boolean }) {
  const headId = `e-r${no}-t`;
  return (
    <div className="col" role="group" aria-labelledby={headId} style={BOX_STYLE}>
      <RoundHead id={headId} no={no} row={row} />
      {cancelled ? <p className="t-sm muted">취소된 회차라 시각을 고칠 수 없습니다</p> : null}
      <dl className="kv">
        <dt>공연 시작</dt>
        <dd>{row.startsText}</dd>
        <dt>공연 종료 예정</dt>
        <dd>{row.endsText}</dd>
        <dt>입장 시작</dt>
        <dd>{row.doorsText}</dd>
        <dt>오픈 시각</dt>
        <dd>{row.openText}</dd>
      </dl>
    </div>
  );
}

/** 고치는 중인 회차: 고치기 시작할 때 읽은 값과 지금 칸의 값 */
interface Editing {
  base: PartnerHomeEvent;
  draft: RoundDraft;
}

/** 저장한 결과를 담은 회차. 새로 읽기 전에도 저장한 값과 새 판을 보인다 */
function savedEvent(base: PartnerHomeEvent, patch: ReturnType<typeof roundPatch>, version: number): PartnerHomeEvent {
  return { ...base, ...patch, version };
}

function EditRound({ no, event, row, runningMinutes, onSaved }: { no: number; event: PartnerHomeEvent; row: EditRoundRow; runningMinutes: number | null; onSaved: () => void }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saved, setSaved] = useState<PartnerHomeEvent | null>(null);
  /** 저장을 눌러 본 뒤에만 규칙 오류를 보인다 */
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<RoundSaveProblem | null>(null);
  /** 저장한 뒤의 알림(저장됨과 간격 경고) */
  const [done, setDone] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  /** 같은 틱에 두 번 눌러도 한 번만 보낸다 */
  const inFlight = useRef(false);
  /** 저장의 답을 잃은 적이 있는가. 새 판을 받을 때까지 기억한다 */
  const wasLost = useRef(false);

  const latest = saved && saved.version > event.version ? saved : event;
  const base = editing?.base ?? latest;
  const before = roundDraftOf(base);
  const now = editing?.draft ?? before;
  const dirty = changedTimes(before, now).length > 0;
  const issuesNow = () => validateRoundEdit(before, now, runningMinutes === null ? '' : String(runningMinutes), Date.now());
  const issues = tried ? issuesNow() : [];

  const headId = `e-r${no}-t`;
  const idOf = (field: RoundTimeField) => `e-r${no}-${field}`;
  const errorOf = (field: RoundTimeField) => issues.find((x) => x.field === field)?.message ?? (problem?.field === field ? problem.text : undefined);
  /** 거절된 칸. 저장하는 동안 칸이 잠겨 초점을 받지 못하므로 풀린 뒤에 옮긴다 */
  const rejected = problem?.field ? idOf(problem.field) : undefined;
  useEffect(() => {
    if (!busy && rejected) document.getElementById(rejected)?.focus();
  }, [busy, rejected]);

  function change(field: RoundTimeField, value: string) {
    const draft = { ...now, [field]: value };
    setEditing(changedTimes(before, draft).length > 0 ? { base, draft } : null);
    setProblem(null);
    setDone([]);
  }

  /** 적던 값을 놓고 서버 값으로 돌아간다 */
  function discard() {
    setEditing(null);
    setTried(false);
    setProblem(null);
  }

  async function save() {
    if (inFlight.current || !dirty) return;
    setTried(true);
    setProblem(null);
    const first = issuesNow()[0];
    if (first) {
      document.getElementById(idOf(first.field))?.focus();
      return;
    }
    const patch = roundPatch(before, now);
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await updatePartnerEvent(event.eventId, patch, base.version);
      wasLost.current = false;
      setSaved(savedEvent(base, patch, result.version));
      discard();
      setDone([`${no}회차 시각을 저장했습니다`, ...result.warnings.map(warningText)]);
      onSaved();
    } catch (e: unknown) {
      setProblem(roundSaveProblemOf(e, wasLost.current));
      if (isAnswerLost(e)) wasLost.current = true;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="col" role="group" aria-labelledby={headId} style={BOX_STYLE}>
      <RoundHead id={headId} no={no} row={row} />
      <RoundTimeFields idOf={idOf} times={now} errorOf={errorOf} disabled={busy} onChange={change} />
      {problem && problem.field === null ? (
        <div className="row wrap" style={{ gap: 8 }} role="alert">
          <FieldMessage id={headId} error={problem.text} />
          {problem.login ? (
            <a className="btn btn-outline btn-sm" href={`${routes.login()}?next=${encodeURIComponent(window.location.pathname)}`}>
              로그인하기
            </a>
          ) : null}
          {problem.reload ? (
            <button
              className="btn btn-outline btn-sm"
              type="button"
              onClick={() => {
                discard();
                wasLost.current = false;
                onSaved();
              }}
            >
              다시 불러오기
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="row between wrap" style={{ gap: 8 }}>
        <div className="col t-sm" role="status" style={{ gap: 4 }}>
          {done.map((text) => (
            <span key={text}>{text}</span>
          ))}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-ghost btn-sm" type="button" disabled={!dirty || busy} onClick={discard}>
            {no}회차 되돌리기
          </button>
          <button className="btn btn-secondary btn-sm" type="button" disabled={!dirty || busy} aria-busy={busy || undefined} onClick={() => void save()}>
            {no}회차 시각 저장
          </button>
        </div>
      </div>
    </div>
  );
}
