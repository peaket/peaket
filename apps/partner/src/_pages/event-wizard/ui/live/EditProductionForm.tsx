'use client';
// SCR-021 등록 정보(수정)의 입력 칸. 공연명·장르·관람 연령·러닝타임·공연장·아티스트·다른 이름만 다룬다.
// 회차·이미지·좌석맵·판매 정책은 이 화면이 저장하지 않고 각자 화면이 맡는다(ADR-0198 결정 1).
// 승인 이력이 있는 공연의 공연장은 읽기 전용이다(같은 공연장·배치본, ADR-0093).
import { useState, type KeyboardEvent } from 'react';
import type { PartnerProductionOverview } from '@/shared/api/partner-live';
import { EDIT_LIMITS, editFieldId, GENRE_OPTIONS, placeText, type EditArtist, type EditDraft, type EditField, type EditFieldError, type EditPlace } from '../../model/edit-live';
import { searchArtists, searchPlaces, type NameHit } from '../../model/wizard-api';
import { NameSearch } from '../parts/NameSearch';
import { errorAttrs, FieldLabel, FieldMessage, TextField } from './fields';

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

const CHIP_STYLE = { gap: 8, padding: '4px 4px 4px 12px', borderRadius: 'var(--r-md)', background: 'var(--surface-muted)' } as const;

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

function PlaceField({ detail, draft, placeLocked, error, busy, onUpdate, onSearchError }: Pick<EditProductionFormProps, 'detail' | 'draft' | 'placeLocked' | 'busy' | 'onUpdate' | 'onSearchError'> & { error: string | undefined }) {
  const id = fieldId('place');
  if (placeLocked) {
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
  const place = draft.place;
  const set = (next: EditPlace | null) => {
    if (!busy) onUpdate({ place: next }, 'place');
  };
  return (
    <div className="field col-span-2">
      <FieldLabel htmlFor={id} required>
        공연장
      </FieldLabel>
      {place?.kind === 'picked' ? (
        <div key="picked" className="row" style={CHIP_STYLE}>
          <span className="t-sm grow" id={id} tabIndex={-1}>
            {place.name}
          </span>
          <button className="btn btn-ghost btn-sm" type="button" aria-label={`공연장 ${place.name} 바꾸기`} onClick={() => set(null)} disabled={busy}>
            바꾸기
          </button>
        </div>
      ) : place?.kind === 'new' ? (
        <div key="new" className="col" style={{ gap: 8 }}>
          <input
            className={error ? 'input is-error' : 'input'}
            id={id}
            type="text"
            placeholder="새 공연장 이름"
            aria-label="새 공연장 이름"
            value={place.name}
            maxLength={EDIT_LIMITS.placeName}
            disabled={busy}
            onChange={(e) => set({ ...place, name: e.target.value })}
            {...errorAttrs(id, error)}
          />
          <input
            className="input"
            id={`${id}-address`}
            type="text"
            placeholder="도로명 주소"
            aria-label="새 공연장 도로명 주소"
            value={place.address}
            maxLength={EDIT_LIMITS.placeAddress}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-e` : undefined}
            onChange={(e) => set({ ...place, address: e.target.value })}
          />
          <button className="btn btn-text" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => set(null)} disabled={busy}>
            목록에서 찾기
          </button>
        </div>
      ) : (
        <div key="search" className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <NameSearch
            inputId={id}
            placeholder="공연장 찾기"
            listLabel="공연장 후보"
            emptyText="찾는 공연장이 없으면 새 공연장을 요청해 주세요"
            describedBy={error ? `${id}-e` : undefined}
            invalid={!!error}
            search={searchPlaces}
            onError={onSearchError}
            onPick={(h: NameHit) => set({ kind: 'picked', id: h.id, name: h.name })}
          />
          <button className="btn btn-outline" type="button" style={{ minHeight: 48 }} onClick={() => set({ kind: 'new', name: '', address: '' })} disabled={busy}>
            새 공연장 요청
          </button>
        </div>
      )}
      <FieldMessage id={id} error={error} />
      <span className="hint">공연장을 바꾸면 좌석맵·회차 배치를 다시 확인해야 할 수 있습니다.</span>
    </div>
  );
}

function ArtistField({ draft, error, busy, onUpdate, onSearchError }: Pick<EditProductionFormProps, 'draft' | 'busy' | 'onUpdate' | 'onSearchError'> & { error: string | undefined }) {
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const id = fieldId('artists');
  const full = draft.artists.length >= EDIT_LIMITS.artists;
  const add = (next: EditArtist) => {
    if (!busy) onUpdate({ artists: [...draft.artists, next] }, 'artists');
  };

  function addNew() {
    const name = newName.trim();
    if (busy || name === '' || full || draft.artists.some((a) => !a.artistId && a.name.trim() === name)) return;
    add({ name });
    setNewName('');
  }

  return (
    <div className="field max-lg:col-span-2">
      <FieldLabel htmlFor={id} required>
        아티스트
      </FieldLabel>
      {draft.artists.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label={`더한 아티스트 ${draft.artists.length}명`}>
          {draft.artists.map((a, i) => (
            <li key={a.artistId ?? `new-${a.name}`} className="row" style={CHIP_STYLE}>
              <span className="t-sm grow">
                {a.name}
                {a.artistId ? null : <span className="t-xs muted"> (새 이름)</span>}
              </span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                aria-label={`아티스트 ${a.name} 지우기`}
                disabled={busy}
                onClick={() => {
                  onUpdate({ artists: draft.artists.filter((_, n) => n !== i) }, 'artists');
                  document.getElementById(id)?.focus();
                }}
              >
                지우기
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <NameSearch
        inputId={id}
        placeholder="아티스트 찾기"
        listLabel="아티스트 후보"
        emptyText="찾는 이름이 없으면 새 이름으로 더해 주세요"
        describedBy={error ? `${id}-e` : undefined}
        invalid={!!error}
        search={searchArtists}
        onError={onSearchError}
        onPick={(h) => {
          if (!full && !draft.artists.some((a) => a.artistId === h.id)) add({ artistId: h.id, name: h.name });
        }}
      />
      {adding ? (
        <div className="row" style={{ gap: 8 }}>
          <input
            className="input grow"
            type="text"
            placeholder="새 아티스트 이름"
            aria-label="새 아티스트 이름"
            value={newName}
            maxLength={EDIT_LIMITS.artistName}
            disabled={busy}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- '새 이름'을 누른 뒤에만 그려진다
            autoFocus
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={onEnter(addNew)}
            onBlur={addNew}
          />
          <button className="btn btn-outline" type="button" style={{ minHeight: 48 }} disabled={busy || full} onClick={addNew}>
            더하기
          </button>
        </div>
      ) : (
        <button className="btn btn-text" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setAdding(true)} disabled={busy}>
          <i className="ic ic-plus" aria-hidden="true" />새 이름
        </button>
      )}
      <FieldMessage id={id} error={error} />
      <span className="hint">보이는 순서대로 저장됩니다. 같은 아티스트를 두 번 더할 수 없습니다({draft.artists.length}/{EDIT_LIMITS.artists}).</span>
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

export function EditProductionForm(props: EditProductionFormProps) {
  const { draft, errors, changedCount, dirty, busy, saved, onUpdate, onSave, onReset } = props;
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
        <div className="field max-lg:col-span-2">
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
        <TextField
          id={fieldId('ageRating')}
          label="관람 연령"
          placeholder="예: 만 7세 이상"
          maxLength={EDIT_LIMITS.ageRating}
          disabled={busy}
          value={draft.ageRating}
          error={errorOf('ageRating')}
          onChange={(ageRating) => onUpdate({ ageRating }, 'ageRating')}
        />
        <TextField
          id={fieldId('runningMinutes')}
          label="러닝타임(분)"
          inputMode="numeric"
          maxLength={String(EDIT_LIMITS.runningMinutes.max).length}
          disabled={busy}
          value={draft.runningMinutes}
          error={errorOf('runningMinutes')}
          onChange={(runningMinutes) => onUpdate({ runningMinutes }, 'runningMinutes')}
        />
        <PlaceField {...props} error={errorOf('place')} />
        <ArtistField {...props} error={errorOf('artists')} />
        <AliasField {...props} error={errorOf('aliases')} />
      </div>
      <p className="t-sm muted">회차·이미지·좌석맵·판매 정책은 각자 화면에서 저장합니다. 이 화면은 등록 정보 일곱 칸만 바꿉니다.</p>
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
