// 해시·주소처럼 줄여 보이는 값의 전체를 복사하는 단추. 됐는지를 토스트로 알린다(화면에 Toaster가 있어야 한다)
import { toast } from '@peaket/ds/Toast';
import { copyText } from '@/shared/lib/clipboard';

export interface CopyButtonProps {
  value: string;
  /** 무엇을 복사하는지. 화면 낭독기가 읽는 단추 이름은 '<이름> 복사'다 */
  what: string;
}

export function CopyButton({ value, what }: CopyButtonProps) {
  const copy = async () => {
    if (await copyText(value)) toast.success(`${what} 값을 복사했습니다`);
    else toast.error('복사하지 못했습니다. 브라우저의 복사 권한을 확인해 주세요');
  };
  return (
    <button className="icon-btn icon-btn-sm" type="button" aria-label={`${what} 복사`} title={`${what} 복사`} onClick={() => void copy()}>
      <i className="ic ic-copy" aria-hidden="true" />
    </button>
  );
}
