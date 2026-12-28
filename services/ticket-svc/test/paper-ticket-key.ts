// 종이 표 시험의 서명 키(시험 파일이 아니다). 실행할 때마다 새로 만들어 저장소에 개인키를 두지 않는다.
import { generateKeyPairSync } from 'node:crypto';
import { PAPER_TICKET_SIGNING_KEY_ENV, PaperTicketKeys } from '../src/modules/ticket/adapters/paper-ticket-keys.js';

export interface EcJwk {
  readonly kty: 'EC';
  readonly crv: 'P-256';
  readonly x: string;
  readonly y: string;
  readonly d: string;
}

export const newSigningJwk = (): EcJwk => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }) as EcJwk;

export function newPaperKeys(): PaperTicketKeys & { readonly signer: NonNullable<PaperTicketKeys['signer']> } {
  const keys = PaperTicketKeys.fromEnv({ [PAPER_TICKET_SIGNING_KEY_ENV]: JSON.stringify(newSigningJwk()) });
  if (!keys.signer) throw new Error('시험 서명 키를 만들지 못했다');
  return Object.assign(keys, { signer: keys.signer });
}
