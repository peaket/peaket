// 미수금 목록 키셋 커서(SCR-049 ⑤, settlement §7·§9, guidelines §3, F-07-15-cursor).
// 정렬은 (createdAt DESC, id DESC)이고 커서는 마지막으로 돌려준 줄의 `${createdAt ms}:${receivableId}`를 base64url로 감싼 값이다.
// 화면·ops는 안을 해석하지 않고 그대로 돌려준다. 모양이 틀린 커서는 여기서 null이 되고, 부르는 층이 400으로 거절한다.

/** 풀어낸 커서. 같은 발생 시각은 ID로 갈라 중복·누락이 없다. */
export interface ReceivableCursor {
  createdAt: Date;
  receivableId: string;
}

/** base64url 한 마디. 빈 문자열·해석 불가·다른 글자는 받지 않는다. */
const CURSOR_SHAPE = /^[A-Za-z0-9_-]{1,200}$/;
/** 푼 값의 모양: 밀리초(정수) + ':' + 미수금 ID. ID는 UUID와 시험의 짧은 이름을 함께 받는다. */
const CURSOR_VALUE = /^(\d{1,15}):([0-9A-Za-z-]{1,64})$/;

export function encodeReceivableCursor(createdAt: Date, receivableId: string): string {
  return Buffer.from(`${createdAt.getTime()}:${receivableId}`, 'utf8').toString('base64url');
}

/** 모양이 틀리면 null. 빈 문자열도 null이다(guidelines §3: 빈 커서는 계약 위반). */
export function decodeReceivableCursor(cursor: string): ReceivableCursor | null {
  if (!CURSOR_SHAPE.test(cursor)) return null;
  const value = CURSOR_VALUE.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  if (!value) return null;
  const ms = Number(value[1]);
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  return { createdAt: new Date(ms), receivableId: value[2]! };
}
