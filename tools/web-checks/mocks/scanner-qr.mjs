// 스캐너 화면 검사가 함께 쓰는 입장 QR(offline-gate §2·§3). 월렛 코드를 읽지 않고 시험이 Node WebCrypto 키로 직접 서명한다

const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

/** base45. QR 영숫자 모드다 */
export function base45(bytes) {
  let out = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    const n = bytes[i] * 256 + bytes[i + 1];
    out += BASE45[n % 45] + BASE45[Math.floor(n / 45) % 45] + BASE45[Math.floor(n / 2025)];
  }
  if (bytes.length % 2 === 1) {
    const n = bytes[bytes.length - 1];
    out += BASE45[n % 45] + BASE45[Math.floor(n / 45)];
  }
  return out;
}

/** 지갑 기기 키 하나. 공개키는 압축 33바이트, keyId는 SPKI SHA-256 앞 8바이트다 */
export async function walletKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const compressed = new Uint8Array(33);
  compressed[0] = (raw[64] & 1) === 1 ? 0x03 : 0x02;
  compressed.set(raw.slice(1, 33), 1);
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const keyIdBytes = new Uint8Array(await crypto.subtle.digest('SHA-256', spki)).slice(0, 8);
  return { privateKey: pair.privateKey, keyIdBytes, keyId: Buffer.from(keyIdBytes).toString('base64url'), publicKey: Buffer.from(compressed).toString('base64url') };
}

/** QR v1: 버전 1바이트 + 티켓 16바이트 + keyId 8바이트 + 초 4바이트 + 서명 */
export async function qrOf(key, ticketId, atMs) {
  const ticket = Buffer.from(ticketId.replaceAll('-', ''), 'hex');
  const seconds = Buffer.alloc(4);
  seconds.writeUInt32BE(Math.floor(atMs / 1000));
  const message = Buffer.concat([Buffer.from('PEAKET-QR-v1'), ticket, Buffer.from(key.keyIdBytes), seconds]);
  const signature = Buffer.from(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, message));
  return base45(new Uint8Array(Buffer.concat([Buffer.from([1]), ticket, Buffer.from(key.keyIdBytes), seconds, signature])));
}
