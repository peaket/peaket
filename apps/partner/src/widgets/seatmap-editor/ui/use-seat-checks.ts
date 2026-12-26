'use client';
// 좌석맵의 확인 거리(휠체어석 기준·겹침·도형 밖·입장 게이트)를 Worker에서 센다. 5만 석이면 한 번에 0.4초쯤 걸려,
// 편집마다 화면에서 세면 화살표 한 번에 화면이 멈췄다(FE-T33, 2026-12-27). 편집이 멈춘 뒤에 세고, 그동안은 앞 결과를 보인다.
import { useEffect, useState } from 'react';
import type { EditorDoc } from '@/entities/seatmap';
import type { CheckReply } from '../model/worker-protocol';
import { checkDoc } from './controller';

const SETTLE_MS = 300;
const NOTHING: CheckReply = { warnings: [], gateGaps: [] };

export function useSeatChecks(doc: EditorDoc): CheckReply {
  const [checks, setChecks] = useState(NOTHING);
  useEffect(() => {
    let isStale = false;
    const timer = setTimeout(() => {
      // 세지 못해도 편집과 저장은 된다. 저장할 때 서버가 다시 본다
      checkDoc(doc).then(
        (next) => {
          if (!isStale) setChecks(next);
        },
        () => {},
      );
    }, SETTLE_MS);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [doc]);
  return checks;
}
