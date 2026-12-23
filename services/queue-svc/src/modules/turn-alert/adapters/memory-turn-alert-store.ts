// 시험용 신청 저장소(Redis 어댑터와 같은 차례·범위 규칙). 참여는 시험이 넣는다.
import { memberOf, type Participation, type TurnAlertEntry, type TurnAlertStore } from '../domain/turn-alert.js';

export class MemoryTurnAlertStore implements TurnAlertStore {
  readonly #alerts = new Map<string, Map<string, { entry: TurnAlertEntry; number: number }>>();
  readonly people = new Map<string, Participation>();
  readonly turns = new Map<number, number>();
  isPublished = true;

  #of(eventId: string) {
    let m = this.#alerts.get(eventId);
    if (!m) this.#alerts.set(eventId, (m = new Map()));
    return m;
  }

  async participation(_eventId: string, pid: string): Promise<Participation> {
    return this.people.get(pid) ?? { state: 'GONE' };
  }
  async add(i: { eventId: string; entry: TurnAlertEntry; number: number | null }): Promise<void> {
    this.#of(i.eventId).set(memberOf(i.entry), { entry: i.entry, number: i.number ?? 0 });
  }
  async size(eventId: string): Promise<number> {
    return this.#of(eventId).size;
  }
  async lock(): Promise<boolean> {
    return true;
  }
  async published(): Promise<boolean> {
    return this.isPublished;
  }
  unnumbered(eventId: string, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    return this.#range(eventId, (n) => n === 0, offset, limit);
  }
  due(eventId: string, maxNumber: number, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    return this.#range(eventId, (n) => n > 0 && n <= maxNumber, offset, limit);
  }
  async #range(eventId: string, wanted: (n: number) => boolean, offset: number, limit: number): Promise<TurnAlertEntry[]> {
    return [...this.#of(eventId).values()]
      .filter((v) => wanted(v.number))
      .sort((a, b) => a.number - b.number)
      .slice(offset, offset + limit)
      .map((v) => v.entry);
  }
  async setNumber(eventId: string, entry: TurnAlertEntry, number: number): Promise<void> {
    const v = this.#of(eventId).get(memberOf(entry));
    if (v) v.number = number;
  }
  async remove(eventId: string, entries: readonly TurnAlertEntry[]): Promise<void> {
    for (const e of entries) this.#of(eventId).delete(memberOf(e));
  }
  async clear(eventId: string): Promise<void> {
    this.#alerts.delete(eventId);
  }
  async turnAt(_eventId: string, number: number): Promise<number | undefined> {
    return this.turns.get(number);
  }
}
