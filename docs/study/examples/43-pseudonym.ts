import { createHmac } from "node:crypto";

// 실제 시스템에서는 이 키를 코드에 두지 않고 KMS(키 관리 서비스)에서 받아 쓴다.
const secret = "study-only-key-do-not-use-in-production";

function pseudonym(scope: string, value: string): string {
  return createHmac("sha256", secret)
    .update(`${scope}:${value}`)
    .digest("hex")
    .slice(0, 16);
}

const account = "fan-1042";
const events = ["EV-001", "EV-001", "EV-002"];

for (const eventId of events) {
  console.log(eventId, pseudonym(eventId, account));
}

const distinct = new Set(events.map((eventId) => pseudonym(eventId, account)));
console.log("서로 다른 가명 수:", distinct.size);
