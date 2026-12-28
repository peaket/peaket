// SCR-032 통보·자료 요청·보안 사고 등록 창. 칸이 많아 창 안에서 스크롤하고, 막힌 까닭은 단추 바로 위에 보인다.
import { Overlay } from '@/shared/ui/Overlay';
import { requesterOf } from '../model/register-draft';
import type { Registration } from '../model/use-registration';
import { DataRequestFields, IncidentFields, NoticeFields } from './RegisterFields';

export interface RegisterDialogProps {
  registration: Registration;
  busy: boolean;
  problem: string | null;
}

function RequestFields({ registration }: { registration: Registration }) {
  const { form, setField, isDataRequest } = registration;
  return (
    <>
      <div className="legal-form-row">
        <label className="field">
          <span className="label">등록 종류</span>
          <select className="input" value={form.formKind ?? 'notice'} onChange={(e) => setField('formKind', e.target.value)}>
            <option value="notice">통보(노출 차단)</option>
            <option value="data">자료 요청(기관에 자료 제출)</option>
          </select>
        </label>
        <label className="field">
          <span className="label">기관 종류</span>
          <select className="input" value={requesterOf(form)} onChange={(e) => setField('requester', e.target.value)}>
            <option value="AGENCY">신고기관</option>
            <option value="POLICE">수사기관</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span className="label">기관 이름</span>
        <input className="input" maxLength={100} value={form.agencyName ?? ''} onChange={(e) => setField('agencyName', e.target.value)} />
      </label>
      {isDataRequest ? <DataRequestFields registration={registration} /> : <NoticeFields registration={registration} />}
    </>
  );
}

export function RegisterDialog({ registration, busy, problem }: RegisterDialogProps) {
  const { opened, submit, close } = registration;
  if (!opened) return null;
  const isIncident = opened.kind === 'incident';
  return (
    <Overlay onClose={busy ? undefined : close}>
      <form
        className="dialog legal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="comp-register-h"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 className="dialog-title" id="comp-register-h">
          {isIncident ? '보안 사고 등록' : '통보·자료 요청 등록'}
        </h2>
        {opened.finding ? <p className="t-sm">등록하면 이 이상 건을 &apos;보안 사고로 등록&apos; 조치로 함께 종결합니다.</p> : null}
        {isIncident ? <IncidentFields registration={registration} /> : <RequestFields registration={registration} />}
        <div className="legal-dialog-foot">
          {problem ? (
            <p className="error-msg" role="alert">
              {problem}
            </p>
          ) : null}
          <div className="dialog-actions">
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={close}>
              닫기
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? '등록하는 중…' : '등록'}
            </button>
          </div>
        </div>
      </form>
    </Overlay>
  );
}
