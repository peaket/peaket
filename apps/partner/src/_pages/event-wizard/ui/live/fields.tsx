// 실제 위저드와 등록 정보 고치기의 칸 부품과 오류 표시(CMP-012, 보드 SCR-021의 .error-msg·.error-summary).
import type { ReactNode } from 'react';
import { AGE_RATING_OPTIONS, isSelectableAgeRating } from '../../model/age-rating';
import type { FieldError, WizardDraft } from '../../model/form';

export interface StepProps {
  draft: WizardDraft;
  /** 값을 바꾸고, 그 칸의 오류를 지운다 */
  update: (patch: Partial<WizardDraft>, field: string) => void;
  errorOf: (field: string) => string | undefined;
}

const FIELD_IDS: Record<string, string> = {
  title: 'w-title',
  place: 'w-venue',
  artists: 'w-artist',
  genre: 'w-genre',
  youthHarmful: 'w-youth',
  ageRating: 'w-age',
  runningMinutes: 'w-run',
  producer: 'w-prod',
  aliases: 'w-alias',
  notice: 'w-notice',
  description: 'w-desc',
  images: 'w-images',
  rounds: 'r-add',
  queueOrder: 'n-ord',
  perPersonLimit: 'n-limit-l',
};

/** 오류 칸의 요소 id. 칸을 짚을 수 없으면 undefined */
export function fieldId(field: string): string | undefined {
  const round = /^rounds\.(\d+)(?:\.(\w+))?$/.exec(field);
  if (!round) return FIELD_IDS[field];
  return round[2] ? roundFieldId(Number(round[1]), round[2]) : roundHeadId(Number(round[1]));
}

/** 회차 머리. 어느 칸인지 알 수 없는 회차 오류의 링크가 간다 */
export const roundHeadId = (i: number) => `r-${i}-t`;

export const roundFieldId = (i: number, name: string) => `r-${i}-${name}`;

/** 고른 값 한 줄(공연장·아티스트·다른 이름) */
export const CHIP_STYLE = { gap: 8, padding: '4px 4px 4px 12px', borderRadius: 'var(--r-md)', background: 'var(--surface-muted)' } as const;

/** 짧은 고르기 칸(장르·관람 연령·러닝타임)을 한 줄에 나눠 담는다. 자리가 모자라면 줄을 바꾸고 남는 너비를 나눠 가져 빈자리가 남지 않는다 */
export const SHORT_FIELDS = 'col-span-2 flex flex-wrap items-start gap-4 [&>.field]:flex-[1_1_180px]';

const errorIdOf = (id: string) => `${id}-e`;

/** 입력 요소에 줄 접근성 속성 */
export function errorAttrs(id: string, error: string | undefined, hintId?: string) {
  const describedBy = [hintId, error ? errorIdOf(id) : undefined].filter(Boolean).join(' ');
  return { 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy || undefined } as const;
}

export function FieldMessage({ id, error }: { id: string; error: string | undefined }) {
  if (!error) return null;
  return (
    <span className="error-msg" id={errorIdOf(id)}>
      <i className="ic ic-alert-circle" aria-hidden="true" />
      {error}
    </span>
  );
}

export function FieldLabel({ htmlFor, required, children }: { htmlFor: string; required?: boolean; children: ReactNode }) {
  return (
    <label className="label" htmlFor={htmlFor}>
      {children} <span className="opt">{required ? '(필수)' : '(선택)'}</span>
    </label>
  );
}

export function TextField({
  id,
  label,
  required,
  value,
  error,
  hint,
  maxLength,
  disabled,
  onChange,
  className = 'field',
}: {
  id: string;
  label: string;
  required?: boolean;
  value: string;
  error: string | undefined;
  hint?: string;
  maxLength?: number;
  disabled?: boolean;
  onChange: (value: string) => void;
  className?: string;
}) {
  const hintId = hint ? `${id}-h` : undefined;
  return (
    <div className={className}>
      <FieldLabel htmlFor={id} required={required}>
        {label}
      </FieldLabel>
      <input
        className={error ? 'input is-error' : 'input'}
        id={id}
        type="text"
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        {...errorAttrs(id, error, hintId)}
      />
      {hint ? (
        <span className="hint" id={hintId}>
          {hint}
        </span>
      ) : null}
      <FieldMessage id={id} error={error} />
    </div>
  );
}

interface AgeRatingFieldProps {
  id: string;
  required?: boolean;
  value: string;
  error: string | undefined;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/** 관람 연령(ADR-0507 결정 6). 고를 수 있는 꼴이 아닌 옛 값은 바꾸기 전까지 그대로 보인다 */
export function AgeRatingField({ id, required, value, error, disabled, onChange }: AgeRatingFieldProps) {
  const old = value !== '' && !isSelectableAgeRating(value) ? [value] : [];
  return (
    <div className="field">
      <FieldLabel htmlFor={id} required={required}>
        관람 연령
      </FieldLabel>
      <div className={error ? 'input-group is-error' : 'input-group'}>
        <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} {...errorAttrs(id, error)}>
          <option value="">관람 연령 고르기</option>
          {[...old, ...AGE_RATING_OPTIONS].map((text) => (
            <option key={text} value={text}>
              {text}
            </option>
          ))}
        </select>
        <i className="ic ic-chevron-down" aria-hidden="true" />
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

interface RunningMinutesFieldProps {
  id: string;
  required?: boolean;
  value: string;
  error: string | undefined;
  disabled?: boolean;
  onChange: (value: string) => void;
}

/** 러닝타임. 숫자가 아닌 글자가 섞인 글은 통째로 받지 않는다('1.5'에서 점만 빼면 15가 된다) */
export function RunningMinutesField({ id, required, value, error, disabled, onChange }: RunningMinutesFieldProps) {
  const unitId = `${id}-u`;
  return (
    <div className="field">
      <FieldLabel htmlFor={id} required={required}>
        러닝타임
      </FieldLabel>
      <div className={error ? 'input-group is-error' : 'input-group'}>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          maxLength={4}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const text = e.target.value.trim();
            if (/^\d*$/.test(text)) onChange(text);
          }}
          {...errorAttrs(id, error, unitId)}
        />
        <span className="t-sm muted" id={unitId}>
          분
        </span>
      </div>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

function errorText(e: FieldError): string {
  const round = /^rounds\.(\d+)/.exec(e.field);
  return round ? `${Number(round[1]) + 1}회차: ${e.message}` : e.message;
}

/** 오류 요약(CMP-012). 칸을 짚을 수 있으면 그 칸으로 가는 링크를 단다 */
export function ErrorSummary({ errors, refCallback }: { errors: readonly FieldError[]; refCallback: (el: HTMLDivElement | null) => void }) {
  if (errors.length === 0) return null;
  const onlyForm = errors.every((e) => e.field === 'form');
  return (
    <div className="error-summary" role="alert" aria-labelledby="l-err-t" tabIndex={-1} ref={refCallback}>
      <strong className="row" id="l-err-t" style={{ gap: 6 }}>
        <i className="ic ic-alert-circle tx-danger" aria-hidden="true" />
        {onlyForm ? '공연 등록을 마치지 못했습니다' : `${errors.length}건을 고쳐야 넘어갈 수 있습니다`}
      </strong>
      {errors.map((e) => {
        const id = fieldId(e.field);
        return id ? (
          <a key={e.field} href={`#${id}`}>
            {errorText(e)}
          </a>
        ) : (
          <span key={e.field}>{errorText(e)}</span>
        );
      })}
    </div>
  );
}
