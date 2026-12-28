// 끝자리만 보이는 번호의 전체를 복사한다. 다른 화면의 칸이나 다른 담당자에게 옮길 때 쓴다.
import { useState } from 'react';
import { copyText } from '@/shared/lib/clipboard';

export function CopyRef({ value }: { value: string }) {
  const [result, setResult] = useState<string | null>(null);
  return (
    <>
      <button className="link t-xs" type="button" onClick={() => void copyText(value).then((copied) => setResult(copied ? '복사했습니다' : '복사하지 못했습니다'))}>
        번호 복사
      </button>
      {result ? (
        <span className="t-xs muted" role="status">
          {' '}
          {result}
        </span>
      ) : null}
    </>
  );
}
