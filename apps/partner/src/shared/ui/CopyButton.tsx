'use client';
// 값을 클립보드로 복사하는 버튼. 됐는지 안 됐는지를 버튼 아래에 글로 알린다.
import { useState } from 'react';

const COPY_RESULT_TEXT = { copied: '복사했습니다', failed: '복사하지 못했습니다. 글자를 직접 골라 복사해 주세요' } as const;

/** 값을 클립보드에만 복사한다. 권한이 없거나 막히면 직접 고르게 안내한다 */
export function CopyButton({ text, label, describedBy }: { text: string; label: string; describedBy?: string }) {
  const [result, setResult] = useState<keyof typeof COPY_RESULT_TEXT | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
    } catch {
      setResult('failed');
    }
  }
  return (
    <div className="col">
      <button className="btn btn-outline btn-block" type="button" aria-describedby={describedBy} onClick={() => void copy()}>
        <i className="ic ic-copy" aria-hidden="true" />
        {label}
      </button>
      {/* 화면 낭독기가 바뀐 글을 읽도록 빈 채로 먼저 둔다 */}
      <span className="hint" role="status" style={result ? { marginTop: 6 } : undefined}>
        {result ? COPY_RESULT_TEXT[result] : null}
      </span>
    </div>
  );
}
