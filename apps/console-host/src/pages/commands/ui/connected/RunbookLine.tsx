// 전파에 실패한 명령의 비상 런북 CLI 한 줄(C-T7 ③, control-tower §5). 서버가 채운 글을 그대로 보이고 복사하게 한다. 화면이 실행하지는 않는다.
import { useState } from 'react';
import { copyText } from '@/shared/lib/clipboard';

export function RunbookLine({ command }: { command: string }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  return (
    <div className="col" style={{ gap: 6 }}>
      <span className="t-sm fw-b">다시 보내도 안 되면 비상 런북으로 실행합니다</span>
      <code className="cmd-runbook">{command}</code>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn btn-outline btn-sm" type="button" onClick={() => void copyText(command).then((ok) => setCopied(ok ? 'yes' : 'no'))}>
          <i className="ic ic-copy" aria-hidden="true" />
          복사
        </button>
        <span className="t-xs muted" role="status">
          {copied === 'yes' ? '복사했습니다' : copied === 'no' ? '복사하지 못했습니다. 글을 끌어 복사해 주세요' : ''}
        </span>
      </div>
      <p className="t-xs muted">만들어진 파일에 commander가 peaket-runbook sign으로 서명하고, 비상 역할로 peaket-runbook run을 5분 안에 실행합니다. 같은 명령 번호라 이미 적용한 서버는 다시 적용하지 않습니다.</p>
    </div>
  );
}
