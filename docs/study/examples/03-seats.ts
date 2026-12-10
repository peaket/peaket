type Seat = { id: string; grade: "VIP" | "R" | "S" };

const seats: Seat[] = [
  { id: "A-1", grade: "VIP" },
  { id: "B-2", grade: "R" },
];

const byId = new Map<string, Seat>(seats.map((seat) => [seat.id, seat]));
console.log(byId.get("A-1"));
console.log(JSON.stringify(seats));
