// 셸과 '내 계정'이 함께 쓰는 계정 표시 규칙(ADR-0508, d5 §3.2). 서버 값에서 보일 글만 고른다.
import type { PartnerSessionSelf } from '@peaket/api-client/model';

/** 읽기 하나의 상태. retrying은 실패한 뒤 다시 읽는 중이다 */
export type Read<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'failed'; retrying: boolean };

export type SessionRead = Read<PartnerSessionSelf>;
export type CompanyRead = Read<string>;

const valueOf = <T>(read: Read<T>): T | null => (read.status === 'ready' ? read.value : null);

/** 이름 자리의 글: 표시 이름, 없거나 빈칸뿐이면 가린 이메일 */
const nameOf = (self: PartnerSessionSelf): string => self.displayName?.trim() || self.emailMasked;

/** 첫 글자 하나. 한글·이모지가 반으로 잘리지 않게 코드 포인트로 센다 */
const firstLetter = (text: string): string | null => [...text.trim()][0] ?? null;

/** 동그란 글자: 이름, 없으면 회사 이름, 그것도 없으면 이메일의 첫 글자. 더 앞선 값을 읽는 중이면 비워 둔다 */
function avatarOf(session: SessionRead, company: CompanyRead): string | null {
  if (session.status === 'loading') return null;
  const self = valueOf(session);
  const name = self?.displayName?.trim();
  if (name) return firstLetter(name);
  if (company.status === 'loading') return null;
  return firstLetter(valueOf(company) ?? '') ?? firstLetter(self?.emailMasked ?? '');
}

export interface AccountView {
  /** 화면에 보일 상태: 하나라도 실패했으면 실패다(읽은 값은 그대로 보인다) */
  status: 'ready' | 'loading' | 'failed' | 'retrying';
  name: string | null;
  emailMasked: string | null;
  /** 확인한 역할. 모르면 null */
  role: PartnerSessionSelf['role'] | null;
  companyName: string | null;
  avatarText: string | null;
}

function statusOf(reads: readonly Read<unknown>[]): AccountView['status'] {
  const failed = reads.filter((r) => r.status === 'failed');
  if (failed.length > 0) return failed.some((r) => r.retrying) ? 'retrying' : 'failed';
  return reads.some((r) => r.status === 'loading') ? 'loading' : 'ready';
}

export function accountViewOf(session: SessionRead, company: CompanyRead): AccountView {
  const self = valueOf(session);
  return {
    status: statusOf([session, company]),
    name: self && nameOf(self),
    emailMasked: self?.emailMasked ?? null,
    role: self?.role ?? null,
    companyName: valueOf(company),
    avatarText: avatarOf(session, company),
  };
}
