// SCR-030 입력 없음이 풀리면 뜨는 자동 조절 복귀 확인(C-T31 ③).
import { useEffect, useRef, useState } from 'react';
import { useLiveHost } from '@/shared/model/live-host';
import { autoResumePrompt, autoResumeView } from '../model/auto-resume';
import { AutoResumeDialog } from './connected/CommandExtras';

export function AutoResumePrompt() {
  const controlKind = useLiveHost((s) => s.control.kind);
  const [autoResumeOpen, setAutoResumeOpen] = useState(false);
  const prevControlKind = useRef(controlKind);
  useEffect(() => {
    const prev = prevControlKind.current;
    prevControlKind.current = controlKind;
    if (autoResumePrompt(prev, controlKind) === 'open') setAutoResumeOpen(true);
  }, [controlKind]);
  const { why } = autoResumeView(autoResumeOpen ? 'open' : 'none');
  return <AutoResumeDialog open={autoResumeOpen} why={why ?? null} onClose={() => setAutoResumeOpen(false)} />;
}
