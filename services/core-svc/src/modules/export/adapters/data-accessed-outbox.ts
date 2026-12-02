// 접속기록 사건의 Outbox payload 부호기(W8-audit2b). JSON 대역이다(Avro 전환은 BAS-030).
// 도메인 층은 계약 생성물을 가져오지 않으므로(architecture §3.1), 생성 Zod 검사는 이 어댑터가 맡는다.
import { DataAccessed } from '@peaket/contracts/asyncapi';
import type { DataAccessedEvent } from '../domain/data-accessed.js';

export const jsonDataAccessedCodec = {
  /** 계약(asyncapi DataAccessed) 모양을 다시 보고 JSON 바이트로 만든다. 칸이 빠지면 던진다 */
  encode(e: DataAccessedEvent): Uint8Array {
    const parsed = DataAccessed.safeParse(e);
    if (!parsed.success) throw new Error('접속기록 사건이 계약 모양이 아니다');
    return new TextEncoder().encode(JSON.stringify(parsed.data));
  },
};
