import { createServer } from "node:http";

const server = createServer((request, response) => {
  if (request.url === "/hello") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ message: "안녕" }));
    return;
  }

  response.writeHead(404, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "not found" }));
});

server.listen(0, async () => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("주소를 읽지 못했습니다");
  }

  const response = await fetch(`http://127.0.0.1:${address.port}/hello`);
  console.log(response.status, await response.json());
  server.close();
});
