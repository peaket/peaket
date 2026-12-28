// 상품 폼의 칸 부품(이름표는 부르는 쪽이 단다)
import type { ReactNode, SelectHTMLAttributes } from 'react';

export interface FormSelectProps extends Pick<SelectHTMLAttributes<HTMLSelectElement>, 'aria-describedby' | 'aria-invalid'> {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  children: ReactNode;
}

export function FormSelect({ id, value, onChange, disabled, children, ...aria }: FormSelectProps) {
  return (
    <div className="input-group">
      <select id={id} style={{ width: '100%', minWidth: 0 }} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} {...aria}>
        {children}
      </select>
      <i className="ic ic-chevron-down" aria-hidden="true" />
    </div>
  );
}

export function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <span className="error-msg" id={id} role="alert">
      <i className="ic ic-alert-circle" aria-hidden="true" />
      {children}
    </span>
  );
}

/** 칸에 오류와 도움말을 잇는 속성 */
export function invalidProps(errorId: string, error: string | undefined, hintId?: string) {
  const describedBy = [error ? errorId : undefined, hintId].filter(Boolean).join(' ');
  return { 'aria-invalid': error ? (true as const) : undefined, 'aria-describedby': describedBy || undefined };
}
