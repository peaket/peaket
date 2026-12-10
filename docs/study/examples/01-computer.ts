import os from "node:os";

const pid: number = process.pid;
const memoryMb: number = Math.round(process.memoryUsage().rss / 1024 / 1024);
const cpuCount: number = os.cpus().length;

console.log({ pid, memoryMb, cpuCount });
