// SCR-065 파트너사 등록(사업자 정보와 첫 계약, ADR-0656). 닫아도 쓰던 값을 지키려고 늘 두고, 닫혔으면 그리지 않는다.
import type { FormEvent, ReactNode } from 'react';
import { Checkbox } from '@peaket/ds/Checkbox';
import { Select } from '@peaket/ds/Select';
import { TextField } from '@peaket/ds/TextField';
import { useLayout } from '@/shared/lib/layout';
import type { GuaranteeKind } from '../model/contracts';
import type { RegistrationField } from '../model/promoter-registration';
import type { PromoterDesk } from '../model/use-promoter-desk';
import { usePromoterRegistration, type PromoterRegistration } from '../model/use-promoter-registration';

const HOMETAX_URL = 'https://www.hometax.go.kr';

export interface PromoterCreatePanelProps {
  isOpen: boolean;
  desk: PromoterDesk;
  onClose(): void;
  onCreated(promoterId: string): void;
}

export function PromoterCreatePanel({ isOpen, desk, onClose, onCreated }: PromoterCreatePanelProps) {
  const registration = usePromoterRegistration({ desk, onClose, onCreated });

  if (!isOpen) return null;
  return (
    <form
      className="widget"
      aria-labelledby="h-create"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void registration.send();
      }}
    >
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-create">파트너사 등록</h2>
      </div>
      <div className="widget-body" style={{ gap: 24 }}>
        <BusinessFields registration={registration} />
        <ContractFields registration={registration} />
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-outline" type="button" onClick={onClose}>취소</button>
          <button className="btn btn-primary" type="submit" disabled={registration.isBusy}>등록</button>
        </div>
      </div>
    </form>
  );
}

function BusinessFields({ registration }: { registration: PromoterRegistration }) {
  const { draft, edit } = registration;
  return (
    <FieldGroup title="사업자 정보" note="사업자등록증에 적힌 그대로 적습니다. 팬에게 보이는 판매자 정보와 정산의 기준이 됩니다.">
      <FieldGrid>
        <RegistrationInput registration={registration} field="legalName" label="상호" hint="예: (주)피켓공연" maxLength={100} />
        <RegistrationInput registration={registration} field="businessRegNo" label="사업자등록번호" hint="숫자 10자리만 적으면 됩니다. 예: 000-00-00000" inputMode="numeric" />
        <RegistrationInput registration={registration} field="representative" label="대표자" hint="예: 홍길동" maxLength={60} />
        <RegistrationInput registration={registration} field="address" label="사업장 주소" hint="예: 서울특별시 중구 세종대로 110" maxLength={200} />
        <RegistrationInput registration={registration} field="phone" label="사업장 전화번호" hint="예: 02-0000-0000" type="tel" maxLength={30} />
        <RegistrationInput registration={registration} field="email" label="사업장 이메일" hint="예: contact@example.com" type="email" maxLength={200} />
        <TextField
          id="promoter-create-mailOrderReportNo"
          label="통신판매업 신고번호"
          optional
          hint="예: 2026-서울중구-0001. 신고 면제면 비웁니다."
          maxLength={60}
          autoComplete="off"
          value={draft.mailOrderReportNo}
          onChange={(e) => edit({ mailOrderReportNo: e.target.value })}
        />
      </FieldGrid>
      <Checkbox
        id="promoter-create-verified"
        label="사업자등록증을 받아 국세청 사업자 상태와 대조했습니다"
        hint="켜지 않아도 등록할 수 있지만 사업자 확인이 '확인 전'으로 남고, 등록한 뒤에는 이 화면에서 바꿀 수 없습니다."
        checked={draft.isVerified}
        onCheckedChange={(isVerified) => edit({ isVerified })}
      />
      <a className="link t-sm" href={HOMETAX_URL} target="_blank" rel="noopener" style={{ alignSelf: 'flex-start' }}>
        국세청 홈택스에서 사업자등록상태 조회(새 창)
      </a>
    </FieldGroup>
  );
}

function ContractFields({ registration }: { registration: PromoterRegistration }) {
  const { draft, edit } = registration;
  return (
    <FieldGroup title="계약 조건" note="첫 계약은 등록과 함께 정해지고 승인 업무를 만들지 않습니다. 이후 변경만 2인 승인입니다.">
      <FieldGrid>
        <RegistrationInput registration={registration} field="rate" label="중개수수료율(%)" hint="판매 대금에서 받는 비율. 예: 8.75" inputMode="decimal" />
        <RegistrationInput registration={registration} field="guarantee" label="계약 보증(%)" hint="회차 예상 매출 대비 비율. 예: 10" inputMode="decimal" />
        <Select
          id="promoter-create-kind"
          label="보증 종류"
          hint="보증을 받는 방법입니다."
          options={[
            { value: 'DEPOSIT', label: '보증금' },
            { value: 'PERFORMANCE_BOND', label: '이행보증보험' },
          ]}
          value={draft.kind}
          onChange={(e) => edit({ kind: e.target.value as GuaranteeKind })}
        />
      </FieldGrid>
    </FieldGroup>
  );
}

interface RegistrationInputProps {
  registration: PromoterRegistration;
  field: RegistrationField;
  label: string;
  hint: string;
  type?: 'text' | 'tel' | 'email';
  inputMode?: 'numeric' | 'decimal';
  maxLength?: number;
}

/** 오류가 날 수 있는 한 줄 칸. 파트너사의 정보라 운영자 자신의 자동 완성을 끈다 */
function RegistrationInput({ registration, field, ...input }: RegistrationInputProps) {
  return (
    <TextField
      {...input}
      id={`promoter-create-${field}`}
      ref={registration.inputRef(field)}
      autoComplete="off"
      value={registration.draft[field]}
      error={registration.errors[field]}
      onChange={(e) => registration.edit({ [field]: e.target.value })}
    />
  );
}

function FieldGroup({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <fieldset className="col" style={{ gap: 12 }}>
      <legend className="t-sm fw-b" style={{ padding: 0, marginBottom: 4 }}>{title}</legend>
      <p className="hint">{note}</p>
      {children}
    </fieldset>
  );
}

function FieldGrid({ children }: { children: ReactNode }) {
  const isPhone = useLayout() === 'phone';
  return <div style={{ display: 'grid', gridTemplateColumns: isPhone ? '1fr' : 'repeat(3,minmax(0,1fr))', gap: 12 }}>{children}</div>;
}
