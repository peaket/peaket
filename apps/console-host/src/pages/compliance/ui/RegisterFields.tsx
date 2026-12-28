// SCR-032 등록 창의 칸: 자료 요청(법적 요건 점검표·긴급 요청)·통보·보안 사고. 어느 칸도 보내지 않고 use-registration에 적기만 한다.
import { CHECKLIST_LABELS, DATA_ITEM_LABELS, DATA_ITEMS, DATA_KIND_LABELS, INCIDENT_KIND_LABELS, SUBJECT_KIND_LABELS } from '../model/compliance';
import { NOTICE_H10_HINT } from '../model/notice';
import { isSubjectKindOn, itemCheck, subjectField } from '../model/register-draft';
import type { Registration } from '../model/use-registration';

function TimeField({ registration: { form, setField }, name, label }: { registration: Registration; name: string; label: string }) {
  return (
    <label className="field">
      <span className="label">{label}(KST)</span>
      <input className="input" type="datetime-local" value={form[name] ?? ''} onChange={(e) => setField(name, e.target.value)} />
    </label>
  );
}

function CheckRow({ registration: { checks, setCheck }, name, label }: { registration: Registration; name: string; label: string }) {
  return (
    <label className="check-row">
      <input className="cb" type="checkbox" checked={checks[name] === true} onChange={(e) => setCheck(name, e.target.checked)} />
      {label}
    </label>
  );
}

function SubjectFields({ registration }: { registration: Registration }) {
  const { form, setField, checks, setCheck } = registration;
  const kinds = Object.entries(SUBJECT_KIND_LABELS);
  return (
    <>
      <fieldset className="legal-checks">
        <legend className="label">대상자를 적는 방법</legend>
        {kinds.map(([kind, label]) => (
          <label key={kind} className="check-row">
            <input className="cb" type="checkbox" checked={isSubjectKindOn(checks, kind)} onChange={(e) => setCheck(subjectField(kind), e.target.checked)} />
            {label}
          </label>
        ))}
      </fieldset>
      {kinds
        .filter(([kind]) => isSubjectKindOn(checks, kind))
        .map(([kind, label]) => (
          <label key={kind} className="field">
            <span className="label">대상자 {label}(한 줄에 하나)</span>
            <textarea className="textarea legal-textarea" rows={2} value={form[subjectField(kind)] ?? ''} onChange={(e) => setField(subjectField(kind), e.target.value)} />
          </label>
        ))}
    </>
  );
}

function EmergencyFields({ registration }: { registration: Registration }) {
  const { form, setField, checks } = registration;
  return (
    <fieldset className="legal-checks">
      <legend className="label">허가서 없이 온 긴급 요청</legend>
      <CheckRow registration={registration} name="emergency" label="법원 허가를 받을 수 없는 긴급한 사유가 있다" />
      <p className="hint">전기통신사업자 지위를 확인하기 전에는 긴급 요청을 등록해도 받지 않습니다.</p>
      {checks.emergency === true ? (
        <>
          <label className="field">
            <span className="label">긴급 사유</span>
            <select className="input" value={form.emergencyBasis ?? 'LIFE_THREAT'} onChange={(e) => setField('emergencyBasis', e.target.value)}>
              <option value="LIFE_THREAT">생명·신체의 급박한 위험</option>
              <option value="OTHER">그 밖의 긴급 사유(commander가 건마다 판단)</option>
            </select>
          </label>
          <CheckRow registration={registration} name="letterChecked" label="긴급 요청서 표지 사본을 받았다" />
          <CheckRow registration={registration} name="identityChecked" label="요청한 사람이 검사나 사법경찰관인지 신분 증표로 확인했다" />
        </>
      ) : null}
    </fieldset>
  );
}

export function DataRequestFields({ registration }: { registration: Registration }) {
  const { form, setField } = registration;
  const kind = form.kind ?? 'CDR';
  return (
    <>
      <label className="field">
        <span className="label">자료 종류</span>
        <select className="input" value={kind} onChange={(e) => setField('kind', e.target.value)}>
          {Object.entries(DATA_KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="legal-form-row">
        <TimeField registration={registration} name="receivedAt" label="접수 시각" />
        <TimeField registration={registration} name="dueAt" label="제출 기한" />
      </div>
      <label className="field">
        <span className="label">법적 근거</span>
        <input className="input" maxLength={500} value={form.legalBasis ?? ''} onChange={(e) => setField('legalBasis', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">요청 목적</span>
        <textarea className="textarea legal-textarea" rows={2} maxLength={2000} value={form.purpose ?? ''} onChange={(e) => setField('purpose', e.target.value)} />
      </label>
      <SubjectFields registration={registration} />
      <fieldset className="legal-checks">
        <legend className="label">자료 항목</legend>
        {DATA_ITEMS.map((item) => (
          <CheckRow key={item} registration={registration} name={itemCheck(item)} label={DATA_ITEM_LABELS[item]!} />
        ))}
      </fieldset>
      <div className="legal-form-row">
        <TimeField registration={registration} name="periodFrom" label="대상 기간의 시작" />
        <TimeField registration={registration} name="periodTo" label="대상 기간의 끝" />
      </div>
      <p className="hint">요청서에 기간이 없으면 비워 둡니다.</p>
      <fieldset className="legal-checks">
        <legend className="label">법적 요건 점검표</legend>
        {Object.entries(CHECKLIST_LABELS).map(([name, label]) => (
          <CheckRow key={name} registration={registration} name={name} label={name === 'courtWarrantAttached' ? `${label}(신고기관의 공연법 요청이 아니면 필수)` : label} />
        ))}
      </fieldset>
      {kind === 'CDR' ? <EmergencyFields registration={registration} /> : null}
      <label className="field">
        <span className="label">메모(선택)</span>
        <textarea className="textarea legal-textarea" rows={2} maxLength={2000} value={form.note ?? ''} onChange={(e) => setField('note', e.target.value)} />
      </label>
      <p className="hint">요청서와 허가서 원본은 등록한 뒤 이 건의 상세에서 올립니다.</p>
    </>
  );
}

export function NoticeFields({ registration }: { registration: Registration }) {
  const { form, setField } = registration;
  return (
    <>
      <div className="legal-form-row">
        <TimeField registration={registration} name="receivedAt" label="공문 접수 시각" />
        <label className="field">
          <span className="label">처리 기한</span>
          <select className="input" value={form.deadline ?? 'H24'} onChange={(e) => setField('deadline', e.target.value)}>
            <option value="H24">24시간</option>
            <option value="H10">10시간(고시)</option>
          </select>
        </label>
      </div>
      <p className="hint">{NOTICE_H10_HINT}</p>
      <label className="field">
        <span className="label">게시물 ID(쉼표·줄바꿈)</span>
        <textarea className="textarea legal-textarea" rows={3} value={form.reviewIds ?? ''} onChange={(e) => setField('reviewIds', e.target.value)} />
      </label>
      <label className="field">
        <span className="label">통보 요약</span>
        <textarea className="textarea legal-textarea" rows={3} maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setField('summary', e.target.value)} />
      </label>
      <p className="hint">공문 원본은 등록한 뒤 이 건의 상세에서 올립니다.</p>
    </>
  );
}

export function IncidentFields({ registration }: { registration: Registration }) {
  const { form, setField } = registration;
  return (
    <>
      <label className="field">
        <span className="label">사고 종류</span>
        <select className="input" value={form.kind ?? 'INTRUSION'} onChange={(e) => setField('kind', e.target.value)}>
          {Object.entries(INCIDENT_KIND_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="legal-form-row">
        <TimeField registration={registration} name="awareAt" label="인지 시각" />
        <label className="field">
          <span className="label">대상 수(모르면 빈칸)</span>
          <input className="input" type="number" min={0} step={1} value={form.affectedCount ?? ''} onChange={(e) => setField('affectedCount', e.target.value)} />
        </label>
      </div>
      <fieldset className="legal-checks">
        <legend className="label">해당하는 것</legend>
        <CheckRow registration={registration} name="sensitiveOrUnique" label="민감정보·고유식별정보 포함" />
        <CheckRow registration={registration} name="externalAccess" label="외부 불법 접근" />
      </fieldset>
      <label className="field">
        <span className="label">사고 요약(개인정보 원문 없이)</span>
        <textarea className="textarea legal-textarea" rows={3} maxLength={2_000} value={form.summary ?? ''} onChange={(e) => setField('summary', e.target.value)} />
      </label>
      <p className="hint">신고·통지 기한은 모두 인지 시각부터 셉니다. 등록하면 SEV1 경보가 뜹니다.</p>
    </>
  );
}
