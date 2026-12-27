// SCR-032 통보·자료 요청·보안 사고 등록 창.
import type { ComplianceTab } from '../model/compliance';
import { requesterOf } from '../model/register-draft';
import type { Registration } from '../model/use-registration';
import { DataRequestFields, IncidentFields, NoticeFields } from './RegisterFields';

export function RegisterDialog({ tab, registration, busy }: { tab: ComplianceTab; registration: Registration; busy: boolean }) {
  const { form, setField, isDataRequest, submit, close } = registration;
  return (
    <div className="dialog-backdrop" role="presentation" onClick={close}>
      <div className="dialog col" role="dialog" aria-modal="true" aria-labelledby="comp-register-h" style={{ maxWidth: 560, gap: 8 }} onClick={(e) => e.stopPropagation()}>
        <h2 className="dialog-title" id="comp-register-h">{tab === 'incidents' ? '보안 사고 등록' : '통보·자료 요청 등록'}</h2>
        {tab === 'requests' ? (
          <>
            <label className="field"><span className="label">등록 종류</span><select className="input" value={form.formKind ?? 'notice'} onChange={(e) => setField('formKind', e.target.value)}><option value="notice">통보(노출 차단)</option><option value="data">자료 요청(수사기관)</option></select></label>
            <label className="field"><span className="label">기관 종류</span><select className="input" value={requesterOf(form)} onChange={(e) => setField('requester', e.target.value)}><option value="AGENCY">신고기관</option><option value="POLICE">수사기관</option></select></label>
            <label className="field"><span className="label">기관 이름</span><input className="input" value={form.agencyName ?? ''} onChange={(e) => setField('agencyName', e.target.value)} /></label>
            {isDataRequest ? <DataRequestFields registration={registration} /> : <NoticeFields registration={registration} />}
          </>
        ) : (
          <IncidentFields registration={registration} />
        )}
        <div className="dialog-actions">
          <button className="btn btn-ghost" type="button" onClick={close}>닫기</button>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={submit}>등록</button>
        </div>
      </div>
    </div>
  );
}
