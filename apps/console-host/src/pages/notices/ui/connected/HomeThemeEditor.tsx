// 홈 테마 표(SCR-068 [홈 구성], d5 §7.16): 더하기, 차례, 이름과 공연 고르기.
import { useState } from 'react';
import { THEME_MAX, THEME_NAME_MAX, THEME_PRODUCTIONS_MAX, type ThemeView } from '../../model/home-layout';
import { moveItem, newTheme, patchTheme, type HomeApproval } from '../../model/home-layout-edit';
import { HomeStatusBadge } from './HomeStatusBadge';

interface HomeThemeEditorProps {
  themes: ThemeView[];
  approval?: HomeApproval;
  onChange: (themes: ThemeView[]) => void;
}

export function HomeThemeEditor({ themes, approval, onChange }: HomeThemeEditorProps) {
  const patch = (index: number, change: Partial<ThemeView>) => onChange(patchTheme(themes, index, change, approval));
  const addTheme = () => {
    if (themes.length < THEME_MAX) onChange([...themes, newTheme()]);
  };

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
          <button className="btn btn-secondary btn-sm" type="button" onClick={addTheme} aria-disabled={themes.length >= THEME_MAX ? 'true' : undefined}>
            테마 추가
          </button>
        </span>
      </div>
      <div className="widget-body" style={{ padding: 12, display: 'grid', gap: 12 }}>
        <p className="hint">테마 이름은 30자까지이고, 판매 승인된 공연을 1~{THEME_PRODUCTIONS_MAX}개 골라 순서를 정합니다.</p>
        {themes.map((t, i) => (
          <article key={t.themeId ?? `new-theme-${i}`} className="col" style={{ gap: 6, borderTop: i ? '1px solid var(--border)' : undefined, paddingTop: i ? 10 : 0 }}>
            <div className="row between" style={{ gap: 8 }}>
              <span className="row" style={{ gap: 6 }}>
                <span className="num fw-b">{i + 1}</span>
                <HomeStatusBadge status={t.status} />
              </span>
              <span className="row" style={{ gap: 4 }}>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(moveItem(themes, i, -1))} aria-label={`${i + 1}번 테마 위로`}>
                  위
                </button>
                <button className="btn btn-ghost btn-sm" type="button" onClick={() => onChange(moveItem(themes, i, 1))} aria-label={`${i + 1}번 테마 아래로`}>
                  아래
                </button>
              </span>
            </div>
            <label className="field">
              <span className="label">테마 이름 (30자)</span>
              <input className="input input-sm" name={`theme-name-${i}`} type="text" maxLength={THEME_NAME_MAX} value={t.name} onChange={(e) => patch(i, { name: e.target.value })} />
            </label>
            <label className="field">
              <span className="label">공연 ID (쉼표로 구분)</span>
              <ProductionIdsInput name={`theme-productions-${i}`} ids={t.productionIds} onIds={(productionIds) => patch(i, { productionIds })} />
            </label>
          </article>
        ))}
        {themes.length === 0 ? <p className="muted">테마가 없습니다. [테마 추가]로 시작하세요.</p> : null}
      </div>
    </section>
  );
}

const idsIn = (typed: string): string[] => typed.split(',').map((v) => v.trim()).filter(Boolean);

/** 치던 글을 그대로 보인다. ID 목록에서 글을 다시 만들면 막 친 쉼표가 사라져 다음 ID를 칠 수 없다 */
function ProductionIdsInput({ name, ids, onIds }: { name: string; ids: readonly string[]; onIds: (ids: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const joined = ids.join(', ');
  // 줄의 차례가 바뀌거나 새로 불러와 목록이 치던 글과 달라졌으면 목록을 보인다
  const isTyping = idsIn(typed).join(', ') === joined;
  return (
    <input
      className="input input-sm"
      name={name}
      type="text"
      value={isTyping && typed !== '' ? typed : joined}
      onChange={(e) => {
        setTyped(e.target.value);
        onIds(idsIn(e.target.value));
      }}
    />
  );
}
