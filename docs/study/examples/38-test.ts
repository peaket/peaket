import { test } from "node:test";
import assert from "node:assert/strict";

type SeatState = "free" | "held";

class SeatBook {
  private states = new Map<string, SeatState>();

  stateOf(seatId: string): SeatState {
    return this.states.get(seatId) ?? "free";
  }

  hold(seatId: string): boolean {
    if (this.stateOf(seatId) !== "free") {
      return false;
    }
    this.states.set(seatId, "held");
    return true;
  }
}

test("빈 좌석은 한 번 잡을 수 있다", () => {
  const book = new SeatBook();
  assert.equal(book.hold("A1"), true);
  assert.equal(book.stateOf("A1"), "held");
});

test("같은 좌석을 두 번 잡으면 두 번째는 거절된다", () => {
  const book = new SeatBook();
  assert.equal(book.hold("A1"), true);
  assert.equal(book.hold("A1"), false);
});

test("어떤 순서로 잡아도 좌석마다 성공은 한 번뿐이다", () => {
  const book = new SeatBook();
  const seats = ["A1", "A2", "B1", "B2"];
  const order = [2, 0, 3, 1, 0, 2];
  let successes = 0;

  for (const index of order) {
    if (book.hold(seats[index])) {
      successes += 1;
    }
  }

  assert.equal(successes, seats.length);
  for (const seat of seats) {
    assert.equal(book.stateOf(seat), "held");
  }
});
