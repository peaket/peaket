'use client';
// 순번 추첨 체험: 실제 순번과 같은 계산(recomputeOrder)으로 가상의 참가자 여덟 명을 섞는다.
// 공개 숫자를 바꾸면 순서가 모두 바뀌고, 같은 숫자로 다시 섞으면 똑같은 순서가 나오는 것을 눈으로 보여 준다.
import { useEffect, useState } from 'react';

const PEOPLE = ['지민', '하늘', '도윤', '서아', '유진', '민재', '소율', '태오'] as const;
const DEMO_EVENT = 'peaket-demo';
const DEMO_SEED = '5e'.repeat(32);

const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const hashOf = async (text: string) => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));

/** 공개 숫자 하나로 여덟 명의 순서를 정한다 */
async function draw(round: number): Promise<string[]> {
  // 계산 모듈은 체험할 때만 쓰므로 첫 JS에 넣지 않는다
  const { merkleRootHex, recomputeOrder } = await import('../model/recompute');
  const tokens = await Promise.all(PEOPLE.map(async (name) => ({ name, hash: await hashOf(`demo:${name}`) })));
  const sortedTokens = tokens.map((t) => t.hash).sort();
  const order = await recomputeOrder({ eventId: DEMO_EVENT, seedHex: DEMO_SEED, beaconHex: await hashOf(String(round)), sortedTokens, rootHex: await merkleRootHex(sortedTokens) });
  return order.map((h) => tokens.find((t) => t.hash === h)!.name);
}

// 고른 분포를 위해 거절 표본 추출을 쓴다. 2**32를 90_000_000으로 나눈 나머지를 뺀 끝(LIMIT)은
// 90_000_000의 배수라서 넘는 값은 버리고 다시 뽑는다. 남은 값에 % 90_000_000을 하면 각 값이 정확히 47번씩 나온다.
// 나눗셈·반올림 대신 경계 비교로 거른 뒤 나머지를 쓴다(CodeQL js/biased-cryptographic-random이 인정하는 꼴).
const newRound = () => {
  const RANGE = 90_000_000;
  const LIMIT = 0x100000000 - (0x100000000 % RANGE);
  let value = crypto.getRandomValues(new Uint32Array(1))[0]!;
  while (value >= LIMIT) value = crypto.getRandomValues(new Uint32Array(1))[0]!;
  return 10_000_000 + (value % RANGE);
};

export function ShuffleDemo() {
  const [round, setRound] = useState(31_415_926);
  const [order, setOrder] = useState<readonly string[]>(PEOPLE);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let live = true;
    void draw(round).then((o) => live && setOrder(o));
    return () => {
      live = false;
    };
  }, [round]);

  return (
    <div className="card col gap-5 p-4 md:p-6">
      <div className="row wrap between gap-3">
        <p className="t-sm">
          외부 기관의 숫자 <strong className="num t-md">{round.toLocaleString('ko-KR')}</strong>
        </p>
        <div className="row wrap gap-2">
          <button
            className="btn btn-outline"
            type="button"
            onClick={() => {
              const before = order.join();
              void draw(round).then((o) => setMessage(o.join() === before ? '같은 숫자라서 똑같은 순서가 나왔습니다' : ''));
            }}
          >
            같은 숫자로 다시 계산
          </button>
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => {
              setMessage('새 숫자가 나와 순서가 모두 바뀌었습니다');
              setRound(newRound());
            }}
          >
            새 숫자 받기
          </button>
        </div>
      </div>
      {/* 이름마다 자리를 절대 위치로 두어, 순서가 바뀌면 사람 카드가 새 자리로 미끄러진다 */}
      <ol className="relative h-[232px] md:h-[104px]" aria-label="정해진 순서">
        {PEOPLE.map((name) => {
          const at = order.indexOf(name);
          return (
            <li
              key={name}
              className="absolute top-0 left-0 w-1/4 p-1 motion-safe:transition-transform motion-safe:duration-[600ms] motion-safe:ease-enter-expressive md:w-[12.5%] [--col:calc(var(--at)-4*var(--row))] md:[--col:var(--at)] [--shift:calc(var(--row)*116px)] md:[--shift:0px]"
              style={{ '--at': at, '--row': Math.floor(at / 4), transform: 'translate(calc(var(--col) * 100%), var(--shift))', order: at } as React.CSSProperties}
            >
              <span className="card-flat col items-center gap-1 py-3 text-center">
                <span className="t-lg num" style={{ color: 'var(--link)' }}>
                  {at + 1}
                </span>
                <span className="t-sm fw-b">{name}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="t-sm muted min-h-5" role="status">
        {message}
      </p>
    </div>
  );
}
