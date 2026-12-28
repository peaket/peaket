// 긴 값(SHA-256·요청 번호·문안)을 그대로 옮겨 적게 하는 복사 단추. 됐는지는 단추 옆에 보인다.
import { useState } from 'react';
import { copyText } from '@/shared/lib/clipboard';

/** label은 무엇을 복사하는지다. 같은 글의 단추가 여럿이어도 이름이 갈린다 */
export function CopyButton({ value, label, text = '복사' }: { value: string; label: string; text?: string }) {
  const [result, setResult] = useState('');
  const copy = async () => setResult((await copyText(value)) ? '복사했습니다' : '복사하지 못했습니다. 글을 직접 골라 복사해 주세요');
  return (
    <span className="row wrap" style={{ gap: 6 }}>
      <button className="btn btn-outline btn-sm" type="button" aria-label={`${label} 복사`} onClick={() => void copy()}>
        {text}
      </button>
      <span className="t-xs muted" role="status">
        {result}
      </span>
    </span>
  );
}
