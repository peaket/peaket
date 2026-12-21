'use client';
// CMP-066 RoundPicker: 같은 공연의 회차를 칩 링크로 고른다(d5 §5.2 '회차마다 주소가 다르다', 보드 SCR-002의 회차 줄).
// 대기열·좌석 재고가 회차 단위라 회차마다 주소가 다르다(docs/data.md §2 event). 지금 회차는 aria-current="page"와 칩 선택 모양.
// 회차마다 상태 배지(오픈 예정·판매 중·매진·판매 종료)를 붙인다. 상태 없이 쓰는 것도 된다.
// 칩은 같은 너비 칸(격자)으로 줄을 가득 채운다(날짜 글자 길이에 따라 들쭉날쭉하지 않게). 회차가 pageSize보다 많으면
// 한 쪽에 pageSize개만 보이고 제목 줄의 이전·다음 화살표로 넘긴다(고정 예매 패널이 화면 높이를 넘지 않게, 2026-12-21 소유자 피드백).
// 첫 쪽은 지금 회차가 든 쪽이다(서버 그리기와 같은 값이라 하이드레이션이 어긋나지 않는다).
import { useState, type ReactNode } from "react";
import { cx } from "../../lib/cx";
import { renderLinkOrAnchor, type RenderLink } from "../../lib/link";

export type RoundPickerTone = "primary" | "success" | "danger" | "neutral";

export interface RoundPickerItem {
  id: string;
  /** '10/25(일) 18:00' */
  label: string;
  href: string;
  current?: boolean;
  /** 회차 상태 배지 */
  status?: { text: string; tone?: RoundPickerTone };
}

export interface RoundPickerProps {
  items: readonly RoundPickerItem[];
  /** 회차 제목 요소의 id(nav aria-labelledby). 없으면 label을 aria-label로 */
  labelledBy?: string;
  label?: string;
  renderLink?: RenderLink;
  className?: string;
  /** 한 쪽에 보일 회차 수. 없으면 모두 보인다 */
  pageSize?: number;
  /** 제목 줄 왼쪽(회차 제목 요소). 넘기기 화살표가 같은 줄 오른쪽에 붙는다 */
  heading?: ReactNode;
  /**
   * 같은 탭의 보통 누르기(왼쪽 버튼·보조 키 없음)를 화면이 맡을 때. 참을 돌려주면 링크 이동을 막는다(ADR-0500).
   * 칩은 링크 그대로라 보조 키·가운데 누르기(새 탭)와 검색엔진은 그 회차 주소로 간다
   */
  onSelect?: (item: RoundPickerItem) => boolean;
  /** 칩에 마우스를 올리거나 초점이 오면(미리 받기) */
  onIntent?: (item: RoundPickerItem) => void;
}

const toneClass: Record<RoundPickerTone, string> = {
  primary: "badge badge-primary",
  success: "badge badge-success",
  danger: "badge badge-danger",
  neutral: "badge",
};

/** 지금 회차가 든 쪽(0부터). 지금 회차가 없으면 첫 쪽 */
export function initialRoundPage(items: readonly RoundPickerItem[], pageSize: number | undefined): number {
  if (!pageSize || pageSize <= 0) return 0;
  const i = items.findIndex((it) => it.current);
  return i < 0 ? 0 : Math.floor(i / pageSize);
}

export function RoundPicker({ items, labelledBy, label = "회차", renderLink, className, pageSize, heading, onSelect, onIntent }: RoundPickerProps) {
  const size = pageSize && pageSize > 0 ? pageSize : items.length || 1;
  const pages = Math.max(1, Math.ceil(items.length / size));
  const [page, setPage] = useState(() => initialRoundPage(items, pageSize));
  const at = Math.min(page, pages - 1);
  const shown = pages > 1 ? items.slice(at * size, at * size + size) : items;
  const pager =
    pages > 1 ? (
      <div className="row" style={{ gap: 4 }}>
        <span className="t-sm muted num" aria-live="polite" style={{ marginRight: 4 }}>
          {at + 1} / {pages}
        </span>
        <button type="button" className="icon-btn icon-btn-sm icon-btn-outline" aria-label="이전 회차" disabled={at === 0} onClick={() => setPage(at - 1)}>
          <i className="ic ic-chevron-left" aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn icon-btn-sm icon-btn-outline" aria-label="다음 회차" disabled={at >= pages - 1} onClick={() => setPage(at + 1)}>
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </button>
      </div>
    ) : null;
  return (
    <div className={cx("col", className)} style={{ gap: 10 }}>
      {heading || pager ? (
        <div className="row between" style={{ gap: 8, minHeight: pager ? 32 : undefined }}>
          {heading ?? <span />}
          {pager}
        </div>
      ) : null}
      <nav aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label}>
        <ul className="pk-round-grid">
          {shown.map((it) => {
            const children: ReactNode = (
              <>
                {it.label}
                {it.status ? <span className={toneClass[it.status.tone ?? "neutral"]}>{it.status.text}</span> : null}
              </>
            );
            return (
              <li
                key={it.id}
                // 캡처 단계에서 막아 앱 라우터 링크(Next.js Link)의 이동보다 먼저 맡는다
                onClickCapture={
                  onSelect
                    ? (e) => {
                        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented) return;
                        if (onSelect(it)) {
                          e.preventDefault();
                          e.stopPropagation();
                        }
                      }
                    : undefined
                }
                onPointerEnter={onIntent ? () => onIntent(it) : undefined}
                onFocusCapture={onIntent ? () => onIntent(it) : undefined}
              >
                {renderLinkOrAnchor(renderLink, {
                  href: it.href,
                  className: cx("chip", it.current && "is-selected"),
                  "aria-current": it.current ? "page" : undefined,
                  children,
                })}
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
