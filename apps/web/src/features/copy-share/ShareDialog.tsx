'use client';
// 공유하기 창(카카오톡·문자·링크 복사). 공유 버튼(CopyShare.tsx)을 누를 때 받는다.
import type { ReactNode } from 'react';
import { WebShellModal } from '@peaket/ds/WebShell';
import { derivativeUrl } from '@/shared/lib/image-loader';
import { useToast } from '@/shared/ui/toast';
import { kakaoReady, shareToKakao } from './kakao';
import { canSendSms, copyText, shareLink, shareUrlOf, smsHref } from './share';

export interface ShareDialogProps {
  open: boolean;
  setOpen: (open: boolean) => void;
  title: string;
  imageUrl?: string | undefined;
}

export function ShareDialog({ open, setOpen, title, imageUrl }: ShareDialogProps) {
  const toast = useToast();
  const data = () => ({ title, url: shareUrlOf(window.location.href) });

  async function toKakao() {
    setOpen(false);
    const d = data();
    if (kakaoReady()) {
      try {
        await shareToKakao({ ...d, imageUrl: imageUrl && derivativeUrl(imageUrl, 640, 'webp') });
        return;
      } catch {
        // SDK를 받지 못했거나 등록하지 않은 주소다. 아래에서 주소를 복사한다
      }
    }
    toast((await copyText(`${d.title}\n${d.url}`)) ? '주소를 복사했습니다. 카카오톡 대화방에 붙여 넣어 주세요' : '주소를 복사하지 못했습니다', 'ic-link');
  }

  async function toLink() {
    setOpen(false);
    const share = typeof navigator.share === 'function' ? navigator.share.bind(navigator) : undefined;
    const canShare = typeof navigator.canShare === 'function' ? navigator.canShare.bind(navigator) : undefined;
    const r = await shareLink({ ...(share ? { share } : {}), ...(canShare ? { canShare } : {}), copy: copyText }, data());
    if (r === 'copied') toast('주소를 복사했습니다', 'ic-link');
    if (r === 'failed') toast('주소를 복사하지 못했습니다', 'ic-link');
  }

  return (
    <WebShellModal open={open} onClose={() => setOpen(false)} title="공유하기" closeLabel="공유하기 닫기" maxWidth={360}>
      <ul className="col gap-2">
        <ShareOption
          onClick={() => void toKakao()}
          label="카카오톡"
          mark={
            <span className="center h-10 w-10 rounded-full" style={{ background: '#FEE500', color: 'rgba(0,0,0,.85)' }}>
              <KakaoMark />
            </span>
          }
        />
        {open && canSendSms(navigator.userAgent) ? (
          <ShareOption
            onClick={() => {
              const d = data();
              setOpen(false);
              window.location.href = smsHref(d.title, d.url);
            }}
            label="문자 메시지(SMS)"
            mark={
              <span className="center h-10 w-10 rounded-full" style={{ background: 'var(--success-subtle)', color: 'var(--success)' }}>
                <i className="ic ic-phone" />
              </span>
            }
          />
        ) : null}
        <ShareOption
          onClick={() => void toLink()}
          label="링크 복사하기"
          mark={
            <span className="center h-10 w-10 rounded-full" style={{ background: 'var(--primary-subtle)', color: 'var(--link)' }}>
              <i className="ic ic-link" />
            </span>
          }
        />
      </ul>
    </WebShellModal>
  );
}

function ShareOption({ mark, label, onClick }: { mark: ReactNode; label: string; onClick: () => void }) {
  return (
    <li>
      <button className="card row w-full gap-3 px-3 py-2.5 text-left text-(--text) hover:bg-(--fill-weak)" type="button" style={{ cursor: 'pointer' }} onClick={onClick}>
        <span className="flex-none" aria-hidden="true">
          {mark}
        </span>
        <span className="t-md fw-b grow">{label}</span>
        <i className="ic ic-chevron-right muted" aria-hidden="true" />
      </button>
    </li>
  );
}

/** 카카오톡 말풍선 심벌 */
function KakaoMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 18 18" fill="currentColor" focusable="false">
      <path d="M9 1.5C4.58 1.5 1 4.27 1 7.7c0 2.2 1.48 4.13 3.7 5.23l-.94 3.45c-.08.3.27.55.54.37l4.13-2.73c.19.01.38.02.57.02 4.42 0 8-2.78 8-6.34S13.42 1.5 9 1.5Z" />
    </svg>
  );
}
