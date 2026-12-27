'use client';
// CMP-007 OTPField. 인증 앱 코드 6자리의 라벨·안내·오류와 입력 칸(OTPInput). 라벨 기본은 '인증 앱 코드 6자리'다.
import { forwardRef, type ReactNode } from 'react';
import { Field, fieldControlProps, type FieldBaseProps } from '../Field/Field';
import { OTPInput, type OTPInputProps } from './OTPInput';

export interface OTPFieldProps
  extends Omit<OTPInputProps, 'id'>,
    Omit<FieldBaseProps, 'label'> {
  label?: ReactNode;
  fieldClassName?: string;
}

export const OTPField = forwardRef<HTMLInputElement, OTPFieldProps>(function OTPField(
  {
    id,
    label = '인증 앱 코드 6자리',
    hint,
    error,
    optional,
    requiredMark,
    hideLabel,
    fieldClassName,
    'aria-describedby': describedBy,
    ...rest
  },
  ref,
) {
  const aria = fieldControlProps({ id, hint, error, describedBy });
  return (
    <Field
      id={id}
      label={label}
      hint={hint}
      error={error}
      optional={optional}
      requiredMark={requiredMark}
      hideLabel={hideLabel}
      className={fieldClassName}
    >
      <OTPInput ref={ref} {...aria} {...rest} />
    </Field>
  );
});
