// 셸 없는 가운데 카드 틀(보드 SCR-020-m·t·d). 로그인·초대 수락·잠금 풀기 화면과 '비밀번호를 바꿔 주세요' 카드가 쓴다.
// 휴대폰은 카드 없이 바탕(surface) 위에 바로(바깥 여백 32·16·40, 사이 24),
// 태블릿·데스크톱은 바탕(surface-basement) 가운데 카드(폭 440, 초대 수락 480·lg 520, 안쪽 여백 32).
import type { ReactNode } from 'react';
import { cx } from '@/shared/lib/cx';

export interface CardFrameProps {
  dark: boolean;
  /** main의 aria-labelledby(h1 id) */
  titleId: string;
  /** 초대 수락 카드는 넓다 */
  wide?: boolean;
  /** 카드 안 줄 사이(보드: 로그인 20, 초대 수락 24) */
  gap?: 20 | 24;
  children: ReactNode;
  /** 카드보다 먼저 오는 것(본문 바로가기) */
  before: ReactNode;
  /** 카드 밖에 두는 것(상태 고르기, 겹침 창) */
  after?: ReactNode;
}

export function CardFrame({ dark, titleId, wide = false, gap = 20, children, before, after }: CardFrameProps) {
  return (
    <div className={cx('pk min-h-dvh bg-[var(--surface)] md:bg-[var(--surface-basement)]', dark && 'dark')}>
      {before}
      <main
        id="main"
        tabIndex={-1}
        aria-labelledby={titleId}
        className="flex flex-col px-4 pb-10 pt-8 md:min-h-dvh md:items-center md:justify-center md:px-6 md:py-12"
      >
        <div
          className={cx(
            'card col w-full gap-6 max-md:rounded-none max-md:border-0 max-md:bg-transparent md:p-8 md:[box-shadow:var(--shadow-sm)]',
            gap === 20 ? 'md:gap-5' : 'md:gap-6',
            wide ? 'md:max-w-[480px] lg:max-w-[520px]' : 'md:max-w-[440px]',
          )}
        >
          <div className="row" style={{ gap: 8 }}>
            <span className="logo logo-sm">
              <i className="logo-mark" aria-hidden="true" />
              PEAKET
            </span>
            <span className="badge badge-primary">파트너</span>
          </div>
          {children}
        </div>
      </main>
      {after}
    </div>
  );
}
