'use client';
// SCR-037 현장 스태프 초대 칸(이메일 줄마다 하나, 역할). 한 줄이라도 틀리면 아무도 초대하지 않는다. 쓰기의 결과도 이 카드에 알린다.
import { useState } from 'react';
import { invitationInputOf, STAFF_ROLE_LABEL, type StaffRole } from '../model/live';
import type { Invitation, StaffNotice } from '../model/use-staff-actions';

type InviteError = ReturnType<typeof invitationInputOf>['errors'][number];

const ROLE_CHOICES: readonly { role: StaffRole; duty: string }[] = [
  { role: 'gate_staff', duty: '티켓 스캔과 판정' },
  { role: 'gate_lead', duty: '기기 배치, 예외 통과, 매표소 열기와 닫기까지' },
  { role: 'box_office', duty: '매표소에서 남은 좌석 팔기. 검표는 하지 않습니다' },
];

export interface StaffInviteFormProps {
  /** 다른 쓰기(재발송·해제)를 하는 중에도 참이다 */
  isLocked: boolean;
  isInviting: boolean;
  notice: StaffNotice | null;
  /** onSent는 초대가 접수되면 부른다 */
  onInvite: (invitations: Invitation[], onSent: () => void) => void;
}

export function StaffInviteForm({ isLocked, isInviting, notice, onInvite }: StaffInviteFormProps) {
  const [emails, setEmails] = useState('');
  const [role, setRole] = useState<StaffRole>('gate_staff');
  const [errors, setErrors] = useState<InviteError[]>([]);

  function submit() {
    const input = invitationInputOf(emails, role);
    setErrors(input.errors);
    if (input.errors.length === 0) onInvite(input.invitations, () => setEmails(''));
  }

  return (
    <section className="card col gap-4 p-4 md:p-6" aria-labelledby="inv-h">
      <h3 className="t-md fw-b" id="inv-h">
        현장 스태프 초대
      </h3>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="field">
          <span className="label">초대할 이메일 (한 줄에 하나, 최대 200명)</span>
          <textarea className="textarea min-h-32" value={emails} onChange={(e) => setEmails(e.target.value)} inputMode="email" autoComplete="off" />
        </label>
        <fieldset className="col" style={{ gap: 10 }}>
          <legend className="label">역할</legend>
          {ROLE_CHOICES.map((choice) => (
            <div key={choice.role} className="col" style={{ gap: 2 }}>
              <label className="check-row">
                <input
                  className="rd"
                  type="radio"
                  name="live-inv-role"
                  checked={role === choice.role}
                  aria-describedby={`live-inv-${choice.role}`}
                  onChange={() => setRole(choice.role)}
                />
                {STAFF_ROLE_LABEL[choice.role]}
              </label>
              <span className="t-xs muted pl-[30px]" id={`live-inv-${choice.role}`}>
                {choice.duty}
              </span>
            </div>
          ))}
          <button className="btn btn-primary self-start max-md:w-full" type="button" onClick={() => submit()} disabled={isLocked}>
            <i className="ic ic-mail" aria-hidden="true" />
            {isInviting ? '보내는 중…' : '초대 보내기'}
          </button>
        </fieldset>
      </div>
      {errors.length > 0 ? <InviteErrors errors={errors} /> : null}
      {notice ? (
        <div className={`banner ${notice.tone === 'ok' ? 'banner-info' : 'banner-danger'}`} role="status">
          <div className="banner-body">{notice.text}</div>
        </div>
      ) : null}
    </section>
  );
}

function InviteErrors({ errors }: { errors: readonly InviteError[] }) {
  return (
    <div className="banner banner-danger" role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      <div className="banner-body">
        <span className="banner-title">형식이 맞지 않는 행이 있어 아무도 초대하지 않았습니다({errors.length}건)</span>
        <ul className="col" style={{ gap: 4, margin: 0, paddingLeft: 18 }}>
          {errors.map((e) => (
            <li key={`${e.line}-${e.input}`} className="t-sm">
              {e.line === 0 ? '' : `${e.line}행 `}
              {e.input ? `${e.input} — ` : ''}
              {e.reason}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
