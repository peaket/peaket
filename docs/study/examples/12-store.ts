type SeatId = string;

type SeatState = {
  selected: SeatId[];
  status: "idle" | "saving" | "error";
  message: string;
};

function createStore(initial: SeatState) {
  let state = initial;
  const listeners = new Set<() => void>();

  return {
    getState: () => state,
    setState(partial: Partial<SeatState>) {
      state = { ...state, ...partial };
      for (const listener of listeners) listener();
    },
    subscribe<T>(selector: (value: SeatState) => T, listener: (value: T) => void) {
      let current = selector(state);
      const wrapped = () => {
        const next = selector(state);
        if (Object.is(next, current)) return;
        current = next;
        listener(next);
      };
      listeners.add(wrapped);
      return () => {
        listeners.delete(wrapped);
      };
    },
  };
}

const store = createStore({ selected: [], status: "idle", message: "" });

store.subscribe(
  (state) => state.selected.join(","),
  (seats) => console.log("좌석 표시:", seats || "(없음)"),
);
store.subscribe(
  (state) => state.status,
  (status) => console.log("상태 표시:", status),
);

function holdSeat(seatId: SeatId) {
  if (seatId === "A-12") return Promise.resolve({ ok: true as const });
  return Promise.resolve({ ok: false as const, reason: "이미 다른 사람이 골랐습니다" });
}

async function selectSeat(seatId: SeatId) {
  const before = store.getState().selected;
  const wasSelected = before.includes(seatId);
  store.setState({ selected: [...before, seatId], status: "saving", message: "" });

  const result = await holdSeat(seatId);

  if (result.ok) {
    store.setState({ status: "idle" });
    return;
  }

  const current = store.getState().selected;
  const withoutSeat = current.filter((id) => id !== seatId);
  store.setState({
    selected: wasSelected ? [...withoutSeat, seatId] : withoutSeat,
    status: "error",
    message: result.reason,
  });
}

await selectSeat("A-12");
await selectSeat("B-07");

console.log("마지막 상태:", store.getState());
