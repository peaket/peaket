'use client';
// SCR-021 5단계의 한 줄 글 칸. 이름표·오류 표시·잠금이 모든 칸에서 같다.
import { saleReviewFieldId } from '../../model/sale-review-live';

export interface SaleReviewFieldProps {
  /** 칸 이름(오류의 field와 같다) */
  field: string;
  label: string;
  type?: 'text' | 'tel' | 'email';
  maxLength: number;
  autoComplete?: string;
  inputMode?: 'numeric';
  isWide?: boolean;
  value: string;
  disabled: boolean;
  isInvalid: boolean;
  onChange: (value: string) => void;
}

export function SaleReviewField({ field, label, type = 'text', maxLength, autoComplete, inputMode, isWide = false, value, disabled, isInvalid, onChange }: SaleReviewFieldProps) {
  const id = saleReviewFieldId(field);
  return (
    <div className={isWide ? 'field col-span-2' : 'field'}>
      <label className="label" htmlFor={id}>
        {label} <span className="opt">(필수)</span>
      </label>
      <input
        className={`input input-sm${isInvalid ? ' is-error' : ''}`}
        id={id}
        type={type}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete={autoComplete}
        value={value}
        disabled={disabled}
        aria-invalid={isInvalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
