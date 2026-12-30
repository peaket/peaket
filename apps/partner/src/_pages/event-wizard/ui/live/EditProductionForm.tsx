'use client';
// SCR-021 등록 정보(수정)의 입력 칸. 재승인 대상이 아니라 저장하면 바로 공개되는 칸들이다(ADR-0198 결정 1, ADR-0696).
// 이미지와 회차는 같은 화면의 EditImages·EditRoundTimes가 따로 저장하고(ADR-0507 결정 4), 좌석맵·판매 정책은 각자 화면이 맡는다(ADR-0198 결정 1).
// 승인 이력이 있는 공연의 공연장은 읽기 전용이다(같은 공연장·배치본, ADR-0093).
import { useCallback, useState, type KeyboardEvent } from 'react';
import { isEmptyDoc, type PeaketDoc } from '@/features/rich-text/doc';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { EDIT_LIMITS, editFieldId, GENRE_OPTIONS, type EditDraft, type EditField, type EditFieldError } from '../../model/edit-draft';
import { placeText } from '../../model/edit-live';
import { ArtistField } from './ArtistField';
import { DescriptionEditor } from './DescriptionEditor';
import { AgeRatingField, CHIP_STYLE, errorAttrs, FieldLabel, FieldMessage, RunningMinutesField, SHORT_FIELDS, TextField } from './fields';
import { PlaceField } from './PlaceField';

export interface EditProductionFormProps {
  detail: PartnerProductionOverview;
  draft: EditDraft;
  /** 승인 이력이 있어 공연장을 바꿀 수 없는가 */
  placeLocked: boolean;
  errors: readonly EditFieldError[];
  changedCount: number;
  dirty: boolean;
  busy: boolean;
  saved: boolean;
  onUpdate: (patch: Partial<EditDraft>, field: EditField) => void;
  onSave: () => void;
  onReset: () => void;
  /** 공연장·아티스트 찾기가 실패했을 때(화면은 한 줄 안내만 보인다) */
  onSearchError: (e: unknown) => void;
}

const fieldId = (field: EditField) => editFieldId(field) ?? 'e-form';

/** 한글 조합을 끝내는 Enter를 빼고 Enter면 부른다 */
function onEnter(run: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    run();
  };
}

function ErrorSummary({ errors }: { errors: readonly EditFieldError[] }) {
  if (errors.length === 0) return null;
  return (
    <div className="error-summary" role="alert" aria-labelledby="e-err-t" tabIndex={-1}>
      <strong className="row" id="e-err-t" style={{ gap: 6 }}>
        <i className="ic ic-alert-circle tx-danger" aria-hidden="true" />
        저장하지 못했습니다 · 고칠 항목 {errors.length}건
      </strong>
      {errors.map((e) => {
        const id = editFieldId(e.field);
        return id ? (
          <a key={`${e.field}-${e.message}`} href={`#${id}`}>
            {e.message}
          </a>
        ) : (
          <span key={`${e.field}-${e.message}`}>{e.message}</span>
        );
      })}
    </div>
  );
}

/** 승인 기록이 있는 공연의 공연장(읽기만) */
function LockedPlace({ detail, error }: { detail: EditProductionFormProps['detail']; error: string | undefined }) {
  const id = fieldId('place');
  return (
    <div className="field col-span-2">
      <span className="label" id={`${id}-l`}>
        공연장 <span className="opt">(바꿀 수 없음)</span>
      </span>
      <div className="row" style={CHIP_STYLE}>
        <span className="t-sm grow" id={id} tabIndex={-1} aria-labelledby={`${id}-l`}>
          {placeText(detail)}
        </span>
        <span className="badge badge-warning">승인 기록</span>
      </div>
      <span className="hint">판매 승인 기록이 있는 공연은 공연장을 바꿀 수 없습니다. 다른 칸만 저장해 주세요.</span>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

function AliasField({ draft, error, busy, onUpdate }: Pick<EditProductionFormProps, 'draft' | 'busy' | 'onUpdate'> & { error: string | undefined }) {
  const [value, setValue] = useState('');
  const id = fieldId('aliases');
  const full = draft.aliases.length >= EDIT_LIMITS.aliases;

  function add() {
    const name = value.trim();
    if (busy || name === '' || full || draft.aliases.some((a) => a.trim() === name)) return;
    onUpdate({ aliases: [...draft.aliases, name] }, 'aliases');
    setValue('');
  }

  return (
    <div className="field col-span-2">
      <FieldLabel htmlFor={id}>다른 이름(영문 표기 등)</FieldLabel>
      {draft.aliases.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label={`적은 다른 이름 ${draft.aliases.length}개`}>
          {draft.aliases.map((a) => (
            <li key={a} className="row" style={CHIP_STYLE}>
              <span className="t-sm grow">{a}</span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                aria-label={`다른 이름 ${a} 지우기`}
                disabled={busy}
                onClick={() => {
                  onUpdate({ aliases: draft.aliases.filter((x) => x !== a) }, 'aliases');
                  document.getElementById(id)?.focus();
                }}
              >
                지우기
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="row" style={{ gap: 8 }}>
        <input
          className={error ? 'input grow is-error' : 'input grow'}
          id={id}
          type="text"
          placeholder="다른 이름 더하기"
          value={value}
          maxLength={EDIT_LIMITS.alias}
          disabled={busy}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onEnter(add)}
          onBlur={add}
          {...errorAttrs(id, error, `${id}-h`)}
        />
        <button className="btn btn-outline" type="button" style={{ minHeight: 48 }} disabled={busy || full} onClick={add}>
          더하기
        </button>
      </div>
      <span className="hint" id={`${id}-h`}>
        {EDIT_LIMITS.aliases}개까지 · 검색에만 쓰입니다({draft.aliases.length}/{EDIT_LIMITS.aliases})
      </span>
      <FieldMessage id={id} error={error} />
    </div>
  );
}

/** 기획사·공연 설명·안내 사항. 편집기는 적는 동안 문서를 새로 만들지 않게 처음 값만 받는다 */
function TextFields({ draft, busy, errorOf, onUpdate }: Pick<EditProductionFormProps, 'draft' | 'busy' | 'onUpdate'> & { errorOf: (field: EditField) => string | undefined }) {
  const [initial] = useState(draft.description);
  const onDescription = useCallback((doc: PeaketDoc) => onUpdate({ description: isEmptyDoc(doc) ? null : doc }, 'description'), [onUpdate]);
  const descriptionId = fieldId('description');
  const noticeId = fieldId('notice');
  const noticeError = errorOf('notice');
  return (
    <>
      <TextField
        id={fieldId('producer')}
        label="기획사·제작사"
        required
        hint="판매 승인을 요청할 때 있어야 합니다"
        maxLength={EDIT_LIMITS.producer}
        disabled={busy}
        value={draft.producer}
        error={errorOf('producer')}
        onChange={(producer) => onUpdate({ producer }, 'producer')}
      />
      <div className="field" inert={busy}>
        <span className="label" id={`${descriptionId}-l`}>
          공연 설명 <span className="opt">(선택)</span>
        </span>
        <DescriptionEditor id={descriptionId} labelledBy={`${descriptionId}-l`} initial={initial} onChange={onDescription} error={errorOf('description')} />
      </div>
      <div className="field">
        <FieldLabel htmlFor={noticeId}>안내 사항</FieldLabel>
        <textarea
          className={noticeError ? 'textarea is-error' : 'textarea'}
          id={noticeId}
          style={{ minHeight: 88 }}
          maxLength={EDIT_LIMITS.notice}
          disabled={busy}
          value={draft.notice}
          onChange={(e) => onUpdate({ notice: e.target.value }, 'notice')}
          {...errorAttrs(noticeId, noticeError)}
        />
        <FieldMessage id={noticeId} error={noticeError} />
      </div>
    </>
  );
}

export function EditProductionForm(props: EditProductionFormProps) {
  const { detail, draft, placeLocked, errors, changedCount, dirty, busy, saved, onUpdate, onSave, onReset, onSearchError } = props;
  const errorOf = (field: EditField) => errors.find((e) => e.field === field)?.message;

  return (
    <section className="card pad-lg col" style={{ gap: 14 }} aria-labelledby="h-info">
      <div className="section-title">
        <h2 id="h-info">등록 정보</h2>
        <span className="t-xs muted">{dirty ? '바꾼 칸만 저장합니다' : '바꾼 칸이 없습니다'}</span>
      </div>
      <ErrorSummary errors={errors} />
      <div className="grid grid-cols-2" style={{ gap: 16 }}>
        <TextField
          className="field col-span-2"
          id={fieldId('title')}
          label="공연명"
          required
          maxLength={EDIT_LIMITS.title}
          disabled={busy}
          value={draft.title}
          error={errorOf('title')}
          onChange={(title) => onUpdate({ title }, 'title')}
        />
        <div className={SHORT_FIELDS}>
          <div className="field">
            <FieldLabel htmlFor={fieldId('genre')} required>
              장르
            </FieldLabel>
            <div className={errorOf('genre') ? 'input-group is-error' : 'input-group'}>
              <select
                id={fieldId('genre')}
                value={draft.genre}
                disabled={busy}
                onChange={(e) => onUpdate({ genre: e.target.value }, 'genre')}
                {...errorAttrs(fieldId('genre'), errorOf('genre'))}
              >
                <option value="">장르 고르기</option>
                {GENRE_OPTIONS.map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
              <i className="ic ic-chevron-down" aria-hidden="true" />
            </div>
            <FieldMessage id={fieldId('genre')} error={errorOf('genre')} />
          </div>
          <AgeRatingField
            id={fieldId('ageRating')}
            disabled={busy}
            value={draft.ageRating}
            error={errorOf('ageRating')}
            onChange={(ageRating) => onUpdate({ ageRating }, 'ageRating')}
          />
          <RunningMinutesField
            id={fieldId('runningMinutes')}
            disabled={busy}
            value={draft.runningMinutes}
            error={errorOf('runningMinutes')}
            onChange={(runningMinutes) => onUpdate({ runningMinutes }, 'runningMinutes')}
          />
        </div>
        {placeLocked ? (
          <LockedPlace detail={detail} error={errorOf('place')} />
        ) : (
          <PlaceField id={fieldId('place')} place={draft.place} error={errorOf('place')} disabled={busy} onChange={(place) => onUpdate({ place }, 'place')} onSearchError={onSearchError} />
        )}
        <ArtistField id={fieldId('artists')} artists={draft.artists} error={errorOf('artists')} disabled={busy} onChange={(artists) => onUpdate({ artists }, 'artists')} onSearchError={onSearchError} />
        <AliasField {...props} error={errorOf('aliases')} />
      </div>
      <TextFields {...props} errorOf={errorOf} />
      <p className="t-sm muted">저장하면 공개된 내용이 바로 바뀝니다. 좌석맵·판매 정책은 각자 화면에서 저장하고, 이미지와 회차는 아래에서 따로 저장합니다.</p>
      <div className="row between wrap" style={{ gap: 8 }}>
        <span className="t-sm muted">{dirty ? `바꾼 칸 ${changedCount}개` : '바꾼 칸이 없습니다'}</span>
        <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
          {saved ? (
            <span className="badge badge-success" role="status">
              저장됨
            </span>
          ) : null}
          <button className="btn btn-outline" type="button" onClick={onReset} disabled={!dirty || busy}>
            되돌리기
          </button>
          <button className="btn btn-primary" type="button" onClick={onSave} disabled={!dirty || busy} aria-busy={busy || undefined}>
            {busy ? '저장하는 중…' : '저장'}
          </button>
        </div>
      </div>
    </section>
  );
}
