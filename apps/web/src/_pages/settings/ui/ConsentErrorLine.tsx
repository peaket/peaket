import type { ConsentBoard, OptionalConsentKind } from '../model/profile';

/** 선택 동의 저장 실패 문구. 5xx면 문의 번호를 함께 보인다 */
export function ConsentErrorLine({ board, kind }: { board: ConsentBoard; kind: OptionalConsentKind }) {
  const error = board.error?.kind === kind ? board.error : null;
  if (!error) return null;
  return (
    <span className="t-xs tx-danger" role="alert">
      {error.text}
      {error.traceId ? (
        <>
          {' '}
          문의 번호 <span className="mono">{error.traceId}</span>
        </>
      ) : null}
    </span>
  );
}
