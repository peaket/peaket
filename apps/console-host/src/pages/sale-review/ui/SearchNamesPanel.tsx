// SCR-048 검색 이름 관리(/sale-reviews?view=names, POL-045, search.md §11): 왼쪽은 결과가 없었던 검색어, 오른쪽은 아티스트·공연장 찾기와 고치기다.
// 결과 없는 검색어를 누르면 그 말로 찾아, 어느 대상의 다른 이름으로 더할지 바로 본다.
import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { withObjectParticle } from '@/shared/lib/josa';
import { BigScreenNote } from '@/features/screen-access';
import { ARTIST_PLACE_ALIAS_MAX, NAME_KIND_LABEL, type NameKind, type NameTarget, type PlaceTarget } from '../model/search-names';
import { artistNamesQuery, directoryChanged, placeNamesQuery } from '../model/search-names-queries';
import { ops } from '../model/use-review-desk';
import { AliasDialog } from './AliasDialog';
import { PlaceEditDialog } from './PlaceEditDialog';
import { ZeroResultQueries } from './ZeroResultQueries';

export interface SearchNamesPanelProps {
  canEdit: boolean;
  isPhone: boolean;
  /** 결과 없는 검색어는 CS 두 역할이 읽지 못한다 */
  canSeeZeroResults: boolean;
}

export function SearchNamesPanel({ canEdit, isPhone, canSeeZeroResults }: SearchNamesPanelProps) {
  const [sp, setSp] = useSearchParams();
  const kind: NameKind = sp.get('kind') === 'place' ? 'place' : 'artist';
  const q = (sp.get('q') ?? '').trim();
  const find = (next: { kind?: NameKind; q?: string }) => setSp({ view: 'names', kind: next.kind ?? kind, q: next.q ?? q }, { replace: true });
  return (
    <div className="sr-desk" data-cs-two-col>
      {canSeeZeroResults ? <ZeroResultQueries onPick={(query) => find({ q: query })} /> : null}
      <section className="widget" aria-labelledby="sr-names" style={canSeeZeroResults ? undefined : { gridColumn: '1 / -1' }}>
        <div className="widget-head">
          <h2 className="t-sm fw-b" id="sr-names">이름 찾기</h2>
        </div>
        <div className="widget-body" style={{ gap: 12 }}>
          <div className="seg" role="group" aria-label="찾을 대상">
            {(['artist', 'place'] as const).map((k) => (
              <button key={k} className="seg-item" type="button" aria-pressed={k === kind} onClick={() => find({ kind: k })}>
                {NAME_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          {/* 다른 말로 넘어오면(결과 없는 검색어·확인 패널의 링크) 칸도 그 말로 채운다 */}
          <NameSearchForm key={`form|${kind}|${q}`} kind={kind} q={q} onSearch={(text) => find({ q: text })} />
          {isPhone ? <BigScreenNote what="다른 이름과 공연장 고치기" /> : null}
          {q === '' ? <p className="t-sm muted">이름이나 다른 이름의 일부, 초성으로 찾습니다.</p> : <NameResults key={`results|${kind}|${q}`} kind={kind} q={q} canEdit={canEdit} />}
        </div>
      </section>
    </div>
  );
}

function NameSearchForm({ kind, q, onSearch }: { kind: NameKind; q: string; onSearch(text: string): void }) {
  const [text, setText] = useState(q);
  return (
    <form
      className="row wrap"
      style={{ gap: 8 }}
      role="search"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (text.trim() !== '') onSearch(text.trim());
      }}
    >
      <input className="input" type="search" style={{ flex: 1, minWidth: 180 }} aria-label={`${NAME_KIND_LABEL[kind]} 이름`} value={text} maxLength={50} onChange={(e) => setText(e.target.value)} />
      <button className="btn btn-primary" type="submit" disabled={text.trim() === ''}>찾기</button>
    </form>
  );
}

type Editing = { what: 'aliases' | 'place'; target: NameTarget };

function NameResults({ kind, q, canEdit }: { kind: NameKind; q: string; canEdit: boolean }) {
  const client = useQueryClient();
  const artists = useQuery({ ...artistNamesQuery(q), enabled: kind === 'artist' });
  const places = useQuery({ ...placeNamesQuery(q), enabled: kind === 'place' });
  const read = kind === 'artist' ? artists : places;
  const items: readonly (NameTarget | PlaceTarget)[] | undefined = read.data;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);

  const finish = (name: string) => {
    setEditing(null);
    setSavedName(name);
    void directoryChanged(client);
  };
  const saveAliases = async (target: NameTarget, aliases: string[], reason: string) => {
    const { putOpsArtistAliases, putOpsPlaceAliases } = await ops();
    const put = kind === 'artist' ? putOpsArtistAliases : putOpsPlaceAliases;
    await put(target.id, { aliases, reason }, { headers: { 'If-Match': `"${target.version}"` } });
  };

  if (read.isPending) return <p className="t-sm muted" role="status">찾는 중…</p>;
  if (read.isLoadingError) {
    return (
      <div className="col" style={{ gap: 8, alignItems: 'flex-start' }}>
        <p className="t-sm" role="alert">{withObjectParticle(NAME_KIND_LABEL[kind])} 찾지 못했습니다. 잠시 뒤 다시 시도해 주세요.</p>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void read.refetch()}>다시 시도</button>
      </div>
    );
  }
  return (
    <>
      {savedName ? <p className="t-sm" role="status">&apos;{savedName}&apos; 이름 정보를 고쳤습니다. 검색에 곧 반영됩니다.</p> : null}
      {items?.length === 0 ? <p className="t-sm">&apos;{q}&apos;에 맞는 {NAME_KIND_LABEL[kind]}이 없습니다. 이름의 일부만 적어 보세요.</p> : null}
      <ul className="sr-rows" aria-label={`찾은 ${NAME_KIND_LABEL[kind]}`}>
        {items?.map((target) => (
          <li key={target.id} className="card-flat pad col" style={{ gap: 6 }}>
            <span className="row between wrap" style={{ gap: 8 }}>
              <strong className="t-sm">{target.name}</strong>
              {'status' in target && target.status === 'CLOSED' ? <span className="badge">문 닫음</span> : null}
            </span>
            {'address' in target ? <span className="t-xs muted">{target.address} · {target.region}</span> : null}
            <span className="t-sm">다른 이름: {target.aliases.length > 0 ? target.aliases.join(', ') : '없음'}</span>
            {canEdit ? (
              <span className="row wrap" style={{ gap: 8 }}>
                <button className="btn btn-outline btn-sm" type="button" onClick={() => setEditing({ what: 'aliases', target })}>다른 이름 고치기</button>
                {kind === 'place' ? <button className="btn btn-outline btn-sm" type="button" onClick={() => setEditing({ what: 'place', target })}>공연장 고치기</button> : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {editing?.what === 'aliases' ? (
        <AliasDialog
          name={editing.target.name}
          aliases={editing.target.aliases}
          max={ARTIST_PLACE_ALIAS_MAX}
          onSave={(aliases, reason) => saveAliases(editing.target, aliases, reason)}
          onSaved={() => finish(editing.target.name)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {editing?.what === 'place' && 'address' in editing.target ? <PlaceEditDialog place={editing.target as PlaceTarget} onSaved={() => finish(editing.target.name)} onClose={() => setEditing(null)} /> : null}
    </>
  );
}
