'use client';
// SCR-003 ③ 필터(장르 · 공연 일정 · 예매 상태 · 공연장 · 지난 공연 제외). 바꾸면 주소(?genre=&dateFrom=&dateTo=&status=&placeId=&includePast=)를
// 바꿔 다시 찾는다. 계약은 필터마다 값 하나라 하나씩 고른다(openapi listSearchResults, docs/features/search.md §5.2, BUILD_ORDER HOT-312).
// 공연장은 체크 목록 대신 [공연장 찾기] 대화상자에서 검색·선택해 태그로 넣는다. 아티스트 필터는 두지 않는다(자동완성이 아티스트를 연다).
// 휴대폰·태블릿: 칩 한 줄(휴대폰은 가로 스크롤, 태블릿은 줄바꿈). 칩을 누르면 그 필터의 시트·대화상자(WebShellModal)가 열린다.
// 데스크톱(lg): 왼쪽 3칸 필터 패널(보드 SCR-003-d aside).
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Dialog } from '@peaket/ds/Dialog';
import { Skeleton, SkeletonGroup } from '@peaket/ds/Skeleton';
import { Toggle } from '@peaket/ds/Toggle';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import { PicturePoster } from '@/shared/ui/PicturePoster';
import { cx } from '@/shared/lib/cx';
import { GENRES, GENRE_LABEL } from '@/shared/config/genres';
import { venueImageOf } from '@/shared/config/venues';
import { searchUrl, STATUS_OPTIONS, type SearchFilters, type SearchQuery } from '../model/search';

type Group = 'genre' | 'date' | 'status' | 'venue';
const GROUP_LABEL: Record<Group, string> = { genre: '장르', date: '공연 일정', status: '예매 상태', venue: '공연장' };
const GROUP_ICON: Record<Group, string> = { genre: 'filter', date: 'calendar', status: 'check-circle', venue: 'building' };
const GROUPS: readonly Group[] = ['genre', 'date', 'status', 'venue'];

export interface FiltersProps {
  query: SearchQuery;
  /** 주소로 받은 공연장 필터의 이름(검색 응답 filterNames) */
  placeNames?: readonly string[] | undefined;
  /** 처음 열 필터 시트(`?filter=venue`, 홈의 '공연장' 칸) */
  openGroup?: string | undefined;
}

function useApply(query: SearchQuery) {
  const router = useRouter();
  return (next: SearchFilters) => router.push(searchUrl(query, { filters: next }), { scroll: false });
}

/** 카드형 라디오 선택지. sr-only 입력이라 방향키·낭독기 동작은 브라우저 라디오를 그대로 쓴다 */
function Choice({ id, name, label, checked, onChange, description }: { id: string; name: string; label: string; checked: boolean; onChange: () => void; description?: string }) {
  return (
    <label
      className={cx(
        'flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-(--r-md) border px-3.5 py-2 text-sm transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-(--primary)',
        checked ? 'border-(--primary) bg-(--primary-subtle) font-bold' : 'border-(--border) bg-(--surface) hover:bg-(--fill-weak)',
      )}
      htmlFor={id}
    >
      <input className="sr-only" id={id} type="radio" name={name} checked={checked} onChange={onChange} />
      <span className="col min-w-0 grow" style={{ gap: 2 }}>
        <span className="truncate">{label}</span>
        {description ? <span className="fw-r muted t-xs">{description}</span> : null}
      </span>
      <span
        className={cx(
          'grid h-5 w-5 flex-none place-items-center rounded-full border transition-colors',
          checked ? 'border-(--primary) bg-(--primary) text-(--text-on-primary)' : 'border-(--border-input) bg-(--surface) text-transparent',
        )}
        aria-hidden="true"
      >
        <i className="ic ic-check ic-14" />
      </span>
    </label>
  );
}

function Fields({
  group,
  p,
  apply,
  idPrefix,
  onFindVenue,
}: {
  group: Group;
  p: FiltersProps;
  apply: (f: SearchFilters) => void;
  idPrefix: string;
  onFindVenue?: () => void;
}) {
  const f = p.query.filters;
  const legend = (
    <legend className="label" style={{ marginBottom: 10 }}>
      {GROUP_LABEL[group]}
    </legend>
  );
  const name = `${idPrefix}-${group}`;
  switch (group) {
    case 'genre': {
      const { genre: _g, ...rest } = f;
      return (
        <fieldset className="col" style={{ gap: 10 }}>
          {legend}
          <div className="grid grid-cols-2 gap-2">
            <Choice id={`${name}-all`} name={name} label="전체" checked={!f.genre} onChange={() => apply(rest)} />
            {GENRES.map((g) => (
              <Choice key={g.key} id={`${name}-${g.key}`} name={name} label={g.label} checked={f.genre === g.key} onChange={() => apply({ ...rest, genre: g.key })} />
            ))}
          </div>
        </fieldset>
      );
    }
    case 'status': {
      const { status: _s, ...rest } = f;
      return (
        <fieldset className="col" style={{ gap: 10 }}>
          {legend}
          <div className="grid grid-cols-2 gap-2">
            <Choice id={`${name}-all`} name={name} label="전체" checked={!f.status} onChange={() => apply(rest)} />
            {STATUS_OPTIONS.map((s) => (
              <Choice key={s.value} id={`${name}-${s.value}`} name={name} label={s.label} checked={f.status === s.value} onChange={() => apply({ ...rest, status: s.value })} />
            ))}
          </div>
        </fieldset>
      );
    }
    case 'date':
      return <DateFields f={f} apply={apply} name={name} legend={legend} />;
    case 'venue':
      return <VenueFields p={p} apply={apply} onFindVenue={onFindVenue} />;
  }
}

/** 날짜 칸의 최댓값. 없으면 Chrome이 여섯 자리 연도를 받아 키보드로 20261201을 치면 연도가 202612가 된다(2026-11-05 Chrome 확인) */
const DATE_MAX = '9999-12-31';

/**
 * 공연 일정: 공연 기간이 고른 범위와 겹치는 공연(KST 날짜, search.md §5.2). 날짜 칸은 칸 안에서만 바꾸고 칸을 떠날 때·Enter 때 주소에 반영한다
 * (값마다 주소를 바꾸면 입력 중 칸이 옛 값으로 되돌고 중간 날짜마다 검색이 일어난다). 시작일이 종료일보다 늦으면 반영하지 않는다.
 */
function DateFields({ f, apply, name, legend }: { f: SearchFilters; apply: (f: SearchFilters) => void; name: string; legend: React.ReactNode }) {
  const hasRange = Boolean(f.dateFrom || f.dateTo);
  const [ranged, setRanged] = useState(hasRange);
  const [draft, setDraft] = useState({ from: f.dateFrom ?? '', to: f.dateTo ?? '' });
  // 주소가 바뀌면(뒤로 가기·필터 풀기) 표시를 따라간다
  useEffect(() => {
    setRanged(hasRange);
    setDraft({ from: f.dateFrom ?? '', to: f.dateTo ?? '' });
  }, [hasRange, f.dateFrom, f.dateTo]);
  const { dateFrom: _f, dateTo: _t, ...rest } = f;
  const invalid = Boolean(draft.from && draft.to && draft.from > draft.to);
  const commit = () => {
    if (invalid || (draft.from === (f.dateFrom ?? '') && draft.to === (f.dateTo ?? ''))) return;
    apply({ ...rest, ...(draft.from ? { dateFrom: draft.from } : {}), ...(draft.to ? { dateTo: draft.to } : {}) });
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commit();
  };
  return (
    <fieldset className="col" style={{ gap: 10 }}>
      {legend}
      <div className="col gap-2">
        <Choice
          id={`${name}-all`}
          name={name}
          label="전체 기간"
          checked={!ranged}
          onChange={() => {
            setRanged(false);
            if (hasRange) apply(rest);
          }}
        />
        <Choice id={`${name}-range`} name={name} label="기간 정하기" checked={ranged} onChange={() => setRanged(true)} />
      </div>
      {ranged ? (
        <div className="col rounded-(--r-md) border border-(--border) bg-(--surface) p-3" style={{ gap: 8 }}>
          <div className="row wrap" style={{ gap: 8 }}>
            <label className="col t-sm" style={{ gap: 4 }} htmlFor={`${name}-from`}>
              시작일
              <input className="input" id={`${name}-from`} type="date" max={DATE_MAX} value={draft.from} onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))} onBlur={commit} onKeyDown={onKey} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${name}-err` : undefined} />
            </label>
            <label className="col t-sm" style={{ gap: 4 }} htmlFor={`${name}-to`}>
              종료일
              <input className="input" id={`${name}-to`} type="date" max={DATE_MAX} value={draft.to} onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))} onBlur={commit} onKeyDown={onKey} aria-invalid={invalid || undefined} aria-describedby={invalid ? `${name}-err` : undefined} />
            </label>
          </div>
          {invalid ? (
            <p className="t-sm tx-danger" id={`${name}-err`} role="alert">
              시작일이 종료일보다 늦습니다
            </p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}

interface PlaceInfo {
  id: string;
  name: string;
  initial: string;
  imageUrl?: string;
}

/** 응답·목록에서 알게 된 공연장 이름. 선택 태그와 대화상자가 서로의 이름을 안다 */
const PLACE_NAMES = new Map<string, string>();
let placesOnce: Promise<PlaceInfo[]> | undefined;

/** 홈 피드의 공연장 줄(이미지·이니셜 포함). 한 번 받아 두고 공연장 찾기와 선택 태그가 함께 쓴다 */
function usePlaceCatalog(): PlaceInfo[] | undefined {
  const [list, setList] = useState<PlaceInfo[] | undefined>(undefined);
  useEffect(() => {
    let live = true;
    placesOnce ??= (async () => {
      const [{ getHome }, api] = await Promise.all([import('@peaket/api-client/endpoints/catalog'), import('@/shared/api')]);
      api.ensureBrowserApi();
      const r = await getHome();
      return (r.data.places ?? []).flatMap((p): PlaceInfo[] => {
        if (!p.placeId || !p.name) return [];
        const initial = p.initial || Array.from(p.name.trim())[0] || '';
        PLACE_NAMES.set(p.placeId, p.name);
        return [{ id: p.placeId, name: p.name, initial, ...(p.imageUrl ? { imageUrl: p.imageUrl } : {}) }];
      });
    })().catch(() => {
      placesOnce = undefined;
      return [];
    });
    void placesOnce.then((l) => {
      if (live) setList(l);
    });
    return () => {
      live = false;
    };
  }, []);
  return list;
}

const normalizePlaceQuery = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

function VenueThumb({ place, size = 'row' }: { place: PlaceInfo; size?: 'row' | 'chip' }) {
  const local = venueImageOf(place.name);
  if (size === 'chip') {
    return (
      <span
        className="center grid h-5 w-5 flex-none place-items-center rounded-full text-[11px] font-bold"
        style={{ background: 'var(--primary-subtle)', color: 'var(--link)' }}
        aria-hidden="true"
      >
        {place.initial || '?'}
      </span>
    );
  }
  if (place.imageUrl) {
    return (
      <span className="block w-20 flex-none overflow-hidden rounded-(--r-md)" aria-hidden="true">
        <PicturePoster src={place.imageUrl} alt="" width={1200} height={800} sizes="80px" className="w-full" />
      </span>
    );
  }
  if (local) {
    return <img src={local} alt="" width={120} height={80} loading="lazy" decoding="async" className="h-14 w-20 flex-none rounded-(--r-md) object-cover" />;
  }
  return (
    <span
      className="center grid h-14 w-20 flex-none place-items-center rounded-(--r-md) text-lg font-bold"
      style={{ background: 'var(--primary-subtle)', color: 'var(--link)' }}
      aria-hidden="true"
    >
      {place.initial || '?'}
    </span>
  );
}

/** 공연장 찾기 대화상자: 이름으로 검색하고 고른 곳을 필터에 넣는다 */
function VenueFinderDialog({
  open,
  onClose,
  selectedIds,
  places,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  selectedIds: readonly string[];
  places: PlaceInfo[] | undefined;
  onApply: (ids: readonly string[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<string[]>([]);
  const [remote, setRemote] = useState<PlaceInfo[]>([]);
  const [searching, setSearching] = useState(false);
  const selectedKey = [...selectedIds].sort().join(',');

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setRemote([]);
    setSearching(false);
    setDraft([...selectedIds]);
    // selectedIds는 주소에서 오고, 열린 순간의 값만 쓴다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedKey]);

  useEffect(() => {
    if (!open) return;
    const q = search.trim();
    if (!q) {
      setRemote([]);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const [{ getSearchSuggestions }, api] = await Promise.all([import('@peaket/api-client/endpoints/catalog'), import('@/shared/api')]);
          api.ensureBrowserApi();
          const r = await getSearchSuggestions({ q }, { signal: ctrl.signal });
          const items = (r.data.items ?? []).flatMap((it): PlaceInfo[] => {
            if (it.kind !== 'PLACE' || !it.placeId || !it.label) return [];
            const name = it.label;
            PLACE_NAMES.set(it.placeId, name);
            return [{ id: it.placeId, name, initial: Array.from(name.trim())[0] || '' }];
          });
          if (!ctrl.signal.aborted) setRemote(items);
        } catch {
          if (!ctrl.signal.aborted) setRemote([]);
        } finally {
          if (!ctrl.signal.aborted) setSearching(false);
        }
      })();
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [open, search]);

  const q = normalizePlaceQuery(search);
  const local = q ? (places ?? []).filter((place) => normalizePlaceQuery(place.name).includes(q)) : (places ?? []);
  const results: PlaceInfo[] = [];
  const seen = new Set<string>();
  for (const place of [...local, ...remote]) {
    if (seen.has(place.id)) continue;
    seen.add(place.id);
    results.push(place);
  }
  const toggle = (place: PlaceInfo) => {
    PLACE_NAMES.set(place.id, place.name);
    setDraft((prev) => (prev.includes(place.id) ? prev.filter((id) => id !== place.id) : [...prev, place.id]));
  };
  const loading = places === undefined && !q;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      layout="auto"
      maxWidth={480}
      title="공연장 찾기"
      description="공연장 이름을 검색하거나 목록에서 골라 필터에 넣어 주세요"
      align="start"
      actions={
        <>
          <button className="btn btn-outline btn-lg max-md:w-full" type="button" onClick={onClose}>
            닫기
          </button>
          <button
            className="btn btn-primary btn-lg max-md:w-full"
            type="button"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            적용{draft.length > 0 ? ` (${draft.length})` : ''}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <div className="input-group">
          <i className="ic ic-search" aria-hidden="true" />
          <input
            id="venue-finder-search"
            type="search"
            placeholder="공연장 이름으로 검색"
            aria-label="공연장 검색"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        {draft.length > 0 ? (
          <div className="row between" style={{ gap: 8 }}>
            <span className="t-sm muted" role="status">
              {draft.length}곳 선택됨
            </span>
            <button className="btn btn-text btn-sm" type="button" onClick={() => setDraft([])}>
              선택 비우기
            </button>
          </div>
        ) : null}
        {loading ? (
          <SkeletonGroup label="공연장 목록을 불러오는 중" className="col gap-2">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className="row gap-3 rounded-(--r-lg) border border-(--border) p-2.5">
                <Skeleton width={80} height={56} radius="var(--r-md)" />
                <span className="col grow gap-2">
                  <Skeleton variant="text" width="55%" />
                  <Skeleton variant="text" width="32%" />
                </span>
              </span>
            ))}
          </SkeletonGroup>
        ) : results.length > 0 ? (
          <div className="col" style={{ gap: 6, maxHeight: 'min(46dvh, 380px)', overflowY: 'auto' }} role="listbox" aria-label="공연장 목록" aria-multiselectable="true">
            {results.map((place) => {
              const on = draft.includes(place.id);
              return (
                <button
                  key={place.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(place)}
                  className={cx(
                    'row w-full gap-3 rounded-(--r-lg) border p-2.5 text-left transition-colors',
                    on ? 'border-(--primary) bg-(--primary-subtle)' : 'border-(--border) bg-(--surface) hover:bg-(--fill-weak)',
                  )}
                >
                  <VenueThumb place={place} />
                  <span className="col min-w-0 grow" style={{ gap: 2 }}>
                    <span className="t-sm fw-b truncate">{place.name}</span>
                    <span className="t-xs muted">공연장</span>
                  </span>
                  <span
                    className={cx(
                      'grid h-6 w-6 flex-none place-items-center rounded-full border transition-colors',
                      on ? 'border-(--primary) bg-(--primary) text-(--text-on-primary)' : 'border-(--border) bg-(--surface) text-transparent',
                    )}
                    aria-hidden="true"
                  >
                    <i className="ic ic-check ic-14" />
                  </span>
                </button>
              );
            })}
          </div>
        ) : searching || (q && remote.length === 0 && searching) ? (
          <SkeletonGroup label="공연장을 찾는 중" className="col gap-2">
            {[0, 1].map((i) => (
              <span key={i} className="row gap-3 rounded-(--r-lg) border border-(--border) p-2.5">
                <Skeleton width={80} height={56} radius="var(--r-md)" />
                <span className="col grow gap-2">
                  <Skeleton variant="text" width="55%" />
                  <Skeleton variant="text" width="32%" />
                </span>
              </span>
            ))}
          </SkeletonGroup>
        ) : (
          <div className="state" style={{ padding: '28px 12px' }} role="status">
            <span className="state-icon">
              <i className="ic ic-search" aria-hidden="true" />
            </span>
            <p className="t-md fw-b">찾는 공연장이 없습니다</p>
            <p className="t-sm muted">다른 이름으로 검색해 보세요</p>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function VenueFields({ p, apply, onFindVenue }: { p: FiltersProps; apply: (f: SearchFilters) => void; onFindVenue?: () => void }) {
  const f = p.query.filters;
  const selected = f.placeIds ?? [];
  const { placeIds: _placeIds, ...withoutPlace } = f;
  const selectedKey = selected.join(',');
  const places = usePlaceCatalog();

  useEffect(() => {
    selected.forEach((id, i) => {
      const name = p.placeNames?.[i] ?? places?.find((x) => x.id === id)?.name;
      if (name) PLACE_NAMES.set(id, name);
    });
    for (const place of places ?? []) PLACE_NAMES.set(place.id, place.name);
  }, [selectedKey, p.placeNames, places]);

  const applyIds = (ids: readonly string[]) => {
    const unique = [...new Set(ids)].sort();
    if (unique.length === 0) apply(withoutPlace);
    else apply({ ...f, placeIds: unique });
  };

  return (
    <div className="col" style={{ gap: 10 }}>
      <span className="label">공연장</span>
      {selected.length > 0 ? (
        <div className="row wrap" style={{ gap: 6 }}>
          {selected.map((id, i) => {
            const name = p.placeNames?.[i] ?? PLACE_NAMES.get(id) ?? places?.find((x) => x.id === id)?.name ?? '고른 공연장';
            const place: PlaceInfo = places?.find((x) => x.id === id) ?? { id, name, initial: Array.from(name.trim())[0] || '?' };
            return (
              <button
                key={id}
                className="chip is-selected"
                type="button"
                onClick={() => applyIds(selected.filter((x) => x !== id))}
                aria-label={`${name} 필터 해제`}
                style={{ minHeight: 34, padding: '0 10px 0 8px', alignSelf: 'flex-start' }}
              >
                <VenueThumb place={place} size="chip" />
                {name}
                <i className="ic ic-close ic-14" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      ) : (
        <p className="t-sm muted">공연장을 선택해 주세요</p>
      )}
      <button className="btn btn-outline w-full justify-between" type="button" onClick={onFindVenue} aria-haspopup="dialog">
        <span className="row" style={{ gap: 6 }}>
          <i className="ic ic-building" aria-hidden="true" />
          공연장 찾기
        </span>
        <span className="t-xs muted">{selected.length > 0 ? `${selected.length}곳 선택` : '검색해서 고르기'}</span>
      </button>
    </div>
  );
}

function PastToggle({ id, f, apply, className }: { id: string; f: SearchFilters; apply: (f: SearchFilters) => void; className?: string }) {
  return (
    <Toggle
      id={id}
      label="지난 공연 제외"
      labelFirst
      checked={!f.includePast}
      onCheckedChange={(checked) => apply({ ...f, includePast: !checked })}
      rowClassName={cx('rounded-(--r-md) border border-(--border) bg-(--surface) px-3.5 py-2', className)}
      rowStyle={{ minHeight: 44 }}
    />
  );
}

/** 칩 글: 고른 값이 있으면 ' · 콘서트' */
function chipSuffix(group: Group, p: FiltersProps, places: PlaceInfo[] | undefined): string | null {
  const f = p.query.filters;
  if (group === 'genre') return f.genre ? ` · ${GENRE_LABEL[f.genre]}` : null;
  if (group === 'status') return f.status ? ` · ${STATUS_OPTIONS.find((o) => o.value === f.status)?.label ?? ''}` : null;
  if (group === 'date') return f.dateFrom || f.dateTo ? ` · ${f.dateFrom ?? ''}~${f.dateTo ?? ''}` : null;
  if (group === 'venue') {
    const selected = f.placeIds ?? [];
    const n = selected.length;
    if (n === 0) return null;
    const nameOf = (i: number) => p.placeNames?.[i] ?? PLACE_NAMES.get(selected[i]!) ?? places?.find((x) => x.id === selected[i])?.name;
    const first = nameOf(0);
    if (n === 1) return ` · ${first ?? '선택됨'}`;
    return ` · ${first ? `${first} 외 ${n - 1}곳` : `${n}곳`}`;
  }
  return null;
}

/** 휴대폰·태블릿 칩 줄. 가로로 밀어 칩을 보일 때 칩이 줄 끝에 딱 붙지 않게 안쪽 여백만큼 스크롤 여백을 둔다(WebKit 정수 스크롤, FE-T31 닿기, BAT-171) */
export function FilterChips(props: FiltersProps) {
  const apply = useApply(props.query);
  const base = useId();
  const [open, setOpen] = useState<Group | null>(props.openGroup === 'venue' ? 'venue' : null);
  const [venueOpen, setVenueOpen] = useState(false);
  const venueTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const places = usePlaceCatalog();
  const selectedIds = props.query.filters.placeIds ?? [];
  useEffect(
    () => () => {
      if (venueTimer.current !== null) clearTimeout(venueTimer.current);
    },
    [],
  );
  const openVenueFinder = () => {
    setOpen(null);
    // 시트가 빠져나가는 전환 껍데기(200ms)와 공연장 찾기 창이 겹쳐 보이지 않게 시트가 빠진 뒤 연다
    if (venueTimer.current !== null) clearTimeout(venueTimer.current);
    venueTimer.current = setTimeout(() => {
      venueTimer.current = null;
      setVenueOpen(true);
    }, 220);
  };
  return (
    <>
      <div
        className="relative row gap-2 overflow-x-auto px-4 pt-4 scroll-px-4 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:px-0 md:pt-0 md:scroll-px-0"
        role="group"
        aria-label="필터"
      >
        {GROUPS.map((g) => {
          const suffix = chipSuffix(g, props, places);
          return (
            <button key={g} className={cx('chip flex-none whitespace-nowrap', suffix && 'is-selected')} type="button" aria-haspopup="dialog" onClick={() => setOpen(g)}>
              <i className={`ic ic-${GROUP_ICON[g]}`} aria-hidden="true" />
              {GROUP_LABEL[g]}
              {suffix}
              <i className="ic ic-chevron-down" aria-hidden="true" />
            </button>
          );
        })}
        <PastToggle id={`${base}-past`} f={props.query.filters} apply={apply} className="flex-none items-center whitespace-nowrap" />
      </div>
      <WebShellModal
        open={open !== null}
        onClose={() => setOpen(null)}
        title={open ? GROUP_LABEL[open] : ''}
        closeLabel={open ? `${GROUP_LABEL[open]} 필터 닫기` : undefined}
        align="start"
        actions={
          <button className={webModalButtonClass('secondary')} type="button" onClick={() => setOpen(null)}>
            닫기
          </button>
        }
      >
        {open ? (
          <div className="[&_legend]:sr-only">
            <Fields group={open} p={props} apply={apply} idPrefix={`${base}-sheet`} onFindVenue={open === 'venue' ? openVenueFinder : undefined} />
          </div>
        ) : null}
      </WebShellModal>
      <VenueFinderDialog
        open={venueOpen}
        onClose={() => setVenueOpen(false)}
        selectedIds={selectedIds}
        places={places}
        onApply={(ids) => {
          const { placeIds: _p, ...withoutPlace } = props.query.filters;
          const unique = [...new Set(ids)].sort();
          apply(unique.length > 0 ? { ...props.query.filters, placeIds: unique } : withoutPlace);
        }}
      />
    </>
  );
}

/** 데스크톱 왼쪽 필터 패널 */
export function FilterPanel({ className, ...props }: FiltersProps & { className?: string }) {
  const apply = useApply(props.query);
  const base = useId();
  const [venueOpen, setVenueOpen] = useState(false);
  const places = usePlaceCatalog();
  const selectedIds = props.query.filters.placeIds ?? [];
  return (
    <aside className={className} aria-labelledby={`${base}-h`}>
      <div className="card col" style={{ padding: 20, gap: 18 }}>
        <h2 className="t-md fw-b" id={`${base}-h`}>
          필터
        </h2>
        {GROUPS.map((g, i) => (
          <div key={g} className="col" style={{ gap: 18 }}>
            {i > 0 ? <div className="divider" /> : null}
            <Fields group={g} p={props} apply={apply} idPrefix={`${base}-panel`} onFindVenue={g === 'venue' ? () => setVenueOpen(true) : undefined} />
          </div>
        ))}
        <div className="divider" />
        <PastToggle id={`${base}-past`} f={props.query.filters} apply={apply} />
      </div>
      <VenueFinderDialog
        open={venueOpen}
        onClose={() => setVenueOpen(false)}
        selectedIds={selectedIds}
        places={places}
        onApply={(ids) => {
          const { placeIds: _p, ...withoutPlace } = props.query.filters;
          const unique = [...new Set(ids)].sort();
          apply(unique.length > 0 ? { ...props.query.filters, placeIds: unique } : withoutPlace);
        }}
      />
    </aside>
  );
}
