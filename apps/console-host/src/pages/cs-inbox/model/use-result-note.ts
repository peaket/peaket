// SCR-045 결과 메모. 해결과 이의 결정이 같은 메모와 같은 확인을 쓴다. 쓰던 글은 화면 상태에만 두고 브라우저 저장소에 두지 않는다.
import { useRef, useState } from 'react';
import { RESULT_NOTE_MAX, noteLength } from './live';

export function useResultNote() {
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const showNoteError = (text: string) => {
    setNoteError(text);
    // 오류 요약으로 초점을 옮긴다(요약 안의 링크가 메모 칸으로 간다)
    requestAnimationFrame(() => summaryRef.current?.focus());
  };

  return {
    note,
    setNote,
    noteError,
    summaryRef,
    noteRef,
    showNoteError,
    clearNoteError: () => setNoteError(null),
    /** 보내도 되는 메모인가. 아니면 오류 요약을 보인다 */
    checkNote: (max: number = RESULT_NOTE_MAX): boolean => {
      if (note.trim() === '') {
        showNoteError('결과 메모를 적어 주세요');
        return false;
      }
      if (noteLength(note) > max) {
        showNoteError(`결과 메모는 ${max.toLocaleString('ko-KR')}자까지입니다`);
        return false;
      }
      setNoteError(null);
      return true;
    },
  };
}

export type ResultNote = ReturnType<typeof useResultNote>;
