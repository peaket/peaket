// 포트: 안쪽(업무 규칙)이 정하는 약속. 저장소가 어떻게 생겼는지는 모른다.
interface SeatStore {
  isHeld(seatId: string): Promise<boolean>;
  hold(seatId: string): Promise<void>;
}

// 도메인 규칙: 이미 잡힌 좌석은 다시 잡을 수 없다.
class SeatService {
  private store: SeatStore;

  constructor(store: SeatStore) {
    this.store = store;
  }

  async hold(seatId: string): Promise<string> {
    if (await this.store.isHeld(seatId)) {
      return `${seatId}: 이미 잡힌 좌석`;
    }
    await this.store.hold(seatId);
    return `${seatId}: 잡음`;
  }
}

// 어댑터 하나: 메모리 표. 설명과 시험을 위해 만든 가짜 저장소다.
class MemorySeatStore implements SeatStore {
  private held = new Set<string>();

  async isHeld(seatId: string): Promise<boolean> {
    return this.held.has(seatId);
  }

  async hold(seatId: string): Promise<void> {
    this.held.add(seatId);
  }
}

// 어댑터 둘: 항상 "이미 잡힘"이라고 답하는 저장소.
class FullSeatStore implements SeatStore {
  async isHeld(): Promise<boolean> {
    return true;
  }

  async hold(): Promise<void> {
    throw new Error("가득 찬 저장소에는 쓸 수 없습니다");
  }
}

async function main(): Promise<void> {
  const memoryService = new SeatService(new MemorySeatStore());
  console.log(await memoryService.hold("A1"));
  console.log(await memoryService.hold("A1"));
  console.log(await memoryService.hold("B2"));

  const fullService = new SeatService(new FullSeatStore());
  console.log(await fullService.hold("C3"));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
