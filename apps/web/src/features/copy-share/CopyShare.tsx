'use client';
// 공유하기 버튼과 창(카카오톡·문자·링크 복사)과 글 복사(공연장 주소) 버튼(d5 §5.2 ⑫·⑮, 소유자 결정 2026-12-14). 결과는 토스트로 알린다.
// - 카카오톡: 카카오 공식 공유(kakao.ts). 열쇠가 없거나 SDK를 받지 못하면 주소를 복사하고 붙여 넣으라고 알린다.
// - 문자: 휴대폰에서만 보인다.
// - 링크 복사하기: 기기 공유 창을 먼저 쓰고, 지원하지 않는 브라우저는 주소를 복사한다(share.ts).
import { useState } from 'react';
import { lazyPart } from '@/shared/lib/lazy-part';
import { useToast } from '@/shared/ui/toast';
import { copyText } from './share';

/** 공유 창은 눌러야 보이므로 그때 받는다(docs/frontend.md §5.8). 누르기 직전(가리킴·초점)에 받기 시작한다 */
const loadDialog = () => import('./ShareDialog').then((m) => m.ShareDialog);
const ShareDialog = lazyPart(loadDialog);
const warm = () => void loadDialog().catch(() => undefined);

export interface ShareButtonProps {
  title: string;
  /** 카카오톡 공유 카드에 실을 그림(파생본 기준 주소) */
  imageUrl?: string | undefined;
  variant?: 'icon' | 'outline';
  className?: string;
}

export function ShareButton({ title, imageUrl, variant = 'icon', className }: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const base = variant === 'icon' ? 'icon-btn icon-btn-outline' : 'btn btn-outline btn-sm';
  return (
    <>
      <button className={[base, className ?? ''].join(' ').trim()} type="button" aria-haspopup="dialog" aria-label={variant === 'icon' ? '공유하기' : undefined} onPointerEnter={warm} onFocus={warm} onClick={() => {
        setOpened(true);
        setOpen(true);
      }}>
        <i className="ic ic-share" aria-hidden="true" />
        {variant === 'icon' ? null : '공유하기'}
      </button>
      {opened ? <ShareDialog open={open} setOpen={setOpen} title={title} imageUrl={imageUrl} /> : null}
    </>
  );
}

export interface CopyTextButtonProps {
  text: string;
  label: string;
  /** 복사한 글의 id(낭독용) */
  describedBy?: string;
  done: string;
  className?: string;
}

/** 글 복사 버튼 */
export function CopyTextButton({ text, label, describedBy, done, className }: CopyTextButtonProps) {
  const toast = useToast();
  return (
    <button
      className={['btn btn-outline btn-sm flex-none', className ?? ''].join(' ').trim()}
      type="button"
      aria-describedby={describedBy}
      onClick={async () => toast((await copyText(text)) ? done : '복사하지 못했습니다', 'ic-copy')}
    >
      <i className="ic ic-copy" aria-hidden="true" />
      {label}
    </button>
  );
}
