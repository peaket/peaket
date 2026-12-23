// 아티스트 칸(등록·등록 정보 고치기 공통, ADR-0507 결정 7). 칸 하나에 이름을 적어 더하고, 이미 등록된 아티스트는 같은 칸의 후보에서 고른다.
import { ARTIST_MAX, type ArtistChoice } from '../../model/form';
import { searchArtists } from '../../model/wizard-api';
import { NameSearch, type AddResult } from '../parts/NameSearch';
import { CHIP_STYLE, errorAttrs, FieldLabel, FieldMessage } from './fields';

const ARTIST_NAME_MAX = 100;

export interface ArtistFieldProps {
  id: string;
  artists: readonly ArtistChoice[];
  error: string | undefined;
  disabled?: boolean;
  onChange: (artists: ArtistChoice[]) => void;
  onSearchError: (e: unknown) => void;
}

export function ArtistField({ id, artists, error, disabled, onChange, onSearchError }: ArtistFieldProps) {
  const full = artists.length >= ARTIST_MAX;
  const hintId = `${id}-h`;

  /** 등록된 아티스트끼리는 ID로, 직접 적은 이름끼리는 글자로 겹침을 본다 */
  const isSame = (a: ArtistChoice, b: ArtistChoice) => (a.artistId || b.artistId ? a.artistId === b.artistId : a.name.trim() === b.name.trim());
  function add(next: ArtistChoice): AddResult {
    if (full) return `아티스트는 ${ARTIST_MAX}명까지 더할 수 있습니다`;
    if (artists.some((a) => isSame(a, next))) return `${next.name}은(는) 이미 더했습니다`;
    onChange([...artists, next]);
    return null;
  }

  return (
    <div className="field max-lg:col-span-2">
      <FieldLabel htmlFor={id} required>
        아티스트
      </FieldLabel>
      {artists.length > 0 ? (
        <ul className="col" style={{ gap: 6 }} aria-label={`더한 아티스트 ${artists.length}명`}>
          {artists.map((a, i) => (
            <li key={a.artistId ?? `new-${a.name}`} className="row" style={CHIP_STYLE}>
              <span className="t-sm grow">
                {a.name}
                {a.artistId ? null : <span className="t-xs muted"> (직접 입력)</span>}
              </span>
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                aria-label={`아티스트 ${a.name} 지우기`}
                disabled={disabled}
                onClick={() => {
                  onChange(artists.filter((_, n) => n !== i));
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
        placeholder="아티스트 이름"
        listLabel="등록된 아티스트"
        emptyText="등록된 아티스트가 아닙니다. 적은 이름 그대로 더할 수 있습니다"
        describedBy={errorAttrs(id, error, hintId)['aria-describedby']}
        invalid={!!error}
        disabled={disabled}
        freeText={{ maxLength: ARTIST_NAME_MAX, full, onAdd: (name) => add({ name }) }}
        search={searchArtists}
        onError={onSearchError}
        onPick={(h) => add({ artistId: h.id, name: h.name })}
      />
      <FieldMessage id={id} error={error} />
      <span className="hint" id={hintId}>
        이름을 적고 Enter나 [더하기]를 누릅니다. 더한 차례대로 보입니다({artists.length}/{ARTIST_MAX})
      </span>
    </div>
  );
}
