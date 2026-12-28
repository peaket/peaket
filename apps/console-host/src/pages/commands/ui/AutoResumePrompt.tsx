// SCR-030 입력 없음이 풀리면 뜨는 자동 조절 복귀 안내(C-T31 ③).
import { useEffect, useRef, useState } from 'react';
import { useLiveHost } from '@/shared/model/live-host';
import { shouldPromptResume } from '../model/auto-resume';
import { AutoResumeDialog } from './connected/CommandExtras';

export function AutoResumePrompt({ onSetTarget }: { onSetTarget: (() => void) | null }) {
  const controlKind = useLiveHost((s) => s.control.kind);
  const [isOpen, setOpen] = useState(false);
  const prevControlKind = useRef(controlKind);
  useEffect(() => {
    const prev = prevControlKind.current;
    prevControlKind.current = controlKind;
    if (shouldPromptResume(prev, controlKind)) setOpen(true);
  }, [controlKind]);
  if (!isOpen) return null;
  const setTarget = () => {
    setOpen(false);
    onSetTarget?.();
  };
  return <AutoResumeDialog onSetTarget={onSetTarget ? setTarget : null} onClose={() => setOpen(false)} />;
}
