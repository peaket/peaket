// 홈 테마 표(SCR-068 [홈 구성], d5 §7.16): 더하기·지우기, 차례, 이름, 공연 고르기와 그 차례, 노출 기간.
import { useState } from 'react';
import { THEME_MAX, THEME_NAME_MAX, THEME_PRODUCTIONS_MAX, type ApprovedProduction, type ThemeView } from '../../model/home-layout';
import { moveItem, newTheme, patchTheme, removeItem, themeKey, type HomeApproval } from '../../model/home-layout-edit';
import { HomeItemHead } from './HomeItemHead';
import { HomePeriodFields } from './HomePeriodFields';
import { ProductionPickerDialog } from './ProductionPickerDialog';
import type { ProductionNames } from './production-name';

interface HomeThemeEditorProps {
  themes: ThemeView[];
  approval?: HomeApproval;
  productions: readonly ApprovedProduction[];
  nameOf: ProductionNames;
  onChange: (themes: ThemeView[]) => void;
}

export function HomeThemeEditor({ themes, approval, productions, nameOf, onChange }: HomeThemeEditorProps) {
  const [pickingFor, setPickingFor] = useState<number | null>(null);
  const patch = (index: number, change: Partial<ThemeView>) => onChange(patchTheme(themes, index, change, approval));
  const isFull = themes.length >= THEME_MAX;
  const picking = pickingFor === null ? undefined : themes[pickingFor];

  return (
    <section className="widget" aria-labelledby="h-ht">
      <div className="widget-head">
        <h2 className="t-sm fw-b" id="h-ht">
          테마
        </h2>
        <span className="t-xs muted">
          {themes.length}개 · 최대 {THEME_MAX}개
        </span>
        <span className="actions">
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => (isFull ? undefined : onChange([...themes, newTheme()]))} aria-disabled={isFull ? 'true' : undefined}>
            테마 추가
          </button>
        </span>
      </div>
      <div className="widget-body" style={{ gap: 12 }}>
        <p className="hint">테마마다 판매 승인된 공연을 1~{THEME_PRODUCTIONS_MAX}개 고릅니다. 고른 차례대로 홈에 나옵니다.</p>
        {themes.map((t, i) => (
          <article key={themeKey(t)} className="col home-item" aria-label={`${i + 1}번 테마`}>
            <HomeItemHead kind="테마" index={i} count={themes.length} status={t.status} reason={t.reason} onMove={(delta) => onChange(moveItem(themes, i, delta))} onRemove={() => onChange(removeItem(themes, i))} />
            <label className="field">
              <span className="label">테마 이름 (필수, {THEME_NAME_MAX}자까지)</span>
              <input className="input input-sm" name={`theme-name-${i}`} type="text" maxLength={THEME_NAME_MAX} value={t.name} onChange={(e) => patch(i, { name: e.target.value })} />
            </label>
            <ThemeProductions index={i} ids={t.productionIds} nameOf={nameOf} onChange={(productionIds) => patch(i, { productionIds })} onAdd={() => setPickingFor(i)} />
            <HomePeriodFields name={`theme-${i}`} period={t} onChange={(period) => patch(i, period)} />
          </article>
        ))}
        {themes.length === 0 ? <p className="muted">테마가 없습니다. [테마 추가]로 시작하세요.</p> : null}
      </div>
      {picking && pickingFor !== null ? (
        <ProductionPickerDialog
          productions={productions}
          chosenIds={picking.productionIds}
          onSelect={(productionId) => {
            patch(pickingFor, { productionIds: [...picking.productionIds, productionId] });
            setPickingFor(null);
          }}
          onClose={() => setPickingFor(null)}
        />
      ) : null}
    </section>
  );
}

interface ThemeProductionsProps {
  index: number;
  ids: readonly string[];
  nameOf: ProductionNames;
  onChange(ids: string[]): void;
  onAdd(): void;
}

function ThemeProductions({ index, ids, nameOf, onChange, onAdd }: ThemeProductionsProps) {
  const isFull = ids.length >= THEME_PRODUCTIONS_MAX;
  return (
    <div className="field">
      <span className="label">
        공연 {ids.length}개 (필수, {THEME_PRODUCTIONS_MAX}개까지)
      </span>
      <ol className="home-productions" aria-label={`${index + 1}번 테마의 공연`}>
        {ids.map((id, at) => (
          <li key={id} className="row between" style={{ gap: 8 }}>
            <span className="t-sm" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {at + 1}. {nameOf(id)}
            </span>
            <span className="row" style={{ gap: 2, flex: 'none' }}>
              <button className="btn btn-ghost btn-sm" type="button" disabled={at === 0} onClick={() => onChange(moveItem(ids, at, -1))} aria-label={`${nameOf(id)} 앞으로`}>
                위
              </button>
              <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(removeItem(ids, at))} aria-label={`${nameOf(id)} 빼기`}>
                빼기
              </button>
            </span>
          </li>
        ))}
      </ol>
      <button className="btn btn-outline btn-sm" type="button" style={{ alignSelf: 'flex-start' }} disabled={isFull} aria-label={`${index + 1}번 테마에 공연 더하기`} onClick={onAdd}>
        공연 더하기
      </button>
    </div>
  );
}
