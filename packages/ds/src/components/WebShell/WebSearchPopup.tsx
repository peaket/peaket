'use client';
// 통합 검색창 아래의 자동완성 창(최근 검색어·후보·후보 없음·불러오는 중). WebSearchBox가 창을 처음 열 때 가져온다.
import type { ReactNode } from "react";
import { cx } from "../../lib/cx";
import type { WebSearchPopup, WebSearchRow, WebSearchSuggestion, WebSearchSuggestionKind } from "./WebSearchBox";

const kindText: Record<WebSearchSuggestionKind, string> = { production: "공연", artist: "아티스트", venue: "공연장" };
const kindIcon: Record<WebSearchSuggestionKind, string> = { production: "ic-ticket", artist: "ic-user", venue: "ic-genre-venue" };

/**
 * 후보 이름에서 굵게 보일 부분을 그린다. highlights(여럿)는 겹치거나 이름 밖으로 나간 범위를 잘라 잇는다.
 * highlight가 없으면 검색어와 맞는 곳을, 그것도 없으면 이름 전체를 굵게 한다(맞는 곳이 없다는 뜻)
 */
function Marked({ s, q }: { s: WebSearchSuggestion; q: string }) {
  if (s.highlights) {
    if (s.highlights.length === 0) return <strong>{s.label}</strong>;
    const parts: ReactNode[] = [];
    let at = 0;
    [...s.highlights].sort((x, y) => x[0] - y[0]).forEach(([a0, b0], i) => {
      const a = Math.max(a0, at);
      const b = Math.min(b0, s.label.length);
      if (b <= a) return;
      if (a > at) parts.push(s.label.slice(at, a));
      parts.push(<strong key={i}>{s.label.slice(a, b)}</strong>);
      at = b;
    });
    if (at < s.label.length) parts.push(s.label.slice(at));
    return <>{parts}</>;
  }
  let range: readonly [number, number] | null = null;
  if (s.highlight !== undefined) range = s.highlight;
  else if (q) {
    const at = s.label.toLowerCase().indexOf(q.toLowerCase());
    if (at >= 0) range = [at, at + q.length];
  }
  if (!range) return <strong>{s.label}</strong>;
  const [a, b] = range;
  return (
    <>
      {s.label.slice(0, a)}
      <strong>{s.label.slice(a, b)}</strong>
      {s.label.slice(b)}
    </>
  );
}

export interface WebSearchPopupViewProps {
  bar: boolean;
  mode: WebSearchPopup;
  listId: string;
  recentHeadId: string;
  optionId: (i: number) => string;
  rows: readonly WebSearchRow[];
  recent: readonly string[];
  active: number;
  q: string;
  onSubmit: (text: string) => void;
  onChoose: (i: number) => void;
  onRemoveRecent: (text: string) => void;
  onClearRecent: () => void;
}

export function WebSearchPopupView({ bar, mode, listId, recentHeadId, optionId, rows, recent, active, q, onSubmit, onChoose, onRemoveRecent, onClearRecent }: WebSearchPopupViewProps) {
  // 창 위치·모양: 데스크톱은 입력 아래(top 46), 휴대폰은 머리 바로 아래 꽉 찬 폭(위 모서리 없이 아래 선만), 태블릿은 좌우 16 띄운 둥근 창
  const menu = bar
    ? "menu absolute inset-x-0 top-14 z-20 gap-0.5 p-2 max-md:rounded-none max-md:border-x-0 max-md:border-t-0 md:inset-x-4 md:top-[52px]"
    : "menu absolute inset-x-0 top-[46px] z-20 gap-0.5";
  // 줄 높이: 휴대폰·태블릿은 누르기 쉬운 44·48, 데스크톱은 키트 기본(40)
  const tall = bar ? "min-h-11" : "";
  const allRow = bar ? "min-h-12 max-md:rounded-none md:rounded-[0_0_6px_6px]" : "rounded-[0_0_6px_6px]";
  const kbdHint = (
    <p className={cx("row t-xs muted", bar && "hidden md:flex")} style={{ gap: 6, padding: "8px 10px 4px", borderTop: "1px solid var(--border)" }}>
      <span className="kbd">↑</span>
      <span className="kbd">↓</span>로 고르고 <span className="kbd">Enter</span>로 검색합니다
    </p>
  );

  return (
    <>
      {mode === "recent" ? (
        <div className={cx(menu, bar && "pb-2.5")} onMouseDown={(e) => e.preventDefault()}>
          <div className="row between" style={{ padding: "6px 10px 4px" }}>
            <span className="eyebrow" id={recentHeadId}>
              최근 검색어
            </span>
            <span className="t-xs muted">이 기기에만 저장됩니다</span>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start">
            <ul id={listId} role="listbox" aria-labelledby={recentHeadId} className="col">
              {recent.map((text, i) => (
                <li
                  key={text}
                  id={optionId(i)}
                  role="option"
                  aria-selected={active === i}
                  className={cx("menu-item", tall, active === i && "is-active")}
                  onClick={() => onSubmit(text)}
                >
                  <i className="ic ic-history ic-16 muted" aria-hidden="true" />
                  {text}
                </li>
              ))}
            </ul>
            <ul className="col" aria-label="최근 검색어 하나씩 지우기">
              {recent.map((text) => (
                <li key={text}>
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label={`최근 검색어 ${text} 지우기`}
                    style={bar ? undefined : { width: 40, height: 40 }}
                    onClick={() => {
                      onRemoveRecent(text);
                    }}
                  >
                    <i className="ic ic-close" aria-hidden="true" style={{ width: 16, height: 16 }} />
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="row" style={{ justifyContent: "flex-end", borderTop: "1px solid var(--border)", padding: bar ? "6px 6px 0" : "6px 6px 2px", marginTop: 4 }}>
            <button
              className={cx("btn btn-text btn-sm", tall)}
              type="button"
              onClick={onClearRecent}
            >
              최근 검색어 전체 지우기
            </button>
          </div>
        </div>
      ) : null}

      {mode === "loading" ? (
        <div className={menu} onMouseDown={(e) => e.preventDefault()}>
          <ul id={listId} role="listbox" aria-label="자동완성" aria-busy="true" />
          <ul className="col" style={{ gap: 2 }} aria-hidden="true">
            {[72, 56, 64].map((w, i) => (
              <li key={w} className="menu-item" style={{ minHeight: 56, gap: 10 }}>
                <span className="skel" style={{ width: 30, height: 40, flex: "none" }} />
                <span className="col grow" style={{ gap: 6 }}>
                  <span className="skel" style={{ height: 14, width: `${w}%` }} />
                  <span className="skel" style={{ height: 12, width: `${[44, 30, 40][i]}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {mode === "suggest" || mode === "none" ? (
        <div className={menu} onMouseDown={(e) => e.preventDefault()}>
          {mode === "none" ? (
            <p className="row t-sm muted" style={{ gap: 8, padding: "12px 10px" }}>
              <i className="ic ic-info ic-16" aria-hidden="true" />
              맞는 공연·아티스트·공연장이 없습니다
            </p>
          ) : null}
          <ul id={listId} role="listbox" aria-label="자동완성" className="col" style={{ gap: 2 }}>
            {rows.map((row, i) =>
              row.kind === "suggestion" ? (
                <li
                  key={row.s.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={active === i}
                  className={cx("menu-item", row.s.meta ? "min-h-14" : tall, active === i && "is-active")}
                  style={{ gap: 10 }}
                  onClick={() => onChoose(i)}
                >
                  <i className={cx("ic ic-16 muted", kindIcon[row.s.kind])} aria-hidden="true" />
                  {row.s.thumbnail}
                  <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                    <span className="ellipsis">
                      <Marked s={row.s} q={q} />
                    </span>
                    {row.s.meta ? <span className="t-xs muted num">{row.s.meta}</span> : null}
                  </span>
                  <span className="t-xs muted">{kindText[row.s.kind]}</span>
                </li>
              ) : row.kind === "all" ? (
                <li
                  key="all"
                  id={optionId(i)}
                  role="option"
                  aria-selected={active === i}
                  className={cx("menu-item", allRow, active === i && "is-active")}
                  style={{ gap: 10, borderTop: "1px solid var(--border)", marginTop: mode === "suggest" ? 4 : 0 }}
                  onClick={() => onChoose(i)}
                >
                  <i className="ic ic-search ic-16" aria-hidden="true" />
                  <span className="grow fw-b">&apos;{q}&apos; 전체 결과 보기</span>
                  <i className="ic ic-chevron-right ic-16" aria-hidden="true" />
                </li>
              ) : null,
            )}
          </ul>
          {mode === "suggest" ? kbdHint : null}
        </div>
      ) : null}
    </>
  );
}
