// 1단계 기본 정보(실제 입력, ADR-0245). 배치는 퍼블리싱 화면(StepBasic)과 같다. 공연 설명은 HOT-185, 포스터·상세 이미지는 HOT-190(ADR-0257 결정 4)이 잇는다.
import { useCallback, useState, type KeyboardEvent } from 'react';
import { isEmptyDoc, type PeaketDoc } from '@/features/rich-text/doc';
import { GENRES, kopisRows } from '../../model/fixtures';
import { ALIAS_MAX, kopisStatus, type WizardDraft } from '../../model/form';
import { ArtistField } from './ArtistField';
import { DescriptionEditor } from './DescriptionEditor';
import { AgeRatingField, CHIP_STYLE, errorAttrs, FieldLabel, FieldMessage, RunningMinutesField, SHORT_FIELDS, TextField, type StepProps } from './fields';
import { ImageField, type ImageFieldProps } from './ImageField';
import { PlaceField } from './PlaceField';

const KOPIS_BADGE = { 입력됨: 'badge badge-success', '입력 필요': 'badge badge-warning', 자동: 'badge', '비어 있음': 'badge' } as const;

/** 한글 조합을 끝내는 Enter를 빼고 Enter면 부른다 */
function onEnter(run: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    run();
  };
}

function AliasField({ draft, update, errorOf }: StepProps) {
  const [value, setValue] = useState('');
  const error = errorOf('aliases');
  const full = draft.aliases.length >= ALIAS_MAX;

  function add() {
    const name = value.trim();
    if (name === '' || full || draft.aliases.includes(name)) return;
    update({ aliases: [...draft.aliases, name] }, 'aliases');
    setValue('');
  }

  return (
    <div className="field col-span-2">
      <FieldLabel htmlFor="w-alias">다른 이름(영문 표기 등)</FieldLabel>
      {draft.aliases.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label={`적은 다른 이름 ${draft.aliases.length}개`}>
          {draft.aliases.map((a) => (
            <li key={a} className="row" style={CHIP_STYLE}>
              <span className="t-sm grow">{a}</span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                aria-label={`다른 이름 ${a} 지우기`}
                onClick={() => {
                  update({ aliases: draft.aliases.filter((x) => x !== a) }, 'aliases');
                  document.getElementById('w-alias')?.focus();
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
          id="w-alias"
          type="text"
          placeholder="다른 이름 더하기"
          value={value}
          maxLength={100}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onEnter(add)}
          onBlur={add}
          {...errorAttrs('w-alias', error, 'w-alias-h')}
        />
        <button className="btn btn-outline" type="button" style={{ minHeight: 48 }} disabled={full} onClick={add}>
          더하기
        </button>
      </div>
      <span className="hint" id="w-alias-h">
        {ALIAS_MAX}개까지 · 검색에만 쓰입니다({draft.aliases.length}/{ALIAS_MAX})
      </span>
      <FieldMessage id="w-alias" error={error} />
    </div>
  );
}

/** 좌석 하나에 표 하나를 파는 바탕이라 받지 못하는 공연. 다 적은 뒤에 알지 않게 맨 앞에서 알린다 */
function NotSupportedNotice() {
  return (
    <div className="banner banner-info" role="note" aria-label="등록할 수 없는 공연">
      <i className="ic ic-info" aria-hidden="true" />
      <div>
        <span className="banner-title">스탠딩(자유석) 공연은 등록할 수 없습니다</span>
        <div className="banner-body">모든 좌석을 지정석으로 팝니다. 번호순으로 입장하는 공연과, 입장할 때 예매자와 관람자가 같은 사람인지 확인해야 하는 공연도 받지 못합니다.</div>
      </div>
    </div>
  );
}

/** 위저드가 들고 있는 이미지 파일 상태(탭 메모리) */
export type ImageMedia = Pick<ImageFieldProps, 'files' | 'attach' | 'drop'>;

export function LiveStepBasic(props: StepProps & { onApiError: (e: unknown) => void; media: ImageMedia }) {
  const { draft, update, errorOf, onApiError, media } = props;
  const onDescription = useCallback((doc: PeaketDoc) => update({ description: isEmptyDoc(doc) ? null : doc }, 'description'), [update]);
  const status = kopisStatus(draft);
  const genreError = errorOf('genre');
  const noticeError = errorOf('notice');
  return (
    <div className="grid items-start gap-5 lg:grid-cols-12 xl:grid-cols-3 xl:gap-6">
      <section className="card pad-lg col lg:col-span-6 xl:col-span-2" style={{ gap: 16 }} aria-labelledby="h-basic">
        <div className="section-title">
          <h2 id="h-basic">기본 정보</h2>
        </div>
        <NotSupportedNotice />
        <div className="grid grid-cols-2" style={{ gap: 16 }}>
          <TextField className="field col-span-2" id="w-title" label="공연명" required value={draft.title} error={errorOf('title')} onChange={(title) => update({ title }, 'title')} />
          <PlaceField
            id="w-venue"
            place={draft.place}
            error={errorOf('place')}
            hint="공연예술통합전산망으로 보내는 항목입니다"
            onChange={(place) => update({ place }, 'place')}
            onSearchError={onApiError}
          />
          <ArtistField id="w-artist" artists={draft.artists} error={errorOf('artists')} onChange={(artists) => update({ artists }, 'artists')} onSearchError={onApiError} />
          <div className={SHORT_FIELDS}>
            <div className="field">
              <FieldLabel htmlFor="w-genre" required>
                장르
              </FieldLabel>
              <div className={genreError ? 'input-group is-error' : 'input-group'}>
                <select id="w-genre" value={draft.genre} onChange={(e) => update({ genre: e.target.value }, 'genre')} {...errorAttrs('w-genre', genreError)}>
                  <option value="">장르 고르기</option>
                  {GENRES.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
                <i className="ic ic-chevron-down" aria-hidden="true" />
              </div>
              <FieldMessage id="w-genre" error={genreError} />
            </div>
            <div className="field">
              <FieldLabel htmlFor="w-youth" required>
                청소년 유해 공연인가요?
              </FieldLabel>
              <div className={errorOf('youthHarmful') ? 'input-group is-error' : 'input-group'}>
                <select id="w-youth" value={draft.youthHarmful} onChange={(e) => update({ youthHarmful: e.target.value as WizardDraft['youthHarmful'] }, 'youthHarmful')} {...errorAttrs('w-youth', errorOf('youthHarmful'))}>
                  <option value="">고르기</option>
                  <option value="NO">해당하지 않음</option>
                  <option value="YES">해당함(판매할 수 없음)</option>
                </select>
                <i className="ic ic-chevron-down" aria-hidden="true" />
              </div>
              <FieldMessage id="w-youth" error={errorOf('youthHarmful')} />
              <span className="t-xs muted">청소년보호법의 청소년유해매체물에 해당하는 공연을 말합니다</span>
            </div>
            <AgeRatingField id="w-age" required value={draft.ageRating} error={errorOf('ageRating')} onChange={(ageRating) => update({ ageRating }, 'ageRating')} />
            <RunningMinutesField id="w-run" required value={draft.runningMinutes} error={errorOf('runningMinutes')} onChange={(runningMinutes) => update({ runningMinutes }, 'runningMinutes')} />
          </div>
          <TextField
            className="field col-span-2"
            id="w-prod"
            label="기획사·제작사"
            required
            hint="공연예술통합전산망으로 보내는 항목입니다"
            value={draft.producer}
            error={errorOf('producer')}
            onChange={(producer) => update({ producer }, 'producer')}
          />
          <AliasField {...props} />
        </div>
        <div className="field">
          <span className="label" id="w-desc-l">
            공연 설명 <span className="opt">(선택)</span>
          </span>
          <DescriptionEditor id="w-desc" labelledBy="w-desc-l" initial={draft.description} onChange={onDescription} error={errorOf('description')} />
        </div>
        <div className="field">
          <FieldLabel htmlFor="w-notice">안내 사항</FieldLabel>
          <textarea
            className={noticeError ? 'textarea is-error' : 'textarea'}
            id="w-notice"
            placeholder="예: 촬영 가능 여부, 늦게 도착했을 때의 입장 안내"
            style={{ minHeight: 88 }}
            value={draft.notice}
            onChange={(e) => update({ notice: e.target.value }, 'notice')}
            {...errorAttrs('w-notice', noticeError, 'w-notice-h')}
          />
          <span className="hint" id="w-notice-h">
            공연예술통합전산망으로 보내는 항목입니다
          </span>
          <FieldMessage id="w-notice" error={noticeError} />
        </div>
        {/* 처음부터 다시 하면 넘침 안내도 처음으로 돌린다 */}
        <ImageField images={draft.images} onImages={(images) => update({ images }, 'images')} error={errorOf('images')} {...media} />
      </section>

      <section className="card pad-lg col lg:col-span-6 xl:col-span-1" style={{ gap: 12 }} aria-labelledby="h-kopis">
        <div className="col" style={{ gap: 4 }}>
          <div className="section-title">
            <h2 id="h-kopis">공연예술통합전산망 10개 항목 확인</h2>
          </div>
          <p className="t-sm muted">공연법 시행규칙 §2의 항목을 1일 단위로 보냅니다</p>
        </div>
        <div className="table-wrap">
          <table className="table dense" style={{ tableLayout: 'fixed' }}>
            <caption className="sr-only">공연예술통합전산망으로 보내는 10개 항목과 채우는 곳, 입력 상태</caption>
            <thead>
              <tr>
                <th scope="col" style={{ width: '36%' }}>
                  항목
                </th>
                <th scope="col" style={{ width: '40%' }}>
                  채우는 곳
                </th>
                <th scope="col" style={{ width: '24%' }}>
                  상태
                </th>
              </tr>
            </thead>
            <tbody>
              {kopisRows.map((r) => {
                const s = status[r.item] ?? r.status;
                return (
                  <tr key={r.item}>
                    <td>{r.item}</td>
                    <td className="muted">{r.source}</td>
                    <td>
                      <span className={KOPIS_BADGE[s]}>{s}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
