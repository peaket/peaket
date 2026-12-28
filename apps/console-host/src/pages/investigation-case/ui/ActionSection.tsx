// SCR-071 ⑥ 조치 요청(표 취소와 환급·이용 제한 걸기·풀기). 요청하면 승인 업무가 생기고 다른 승인자가 확인해야 실행된다.
import { useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import type { FraudActionRequestCreate } from '@peaket/api-client/model';
import { toast } from '@peaket/ds/Toast';
import { Widget } from '@peaket/ds/Widget';
import { OPINION_HINT, restrictionEndError, restrictionEndMax } from '@/entities/fraud-case';
import { BigScreenNote } from '@/features/screen-access';
import { StaffName } from '@/features/staff-name';
import { kstDateTime } from '@/shared/lib/kst';
import { fromKstInput, toKstInput } from '@/shared/lib/kst-input';
import { ACTION_LABELS, actionBlock, actionRequestBody, actionTargets, actionsOf, activeMembers, openRequestOf, validateActionRequest, type ActionRequestInput, type CaseDetail, type FraudAction, type OpenRequest } from '../model/investigation-case';
import { investigations, type CaseDesk } from '../model/use-case-desk';
import type { PatchCase } from '../model/use-case-patch';

export interface ActionSectionProps {
  detail: CaseDetail;
  desk: CaseDesk;
  now: string;
  isPhone: boolean;
  patch: PatchCase;
}

export function ActionSection({ detail, desk, now, isPhone, patch }: ActionSectionProps) {
  const open = openRequestOf(detail);
  const executed = detail.events.findLast((e) => e.kind === 'ACTION_EXECUTED');
  return (
    <Widget title="조치 요청" bodyGap={12}>
      {executed ? <p className="t-sm">{ACTION_LABELS[executed.detail?.action as FraudAction] ?? '조치'} · {kstDateTime(executed.occurredAt)} 실행</p> : null}
      {open ? <OpenRequestNotice request={open} /> : <RequestArea detail={detail} desk={desk} now={now} isPhone={isPhone} />}
      <p className="t-xs muted">조치는 다른 승인자가 확인해야 실행됩니다</p>
      <OpinionForm detail={detail} isBusy={desk.isBusy} isPhone={isPhone} patch={patch} />
    </Widget>
  );
}

function OpenRequestNotice({ request }: { request: OpenRequest }) {
  return (
    <div className="banner banner-info" role="status">
      <i className="ic ic-users" aria-hidden="true" />
      <div className="banner-body col" style={{ gap: 4 }}>
        <span className="banner-title">승인 업무에서 다른 승인자가 확인하고 있습니다</span>
        <span>{ACTION_LABELS[request.action]} · {request.accountCount}계정{request.ticketCount > 0 ? ` ${request.ticketCount}장` : ''} · {kstDateTime(request.requestedAt)} <StaffName accountId={request.requestedBy} /> 요청</span>
        <span className="t-xs">요청한 분만 승인 업무에서 철회할 수 있습니다</span>
        <Link className="link-more" to={`/cs/approvals/${request.approvalId}`}>승인 업무<i className="ic ic-chevron-right" aria-hidden="true" /></Link>
      </div>
    </div>
  );
}

function RequestArea({ detail, desk, now, isPhone }: Omit<ActionSectionProps, 'patch'>) {
  const actions = actionsOf(detail);
  const nowMs = Date.parse(now);
  if (actions.length === 0) return null;
  if (isPhone) return <BigScreenNote what="조치 요청은 태블릿이나 데스크톱에서 합니다" />;
  const blocks = actions.map((action) => ({ action, block: actionBlock(detail, action, nowMs) }));
  const first = blocks.find((b) => b.block === null);
  if (first) return <RequestForm key={detail.status} detail={detail} desk={desk} blocks={blocks} initial={first.action} />;
  // 막힌 까닭이 같으면 한 번만 적는다(소명 기한 전이면 두 조치 모두 같은 까닭이다)
  const reasons = [...new Set(blocks.map((b) => b.block))];
  return (
    <>
      <button className="btn btn-primary" type="button" disabled aria-describedby="fraud-action-why">조치 요청</button>
      <p className="t-sm muted" id="fraud-action-why">{reasons.join('. ')}</p>
    </>
  );
}

interface RequestFormProps {
  detail: CaseDetail;
  desk: CaseDesk;
  blocks: readonly { action: FraudAction; block: string | null }[];
  initial: FraudAction;
}

function RequestForm({ detail, desk, blocks, initial }: RequestFormProps) {
  const id = useId();
  const [openedAt] = useState(() => new Date().toISOString());
  const [fraudAction, setFraudAction] = useState<FraudAction>(initial);
  /** 손으로 고른 계정. null이면 그 조치를 할 수 있는 계정 모두다 */
  const [picked, setPicked] = useState<readonly string[] | null>(null);
  const [end, setEnd] = useState(() => toKstInput(restrictionEndMax(openedAt)));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const allowed = actionTargets(detail, fraudAction);
  const chosen = (picked ?? allowed).filter((accountId) => allowed.includes(accountId));
  const endError = fraudAction === 'RESTRICT' ? (end === '' ? '이용 제한 끝을 적어 주세요' : restrictionEndError(new Date().toISOString(), fromKstInput(end) ?? '')) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const input: ActionRequestInput = { fraudAction, accountIds: chosen, reason, ...(fraudAction === 'RESTRICT' ? { restrictionEndsAt: fromKstInput(end) } : {}) };
    const issue = validateActionRequest(detail, input, Date.now()) ?? endError;
    if (issue) return setError(issue);
    setError('');
    const body = actionRequestBody(input) as unknown as FraudActionRequestCreate;
    const result = await desk.run(async (send) => {
      const { createOpsFraudCaseActionRequest } = await investigations();
      return send(['action-request', body], (key) => createOpsFraudCaseActionRequest(detail.caseId, body, { headers: { 'Idempotency-Key': key } }));
    });
    if (!result.isDone) return setError(result.message);
    toast.success('조치를 요청했습니다. 다른 승인자가 승인 업무에서 확인해야 실행됩니다');
    await desk.reload.detail();
  };

  return (
    <form className="col" style={{ gap: 12 }} aria-label="조치 요청" onSubmit={(e) => void submit(e)}>
      <fieldset className="col plain-fieldset" style={{ gap: 6 }}>
        <legend className="label">조치 종류</legend>
        {blocks.map(({ action, block }) => (
          <div key={action} className="col" style={{ gap: 2 }}>
            <label className="check-row t-sm">
              <input
                className="rd"
                type="radio"
                name={`${id}-a`}
                disabled={block !== null}
                checked={fraudAction === action}
                onChange={() => {
                  // 조치마다 고를 수 있는 계정이 달라 고른 계정을 처음으로 되돌린다
                  setFraudAction(action);
                  setPicked(null);
                }}
              />
              {ACTION_LABELS[action]}
            </label>
            {block ? <span className="hint">{block}</span> : null}
          </div>
        ))}
      </fieldset>
      {fraudAction === 'RESTRICT' ? (
        <div className="field">
          <label className="label" htmlFor={`${id}-e`}>이용 제한 끝(KST)</label>
          <input className="input" id={`${id}-e`} type="datetime-local" aria-invalid={endError ? true : undefined} aria-describedby={`${id}-eh`} value={end} onChange={(e) => setEnd(e.target.value)} />
          {endError ? <span className="error-msg">{endError}</span> : null}
          <span className="hint" id={`${id}-eh`}>요청한 날부터 1년까지 고를 수 있습니다</span>
        </div>
      ) : null}
      <fieldset className="col plain-fieldset" style={{ gap: 4 }}>
        <legend className="label">대상 계정</legend>
        {activeMembers(detail).map((m) => {
          const isAllowed = allowed.includes(m.accountId);
          return (
            <label key={m.accountId} className="check-row t-sm">
              <input
                className="cb"
                type="checkbox"
                disabled={!isAllowed}
                checked={chosen.includes(m.accountId)}
                onChange={(e) => setPicked(e.target.checked ? [...chosen, m.accountId] : chosen.filter((x) => x !== m.accountId))}
              />
              {m.label} · 표 {m.ticketCount}장
            </label>
          );
        })}
        <span className="hint">{fraudAction === 'LIFT_RESTRICTION' ? '이의가 인정됐고 지금 제한 중인 계정만 고를 수 있습니다' : '소명이 불인정됐거나, 소명 요청이 전달되고 기한이 지나도록 내지 않은 계정만 고를 수 있습니다'}</span>
      </fieldset>
      {fraudAction === 'CANCEL_TICKETS' ? <p className="t-xs muted">다른 분이 양도로 받아 가진 표는 취소 대상에서 빠집니다</p> : null}
      <label className="field">
        <span className="label">근거(필수)</span>
        <textarea className="textarea" maxLength={2000} placeholder="소명 결과와 근거 신호를 적습니다" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      <button className="btn btn-primary" type="submit" disabled={desk.isBusy}>{desk.isBusy ? '보내는 중…' : '조치 승인을 요청합니다'}</button>
    </form>
  );
}

/** 승인자가 사건 요약에서 읽는 의견. 고치지 않은 동안에는 서버의 글을 보이고, 적기 시작하면 다시 읽어도 쓰던 글을 덮지 않는다 */
function OpinionForm({ detail, isBusy, isPhone, patch }: Omit<ActionSectionProps, 'desk' | 'now'> & { isBusy: boolean }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const saved = detail.investigatorOpinion ?? '';
  const value = draft ?? saved;

  if (isPhone) return <p className="t-sm fraud-prose">조사관 의견: {saved || '아직 없습니다'}</p>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (value === saved) return setError('고친 내용이 없습니다');
    setError('');
    const result = await patch({ investigatorOpinion: value });
    if (!result.isDone) return setError(result.message);
    setDraft(null);
    toast.success('조사관 의견을 저장했습니다');
  };

  return (
    <form className="field" aria-label="조사관 의견" onSubmit={(e) => void submit(e)}>
      <label className="label" htmlFor={`${id}-o`}>조사관 의견</label>
      <textarea className="textarea" id={`${id}-o`} maxLength={2000} aria-describedby={`${id}-h`} value={value} onChange={(e) => setDraft(e.target.value)} />
      <span className="hint" id={`${id}-h`}>승인자가 승인 업무의 사건 요약에서 읽습니다. {OPINION_HINT}</span>
      {error ? <p className="error-msg" role="alert">{error}</p> : null}
      <button className="btn btn-outline btn-sm" type="submit" disabled={isBusy} style={{ alignSelf: 'flex-start' }}>의견 저장</button>
    </form>
  );
}
