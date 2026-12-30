// 월렛 카드가 첫 화면 묶음에서 바로 쓰므로 재인증·등록 코드와 따로 둔다.

/** 입장 시작이 지났는가. 입장 시작을 모르면 서버처럼 공연 시작으로 본다 */
export function entryStartedAt({ entryOpensAt, startsAt }: { entryOpensAt: string | null; startsAt: string | null }, nowMs: number): boolean {
  const at = Date.parse(entryOpensAt ?? startsAt ?? '');
  return !Number.isNaN(at) && nowMs >= at;
}
