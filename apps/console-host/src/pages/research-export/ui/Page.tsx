// 연구 리플레이(LCH-330, SCR-069 연구 원천으로 들어가는 길). 연구 내보내기를 만들고, 그 파일을 여는 리플레이 새 탭 링크를 준다.
// 정본: docs/features/forensic-replay.md §6.1~§6.3·§6.5·§6.8. 파일은 리플레이 탭이 메모리로만 받으므로 이 화면에는 내려받기가 없다.
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { EventField, EventStart, useChooseEvent, useSelectedEvent } from '@/features/event-picker';
import { useHost } from '@/features/preview-host';
import { ensureConsoleApi, opsApiAvailable } from '@/shared/api';
import { useWriteDesk } from '@/shared/api/write-desk';
import { researchReplayHref } from '@/shared/config/origins';
import { REASON_MAX, WINDOW_MAX_MINUTES, deniedReason, exportBodyOf, exportProblem } from '../model/research-export';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 만든 내보내기를 다시 묻는 경로가 없어 다시 읽을 상태도 없다 */
const NOTHING_TO_RELOAD = async () => undefined;

export function Page() {
  const { session } = useHost();
  const denied = deniedReason(session.role, session.designations);
  // 메뉴와 이 확인은 화면 장치다. 서버가 요청마다 지정을 다시 본다
  if (denied) return <Denied reason={denied} />;
  if (!opsApiAvailable()) return <p className="state">관제 API 주소가 설정되지 않아 연구 내보내기를 만들 수 없습니다.</p>;
  return <ResearchExports />;
}

function Denied({ reason }: { reason: string }) {
  return (
    <section className="widget">
      <div className="state" role="alert">
        <h1 className="t-lg">이 화면을 볼 권한이 없습니다</h1>
        <p className="t-md muted">{reason}</p>
        <Link className="btn btn-outline" to="/dashboard">대시보드로 가기</Link>
      </div>
    </section>
  );
}

function ResearchExports() {
  const eventId = useSelectedEvent('research-exports');
  /** 보내다 서버가 지정이 없다고 거절한 까닭 */
  const [refusal, setRefusal] = useState<string | null>(null);
  if (refusal !== null) return <Denied reason={refusal} />;
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 4 }}>
        <h1 className="t-xl">연구 리플레이</h1>
        <p className="t-sm muted">지난 회차의 가명 기록을 다시 봅니다. 결과는 다음 회차 봇 판정 규칙 개선에만 쓰고, 개인에게 조치하는 데 쓰지 않습니다.</p>
      </div>
      {eventId ? <ExportForm eventId={eventId} onDenied={setRefusal} /> : <EventStart title="다시 볼 회차 고르기" guide="판매가 끝난 회차를 고르면 그 회차의 내보내기를 만들 수 있습니다." />}
    </div>
  );
}

function ExportForm({ eventId, onDenied }: { eventId: string; onDenied(reason: string): void }) {
  const chooseEvent = useChooseEvent();
  const [params, setParams] = useSearchParams();
  const [fromMinute, setFromMinute] = useState('0');
  const [toMinute, setToMinute] = useState(String(WINDOW_MAX_MINUTES));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const { isBusy, run } = useWriteDesk({ reload: NOTHING_TO_RELOAD, problemOf: exportProblem });
  // 만든 내보내기는 주소에 둔다. 새로 고치거나 뒤로 와도 여는 링크가 남는다(목록을 주는 경로가 없다).
  // 다른 회차를 고르면 그 회차의 내보내기가 아니므로 링크를 거둔다
  const exportId = params.get('export') ?? '';
  const madeId = params.get('exportOf') === eventId && UUID.test(exportId) ? exportId : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checked = exportBodyOf({ eventId, fromMinute, toMinute, reason });
    if (!checked.ok) return setError(checked.message);
    setError('');
    const result = await run(async (send) => {
      ensureConsoleApi();
      const { createOpsResearchExport } = await import('@peaket/api-client/endpoints/ops');
      return (await send(['research-export', checked.body], (key) => createOpsResearchExport(checked.body, { headers: { 'Idempotency-Key': key } }))).data;
    });
    if (!result.isDone) {
      setError(result.message);
      if (result.type === 'pseudonym-handler-required') onDenied(result.message);
      return;
    }
    setParams({ event: eventId, exportOf: eventId, export: result.value.exportId ?? '' }, { replace: true });
  };

  return (
    <section className="widget" aria-labelledby="research-h" style={{ maxWidth: 640 }}>
      <div className="widget-head"><h2 className="t-sm fw-b" id="research-h">연구 내보내기 만들기</h2></div>
      <form className="widget-body" style={{ gap: 14 }} noValidate onSubmit={(e) => void submit(e)}>
        <EventField label="회차(필수)" value={eventId} onChange={chooseEvent} isDisabled={isBusy} />
        <fieldset className="col plain-fieldset" style={{ gap: 6 }}>
          <legend className="label">다시 볼 시간(판매 시작 뒤)</legend>
          <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
            <input className="input" style={{ width: 88 }} inputMode="numeric" aria-label="시작(분)" value={fromMinute} onChange={(e) => setFromMinute(e.target.value)} />
            <span className="t-sm">분부터</span>
            <input className="input" style={{ width: 88 }} inputMode="numeric" aria-label="끝(분)" value={toMinute} onChange={(e) => setToMinute(e.target.value)} />
            <span className="t-sm">분까지</span>
          </div>
          <span className="hint">판매 시작 뒤 {WINDOW_MAX_MINUTES}분 안에서 고릅니다</span>
        </fieldset>
        <label className="field">
          <span className="label">사유(필수)</span>
          <textarea className="textarea" maxLength={REASON_MAX} placeholder="예: 다음 회차 봇 판정 규칙의 기준값 확인" value={reason} onChange={(e) => setReason(e.target.value)} />
          <span className="hint">가명정보 처리 기록에 남습니다. 개인정보를 적지 마세요</span>
        </label>
        {error ? <p className="error-msg" role="alert">{error}</p> : null}
        <button className="btn btn-primary" type="submit" disabled={isBusy} style={{ alignSelf: 'flex-start' }}>{isBusy ? '만드는 중…' : '연구 내보내기 만들기'}</button>
        {madeId ? (
          <div className="banner banner-success" role="status">
            <div className="banner-body col" style={{ gap: 8 }}>
              <span>내보내기를 요청했습니다. 파일을 만드는 동안에는 리플레이에 아직 만드는 중이라고 나옵니다. 잠시 뒤 리플레이 탭을 새로 고쳐 주세요</span>
              <a className="btn btn-secondary btn-sm" style={{ alignSelf: 'flex-start' }} href={researchReplayHref(eventId, madeId)} target="_blank" rel="noopener">
                <i className="ic ic-external" aria-hidden="true" />
                리플레이 열기<span className="sr-only">(새 탭)</span>
              </a>
            </div>
          </div>
        ) : null}
      </form>
    </section>
  );
}
