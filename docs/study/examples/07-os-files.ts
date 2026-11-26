import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "peaket-study-"));
const file = join(dir, "hello.txt");

await writeFile(file, "안녕");
console.log(await readFile(file, "utf8"));

process.env.PEAKET_STUDY = "example";
console.log(process.env.PEAKET_STUDY);

process.on("SIGTERM", () => {
  console.log("SIGTERM을 받았습니다");
});

await rm(dir, { recursive: true, force: true });
