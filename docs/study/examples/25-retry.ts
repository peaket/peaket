// 지수 백오프와 지터를 눈으로 확인하는 예제.
// 결제 서비스가 두 번 일시 오류를 낸 뒤 세 번째에 성공한다고 가정한다.

let seed = 7;

function random(): number {
  // 같은 씨앗이면 같은 값이 나오는 작은 난수기다. 실제 서비스는 Math.random을 쓴다.
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function callPayment(attempt: number): Promise<string> {
  if (attempt < 3) {
    throw new Error(`일시 오류(시도 ${attempt})`);
  }
  return "결제 승인";
}

async function withRetry(
  work: (attempt: number) => Promise<string>,
  maxAttempts: number,
  baseMs: number,
): Promise<string> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await work(attempt);
    } catch (error) {
      if (attempt === maxAttempts) throw error;

      const ceiling = baseMs * 2 ** (attempt - 1);
      const delay = Math.round(ceiling / 2 + random() * (ceiling / 2));
      console.log(
        `시도 ${attempt} 실패: ${(error as Error).message} → ${delay}ms 뒤 다시`,
      );
      await sleep(delay);
    }
  }

  throw new Error("여기에 오면 안 된다");
}

const result = await withRetry(callPayment, 5, 100);
console.log(`결과: ${result}`);
