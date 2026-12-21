'use client';
// 입장 기기 등록을 지원하지 않는 브라우저 안내 모달. 기기 등록·현재 기기 활성화·QR 서명만 막고 탐색·예매·티켓 조회는 계속 쓸 수 있다.
import { useId, useState } from 'react';
import { WebShellModal, webModalButtonClass } from '@peaket/ds/WebShell';
import type { AdmissionDeviceUnsupportedReason } from '../../../entities/admission-device/index.ts';
import { openInBrowserHref } from '../../../shared/lib/in-app-browser.ts';

export interface AdmissionDeviceUnsupportedDialogProps {
  open: boolean;
  reason: AdmissionDeviceUnsupportedReason;
  /** 다시 열 때 돌아올 같은 출처 경로(없으면 지금 경로) */
  nextPath?: string;
  onClose: () => void;
}

function messageOf(reason: AdmissionDeviceUnsupportedReason): string {
  if (reason === 'in-app') return '카카오톡·인스타그램 같은 인앱 브라우저에서는 안전한 기기 키를 저장할 수 없습니다. 외부 브라우저로 열어 주세요.';
  if (reason === 'insecure-context') return '지금 접속은 안전한 연결이 아니라서 기기 키를 만들 수 없습니다. HTTPS 주소로 접속해 주세요.';
  if (reason === 'no-webcrypto') return '이 브라우저는 기기 키에 필요한 암호 기능을 지원하지 않습니다. 지원 브라우저로 접속해 주세요.';
  if (reason === 'no-indexeddb') return '이 브라우저는 기기 키를 저장할 저장소를 지원하지 않습니다. 지원 브라우저로 접속해 주세요.';
  if (reason === 'storage-unavailable' || reason === 'key-not-persisted') return '이 브라우저 또는 사생활 보호 모드에서는 기기 키를 안전하게 저장할 수 없습니다. 일반 창이나 다른 브라우저로 접속해 주세요.';
  return '지원 목록에 없는 브라우저입니다. 지원 브라우저로 접속해 주세요.';
}

export function AdmissionDeviceUnsupportedDialog({ open, reason, nextPath, onClose }: AdmissionDeviceUnsupportedDialogProps) {
  const id = useId();
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle');
  const path = nextPath ?? (typeof window !== 'undefined' ? `${window.location.pathname}${window.location.search}` : '/');
  const url = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
  const openInApp = reason === 'in-app';
  const copy = () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setCopied('fail');
      return;
    }
    void navigator.clipboard.writeText(url).then(
      () => setCopied('ok'),
      () => setCopied('fail'),
    );
  };
  return (
    <WebShellModal
      open={open}
      onClose={onClose}
      title="이 브라우저에서는 입장 기기를 등록할 수 없습니다"
      describedBy={`${id}-d`}
      maxWidth={500}
      actions={
        <>
          {openInApp ? (
            <a className={webModalButtonClass('primary')} href={openInBrowserHref(path)}>
              다른 브라우저로 열기
            </a>
          ) : (
            <button className={webModalButtonClass('primary')} type="button" onClick={copy}>
              주소 복사
            </button>
          )}
          <button className={webModalButtonClass('ghost')} type="button" onClick={onClose}>
            닫기
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 10 }}>
        <p className="t-sm" id={`${id}-d`}>
          {messageOf(reason)}
        </p>
        <p className="t-sm muted">지원 브라우저: Chrome·Edge·Firefox·Safari 최신 2개 판, iOS·iPadOS Safari 16.4 이상, Android Chrome·Samsung Internet</p>
        <p className="t-xs muted">공연 탐색·예매·티켓 조회는 이 브라우저에서도 계속 쓸 수 있습니다. iPhone·iPad의 Safari는 오랫동안 방문하지 않거나 사이트 데이터를 지우면 기기 등록을 다시 해야 할 수 있습니다.</p>
        {copied === 'ok' ? (
          <p className="t-xs fw-b" role="status">
            주소를 복사했습니다
          </p>
        ) : null}
        {copied === 'fail' ? (
          <p className="t-xs fw-b" role="status">
            주소를 복사하지 못했습니다. 직접 옮겨 적어 주세요: {url}
          </p>
        ) : null}
      </div>
    </WebShellModal>
  );
}
