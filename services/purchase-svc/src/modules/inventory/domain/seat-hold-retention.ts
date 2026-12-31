/** 보존 기한이 지난 홀드 원장(docs/data.md §6 '홀드 원장') */
export interface ExpiredSeatHolds {
  /** 이 시각보다 앞에 만든 회차 가운데 홀드가 남은 것 */
  eventsCreatedBefore(ms: number): Promise<string[]>;
  /** 보전 표시가 없는 홀드를 limit개까지 지우고 지운 수를 돌려준다. first는 그 회차의 첫 묶음인가 */
  deleteBatch(eventId: string, limit: number, first: boolean): Promise<number>;
}
