// SCR-032 등록 창의 칸: 자료 요청(법적 요건 점검표·긴급 요청)·통보·보안 사고. 어느 칸도 보내지 않고 use-registration에 적기만 한다.
import { NOTICE_H10_HINT } from '../model/notice';
import { itemCheck } from '../model/register-draft';
import type { Registration } from '../model/use-registration';

export function DataRequestFields({ registration }: { registration: Registration }) {
  const { form, setField, checks, setCheck } = registration;
  return (
    <>
      <label className="field"><span className="label">자료 종류</span><select className="input" value={form.kind ?? 'CDR'} onChange={(e) => setField('kind', e.target.value)}><option value="REPORT">신고기관 자료</option><option value="CDR">통신사실확인자료</option><option value="SUBSCRIBER">통신이용자정보</option></select></label>
      <label className="field"><span className="label">접수 시각</span><input className="input" type="datetime-local" value={form.receivedAt ?? ''} onChange={(e) => setField('receivedAt', e.target.value)} /></label>
      <label className="field"><span className="label">제출 기한</span><input className="input" type="datetime-local" value={form.dueAt ?? ''} onChange={(e) => setField('dueAt', e.target.value)} /></label>
      <label className="field"><span className="label">법적 근거</span><input className="input" value={form.legalBasis ?? ''} onChange={(e) => setField('legalBasis', e.target.value)} /></label>
      <label className="field"><span className="label">요청 목적</span><textarea className="input" value={form.purpose ?? ''} onChange={(e) => setField('purpose', e.target.value)} /></label>
      <label className="field"><span className="label">대상자(한 줄에 하나, 계정 ID)</span><textarea className="input" value={form.subjects ?? ''} onChange={(e) => setField('subjects', e.target.value)} /></label>
      <fieldset className="row wrap" style={{ gap: 10, border: 0, padding: 0, margin: 0 }}>
        <legend className="label">자료 항목</legend>
        {['BOOKINGS', 'BUYER_INFO', 'ACCESS_LOGS', 'POSTS', 'SUBSCRIBER_INFO'].map((k) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[itemCheck(k)] === true} onChange={(e) => setCheck(itemCheck(k), e.target.checked)} />{k}</label>)}
      </fieldset>
      <fieldset className="col" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
        <legend className="label">법적 요건 점검표</legend>
        {[['legalBasisChecked', '법적 근거가 정당하다'], ['purposeChecked', '요청 목적과 대상이 이어져 있다'], ['scopeChecked', '대상 범위가 목적 안이다'], ['dueChecked', '제출 기한이 적혀 있다'], ['courtWarrantAttached', '영장이나 법원 허가서를 첨부했다(신고기관의 공연법 요청이 아니면 필수)']].map(([k, l]) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[k] === true} onChange={(e) => setCheck(k, e.target.checked)} />{l}</label>)}
      </fieldset>
      {(form.kind ?? 'CDR') === 'CDR' ? (
        <fieldset className="col" style={{ gap: 6, border: 0, padding: 0, margin: 0 }}>
          <legend className="label">허가서 없이 온 긴급 요청</legend>
          <label className="check-row"><input className="ck" type="checkbox" checked={checks.emergency === true} onChange={(e) => setCheck('emergency', e.target.checked)} />법원 허가를 받을 수 없는 긴급한 사유가 있다(전기통신사업자 지위를 확인하기 전에는 서버가 받지 않습니다)</label>
          {checks.emergency === true ? (
            <>
              <label className="field"><span className="label">긴급 사유</span><select className="input" value={form.emergencyBasis ?? 'LIFE_THREAT'} onChange={(e) => setField('emergencyBasis', e.target.value)}><option value="LIFE_THREAT">생명·신체의 급박한 위험</option><option value="OTHER">그 밖의 긴급 사유(commander가 건마다 판단)</option></select></label>
              {[['letterChecked', '긴급 요청서 표지 사본을 받았다'], ['identityChecked', '요청한 사람이 검사나 사법경찰관인지 신분 증표로 확인했다']].map(([k, l]) => <label key={k} className="check-row"><input className="ck" type="checkbox" checked={checks[k] === true} onChange={(e) => setCheck(k, e.target.checked)} />{l}</label>)}
            </>
          ) : null}
        </fieldset>
      ) : null}
    </>
  );
}

export function NoticeFields({ registration }: { registration: Registration }) {
  const { form, setField } = registration;
  return (
    <>
      <label className="field"><span className="label">공문 접수 시각</span><input className="input" type="datetime-local" value={form.receivedAt ?? ''} onChange={(e) => setField('receivedAt', e.target.value)} /></label>
      <label className="field"><span className="label">처리 기한</span><select className="input" value={form.deadline ?? 'H24'} onChange={(e) => setField('deadline', e.target.value)}><option value="H24">24시간</option><option value="H10">10시간(고시)</option></select><span className="t-xs muted">{NOTICE_H10_HINT}</span></label>
      <label className="field"><span className="label">게시물 ID(쉼표·줄바꿈)</span><textarea className="input" value={form.reviewIds ?? ''} onChange={(e) => setField('reviewIds', e.target.value)} /></label>
      <label className="field"><span className="label">통보 요약</span><textarea className="input" maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setField('summary', e.target.value)} /></label>
    </>
  );
}

export function IncidentFields({ registration }: { registration: Registration }) {
  const { form, setField, checks, setCheck } = registration;
  return (
    <>
      <label className="field"><span className="label">사고 종류</span><select className="input" value={form.kind ?? 'INTRUSION'} onChange={(e) => setField('kind', e.target.value)}><option value="INTRUSION">침해사고</option><option value="PERSONAL_DATA">개인정보 유출</option><option value="PERSONAL_DATA_POSSIBLE">유출 가능성</option></select></label>
      <label className="field"><span className="label">인지 시각</span><input className="input" type="datetime-local" value={form.awareAt ?? ''} onChange={(e) => setField('awareAt', e.target.value)} /></label>
      <label className="field"><span className="label">대상 수(모르면 빈칸)</span><input className="input" type="number" value={form.affectedCount ?? ''} onChange={(e) => setField('affectedCount', e.target.value)} /></label>
      <label className="check-row"><input className="ck" type="checkbox" checked={checks.sensitiveOrUnique === true} onChange={(e) => setCheck('sensitiveOrUnique', e.target.checked)} />민감정보·고유식별정보 포함</label>
      <label className="check-row"><input className="ck" type="checkbox" checked={checks.externalAccess === true} onChange={(e) => setCheck('externalAccess', e.target.checked)} />외부 불법 접근</label>
      <label className="field"><span className="label">사고 요약(개인정보 원문 없이)</span><textarea className="input" maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setField('summary', e.target.value)} /></label>
    </>
  );
}
