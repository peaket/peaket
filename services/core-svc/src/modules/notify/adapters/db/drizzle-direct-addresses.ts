// 로그인할 수 없게 된 사람(병합으로 사라진 계정, 탈퇴한 계정)에게 한 번 보낼 주소(0167, docs/data.md notification_direct_address, ADR-0681).
// 받은 파드가 아닌 파드도 보낼 수 있게 DB에 두되, AES-256-GCM으로 잠그고 보낸 뒤 바로 지운다. 발송기 연결(core_notify)로만 쓴다.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import type { Database } from '@peaket/platform';
import { and, eq, gt } from 'drizzle-orm';
import type { DirectAddresses } from '../../domain/fan-notify-ports.js';
import { notificationDirectAddress } from './schema.js';

const IV_BYTES = 12;
const TAG_BYTES = 16;

export class DrizzleDirectAddresses implements DirectAddresses {
  readonly #key: Buffer;

  /** @param secret 알림 서명 키(base64url 32바이트 이상). 쓰임새가 다른 열쇠를 이 키에서 따로 뽑는다(HKDF) */
  constructor(
    private readonly database: Database,
    secret: string,
  ) {
    this.#key = Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'base64url'), Buffer.alloc(0), 'peaket.notify.direct-address.v1', 32));
  }

  async put(dedupKey: string, email: string, expiresAt: Date): Promise<void> {
    await this.database.db.insert(notificationDirectAddress).values({ dedupKey, sealedAddress: this.#seal(dedupKey, email), expiresAt }).onConflictDoNothing();
  }

  async get(dedupKey: string, now: Date): Promise<string | undefined> {
    const [row] = await this.database.db
      .select({ sealed: notificationDirectAddress.sealedAddress })
      .from(notificationDirectAddress)
      .where(and(eq(notificationDirectAddress.dedupKey, dedupKey), gt(notificationDirectAddress.expiresAt, now)));
    return row ? this.#open(dedupKey, row.sealed) : undefined;
  }

  async delete(dedupKey: string): Promise<void> {
    await this.database.db.delete(notificationDirectAddress).where(eq(notificationDirectAddress.dedupKey, dedupKey));
  }

  /** 다른 알림의 행과 바꿔치기하지 못하게 중복 키를 함께 묶는다 */
  #seal(dedupKey: string, email: string): Buffer {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv).setAAD(Buffer.from(dedupKey, 'utf8'));
    return Buffer.concat([iv, cipher.update(email, 'utf8'), cipher.final(), cipher.getAuthTag()]);
  }

  #open(dedupKey: string, sealed: Buffer): string {
    const decipher = createDecipheriv('aes-256-gcm', this.#key, sealed.subarray(0, IV_BYTES)).setAAD(Buffer.from(dedupKey, 'utf8'));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES, sealed.length - TAG_BYTES)), decipher.final()]).toString('utf8');
  }
}
