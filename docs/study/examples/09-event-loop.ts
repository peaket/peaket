function log(message: string): void {
  console.log(message);
}

log("1 동기 코드 시작");

setTimeout(() => log("2 타이머 0ms"), 0);

Promise.resolve().then(() => log("3 첫 번째 then"));

(async () => {
  log("4 async 함수 안, await 앞");
  await Promise.resolve();
  log("5 await 뒤");
})();

queueMicrotask(() => log("6 queueMicrotask"));

Promise.resolve().then(() => log("7 두 번째 then"));

log("8 동기 코드 끝");
