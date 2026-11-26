import { lookup } from "node:dns/promises";

const result = await lookup("example.com");
console.log(result);
