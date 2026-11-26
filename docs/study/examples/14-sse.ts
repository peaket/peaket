import { createServer } from "node:http";

type SeatEvent = { seatId: string; state: "held" | "sold" };

const events: SeatEvent[] = [
  { seatId: "A-1", state: "held" },
  { seatId: "A-1", state: "sold" },
  { seatId: "A-2", state: "held" },
];

const server = createServer((request, response) => {
  if (request.url !== "/seats") {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("not found");
    return;
  }

  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "close",
  });

  events.forEach((event, index) => {
    response.write(`id: ${index + 1}\n`);
    response.write("event: seat\n");
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  });

  response.end();
});

server.listen(0, async () => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("주소를 읽지 못했습니다");
  }

  const response = await fetch(`http://127.0.0.1:${address.port}/seats`, {
    headers: { accept: "text/event-stream" },
  });

  if (response.body === null) {
    throw new Error("응답 본문이 없습니다");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let received = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      const lines = chunk.split("\n");
      const id = lines.find((line) => line.startsWith("id: "))?.slice(4) ?? "";
      const name = lines.find((line) => line.startsWith("event: "))?.slice(7) ?? "message";
      const data = lines
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice(6))
        .join("\n");
      if (data === "") continue;
      received += 1;
      console.log(`id=${id} event=${name} data=${data}`);
    }
  }

  console.log(`받은 사건 ${received}개, 연결이 끝났습니다`);
  server.close();
});
