import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

type Next = () => void;
type Middleware = (request: IncomingMessage, response: ServerResponse, next: Next) => void;
type Handler = () => void;

const seats = new Map<string, string>([
  ["A-1", "free"],
  ["A-2", "held"],
]);

const requestLog: Middleware = (request, response, next) => {
  console.log(`[log] ${request.method} ${request.url}`);
  response.on("finish", () => {
    console.log(`[log] ${request.method} ${request.url} -> ${response.statusCode}`);
  });
  next();
};

const jsonOnly: Middleware = (request, response, next) => {
  const contentType = request.headers["content-type"] ?? "";
  if (request.method === "POST" && !contentType.startsWith("application/json")) {
    sendProblem(response, 415, "Unsupported Media Type");
    return;
  }
  next();
};

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function sendProblem(response: ServerResponse, status: number, title: string): void {
  response.writeHead(status, { "content-type": "application/problem+json" });
  response.end(JSON.stringify({ type: "about:blank", title, status }));
}

function run(
  middlewares: Middleware[],
  request: IncomingMessage,
  response: ServerResponse,
  done: Handler,
): void {
  const [first, ...rest] = middlewares;
  if (first === undefined) {
    done();
    return;
  }
  first(request, response, () => run(rest, request, response, done));
}

const server = createServer((request, response) => {
  const path = (request.url ?? "/").split("?")[0];
  const match = /^\/seats\/([^/]+)(\/holds)?$/.exec(path);
  const seatId = match?.[1] ?? "";
  const isHold = match?.[2] === "/holds";

  let handler: Handler = () => sendProblem(response, 404, "Not Found");

  if (match !== null && request.method === "GET" && !isHold) {
    handler = () => {
      const status = seats.get(seatId);
      if (status === undefined) {
        sendProblem(response, 404, "Not Found");
        return;
      }
      sendJson(response, 200, { seatId, status });
    };
  } else if (match !== null && request.method === "POST" && isHold) {
    handler = () => {
      if (!seats.has(seatId)) {
        sendProblem(response, 404, "Not Found");
        return;
      }
      if (seats.get(seatId) === "held") {
        sendProblem(response, 409, "Seat Already Held");
        return;
      }
      seats.set(seatId, "held");
      sendJson(response, 201, { seatId, status: "held" });
    };
  }

  run([requestLog, jsonOnly], request, response, handler);
});

server.listen(0, async () => {
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("주소를 읽지 못했습니다");
  }

  const base = `http://127.0.0.1:${address.port}`;

  const free = await fetch(`${base}/seats/A-1`);
  console.log(free.status, await free.json());

  const missing = await fetch(`${base}/seats/A-9`);
  console.log(missing.status, await missing.json());

  const held = await fetch(`${base}/seats/A-2/holds`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  console.log(held.status, await held.json());

  const wrongType = await fetch(`${base}/seats/A-1/holds`, {
    method: "POST",
    body: "{}",
  });
  console.log(wrongType.status, await wrongType.json());

  server.close();
});
