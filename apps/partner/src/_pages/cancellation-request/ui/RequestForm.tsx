'use client';
// SCR-044 '요청 내용' 칸들과 [요청 보내기]. 값과 전송은 use-cancellation-request가 갖는다.
import type { ReactNode } from 'react';
import { Button } from '@peaket/ds/Button';
import { Select } from '@peaket/ds/Select';
import { TextArea } from '@peaket/ds/TextArea';
import { TextField } from '@peaket/ds/TextField';
import type { FaultChoice, RequestField } from '../model/live';
import type { CancellationForm, FieldError } from '../model/use-cancellation-request';
import { FAULT_OPTIONS } from './fault-options';

export interface RequestFormProps {
  /** 회차 고르기. 회차는 아래 요청 상태도 함께 정해 화면이 갖는다 */
  roundSelect: ReactNode;
  form: CancellationForm;
  onChange: (patch: Partial<CancellationForm>) => void;
  fieldError: FieldError | null;
  isSubmitDisabled: boolean;
  /** 관리자가 아니라 보낼 수 없는 까닭 */
  submitBlockedReason?: string;
  onSubmit: () => void;
}

export function RequestForm({ roundSelect, form, onChange, fieldError, isSubmitDisabled, submitBlockedReason, onSubmit }: RequestFormProps) {
  const errorOn = (field: RequestField) => (fieldError?.field === field ? fieldError.message : undefined);
  return (
    <section className="card col gap-3 p-4 md:gap-5 md:p-6" aria-labelledby="cx-form-h">
      <h3 className="t-md fw-b" id="cx-form-h">
        요청 내용
      </h3>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-12 lg:gap-x-6">
        {roundSelect}
        <fieldset className="col lg:col-span-4">
          <legend className="label" style={{ marginBottom: 6 }}>
            요청 종류 (필수)
          </legend>
          <div className="row" style={{ gap: 24, minHeight: 48 }}>
            <label className="check-row" htmlFor="cx-kind-cancel">
              <input className="rd" id="cx-kind-cancel" type="radio" name="cx-kind-live" value="CANCEL" checked={form.kind === 'CANCEL'} onChange={() => onChange({ kind: 'CANCEL' })} />
              취소
            </label>
            <label className="check-row" htmlFor="cx-kind-postpone">
              <input className="rd" id="cx-kind-postpone" type="radio" name="cx-kind-live" value="POSTPONE" checked={form.kind === 'POSTPONE'} onChange={() => onChange({ kind: 'POSTPONE' })} />
              연기
            </label>
          </div>
        </fieldset>
        {form.kind === 'POSTPONE' ? (
          <TextField
            id="cx-when-live"
            label="바뀐 일시 (연기면 필수)"
            type="datetime-local"
            fieldClassName="col-start-2 lg:col-span-4 lg:col-start-auto"
            value={form.newStartsAtLocal}
            onChange={(e) => onChange({ newStartsAtLocal: e.target.value })}
            hint="공연장 시각(KST)으로 적습니다"
            error={errorOn('newStartsAt')}
          />
        ) : null}
        <TextArea
          id="cx-reason-live"
          label="사유 (필수)"
          fieldClassName="col-span-full lg:col-span-12"
          style={{ minHeight: 96 }}
          value={form.reason}
          maxLength={1000}
          onChange={(e) => onChange({ reason: e.target.value })}
          error={errorOn('reason')}
        />
        <TextField
          id="cx-ev-live"
          label="증빙 참조"
          optional
          fieldClassName="lg:col-span-6"
          value={form.evidenceRef}
          maxLength={200}
          onChange={(e) => onChange({ evidenceRef: e.target.value })}
          hint="파일은 받지 않고 증빙을 찾을 수 있는 참조만 받습니다"
          error={errorOn('evidenceRef')}
        />
        <Select
          id="cx-fault-live"
          label="귀책 의견"
          optional
          fieldClassName="lg:col-span-6"
          value={form.faultOpinion}
          onChange={(e) => onChange({ faultOpinion: e.target.value as FaultChoice })}
          options={FAULT_OPTIONS.map((f) => ({ value: f.value, label: f.label }))}
          hint="참고값입니다. 판정은 PEAKET 운영자가 합니다"
        />
      </div>
      <div className="divider" />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
        <p className="t-sm muted">
          연기가 확정되면 환급을 원하는 예매자에게 위약금 없이 전액 환급합니다. 확정과 귀책 판정은 PEAKET이 하고, 확정되면 예매자 전원에게 환불 일정이 안내됩니다.
        </p>
        <Button className="self-end max-md:hidden" size="lg" onClick={onSubmit} disabled={isSubmitDisabled} disabledReason={submitBlockedReason}>
          <i className="ic ic-upload" aria-hidden="true" />
          요청 보내기
        </Button>
      </div>
    </section>
  );
}
