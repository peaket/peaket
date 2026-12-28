'use client';
// 계정 설정 ⑦ 프로필의 고치기 셋: 닉네임, 연락처, 저장된 예매자 정보(PATCH /v1/identity/profile, ADR-0591).
// 연락처는 여기서 번호를 적지 않는다. 새 번호로 휴대폰 본인확인을 마치면 서버가 확인한 번호를 저장한다(목적 CONTACT, ADR-0503).
// 번호는 필수라 지울 수 없고 바꿀 수만 있다(ADR-0631).
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { VerifyFlowProvider, VerifyTrigger, VerifyWaitingStatus } from '@/features/identity-verify';
import { MISSING, savedBookerText, savedBookerUpdate, type ProfileUpdate, type ProfileView } from '../model/profile';

export interface ProfileEditing {
  disabled: boolean;
  /** 저장한다. 실패하면 화면에 보일 글, 성공하면 null */
  save: (update: ProfileUpdate) => Promise<string | null>;
  /** 연락처를 새로 확인했다: 프로필을 다시 읽는다 */
  onContactVerified: () => void;
}

const emptyIfMissing = (v: string): string => (v === MISSING ? '' : v);

/** 값과 [바꾸기], 누르면 그 자리가 양식이 된다. validate가 글을 돌려주면 보내지 않는다 */
function EditableRow({ label, value, buttonLabel, buttonText, editing, prepare, children }: {
  label: string;
  value: string;
  buttonLabel: string;
  buttonText: string;
  editing: ProfileEditing;
  /** 보낼 값. 글을 돌려주면 그 까닭을 보이고 보내지 않는다 */
  prepare: () => ProfileUpdate | string;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (isSaving) return;
    const update = prepare();
    if (typeof update === 'string') return setError(update);
    setIsSaving(true);
    const failure = await editing.save(update);
    setIsSaving(false);
    setError(failure);
    if (failure === null) setIsOpen(false);
  }

  if (!isOpen) {
    return (
      <li className="li md:border-b-0">
        <span className="col grow" style={{ gap: 2 }}>
          <span className="li-sub">{label}</span>
          <span className="li-title">{value}</span>
        </span>
        <button className="btn btn-outline btn-sm" type="button" aria-label={buttonLabel} disabled={editing.disabled} onClick={() => setIsOpen(true)}>
          {buttonText}
        </button>
      </li>
    );
  }
  return (
    <li className="li md:border-b-0">
      <form className="col grow" style={{ gap: 8 }} onSubmit={(e) => void submit(e)} aria-describedby={error ? errorId : undefined}>
        {children}
        {error ? (
          <span className="error-msg" id={errorId} role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            {error}
          </span>
        ) : null}
        <span className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary btn-sm" type="submit" disabled={editing.disabled || isSaving} aria-busy={isSaving || undefined}>
            저장
          </button>
          <button className="btn btn-outline btn-sm" type="button" onClick={() => { setIsOpen(false); setError(null); }}>
            취소
          </button>
        </span>
      </form>
    </li>
  );
}

export function NicknameEditor({ nickname, editing }: { nickname: string; editing: ProfileEditing }) {
  const [text, setText] = useState(emptyIfMissing(nickname));
  const id = useId();
  return (
    <EditableRow label="닉네임" value={nickname} buttonLabel="닉네임 바꾸기" buttonText="바꾸기" editing={editing} prepare={() => (text.trim() === '' ? '닉네임을 적어 주세요' : { nickname: text })}>
      <label className="li-sub" htmlFor={id}>
        닉네임
      </label>
      <input className="input" id={id} value={text} maxLength={64} autoComplete="nickname" onChange={(e) => setText(e.target.value)} />
    </EditableRow>
  );
}

export function SavedBookerEditor({ profile, editing }: { profile: ProfileView; editing: ProfileEditing }) {
  const [name, setName] = useState(emptyIfMissing(profile.savedBookerName));
  const [phone, setPhone] = useState(emptyIfMissing(profile.savedBookerPhone));
  const id = useId();
  return (
    <EditableRow
      label="저장된 예매자 정보"
      value={savedBookerText(profile)}
      buttonLabel="저장된 예매자 정보 관리"
      buttonText="관리"
      editing={editing}
      prepare={() => savedBookerUpdate(name, phone) ?? '휴대폰 번호를 다시 확인해 주세요'}
    >
      <label className="li-sub" htmlFor={`${id}-n`}>
        예매자 이름
      </label>
      <input className="input" id={`${id}-n`} value={name} maxLength={50} autoComplete="name" onChange={(e) => setName(e.target.value)} />
      <label className="li-sub" htmlFor={`${id}-p`}>
        예매자 휴대폰 번호
      </label>
      <input className="input" id={`${id}-p`} value={phone} inputMode="tel" autoComplete="tel" onChange={(e) => setPhone(e.target.value)} />
      <span className="li-sub">칸을 비우고 저장하면 지웁니다</span>
    </EditableRow>
  );
}

export function ContactEditor({ phoneMasked, editing }: { phoneMasked: string; editing: ProfileEditing }) {
  return (
    <li className="li md:border-b-0" data-verify-scope>
      <VerifyFlowProvider purpose="contact" onSettled={(o) => (o === 'success' ? editing.onContactVerified() : undefined)}>
        <span className="col grow" style={{ gap: 2 }}>
          <span className="li-sub">연락처</span>
          <span className="li-title num">{phoneMasked}</span>
          <span className="li-sub" id="contact-edit-why">
            새 번호로 휴대폰 본인확인을 하면 바뀝니다. 주문 안내와 공연 당일 문자를 이 번호로 보냅니다
          </span>
          <VerifyWaitingStatus />
        </span>
        <VerifyTrigger className="btn btn-outline btn-sm" ariaLabel="연락처 번호 변경" describedBy="contact-edit-why" disabled={editing.disabled}>
          번호 변경
        </VerifyTrigger>
      </VerifyFlowProvider>
    </li>
  );
}
