// SCR-053 스캐너 기기 목록·등록 코드의 화면 모델(d5 §7.11, docs/features/offline-gate.md §6.1·§8).
// API 값을 화면 표기로 바꾸는 순수 함수만 둔다. 실제 호출은 model/devices-query.ts와 model/use-*, 대화상자가 @peaket/api-client로 한다.

export type DeviceStatus = 'ACTIVE' | 'REVOKED' | 'RETIRED';
export type CredentialType = 'MTLS_CERT' | 'DEVICE_KEY';

export interface RawDevice {
  deviceId?: string;
  name?: string;
  promoterId?: string;
  status?: DeviceStatus;
  credentialType?: CredentialType;
  certExpiresAt?: string;
  lastSeenAt?: string;
  enrolledAt?: string;
  hasCredential?: boolean;
  activeSessionNickname?: string;
}

export interface DeviceRow {
  deviceId: string;
  name: string;
  promoterId: string;
  status: DeviceStatus;
  credentialType: CredentialType;
  certExpiresAt?: string;
  lastSeenAt?: string;
  /** 운영자가 기기를 등록한 시각 */
  enrolledAt?: string;
  /** 스캐너가 기기 키(또는 인증서)를 등록했는가. 서버가 알려 주지 않으면 없다 */
  hasCredential?: boolean;
  activeSessionNickname?: string;
}

export interface DeviceListPage {
  items: DeviceRow[];
  nextCursor: string | null;
}

/** 화면의 날짜·시각은 모두 이 시간대(KST)로 적는다. 값은 서버가 UTC ISO로 준다 */
const KST = 'Asia/Seoul';

/** 목록 응답을 화면 행으로. 없는 ID·이름은 빈 값이 아니라 '이름 없음'으로 둔다 */
export function mapDeviceList(raw: { items?: readonly RawDevice[]; nextCursor?: string | null }): DeviceListPage {
  const items = (raw.items ?? []).flatMap((d) => {
    if (!d.deviceId) return [];
    return [
      {
        deviceId: d.deviceId,
        name: d.name?.trim() || '이름 없음',
        promoterId: d.promoterId ?? '',
        status: d.status ?? 'ACTIVE',
        credentialType: d.credentialType ?? 'DEVICE_KEY',
        ...(d.certExpiresAt ? { certExpiresAt: d.certExpiresAt } : {}),
        ...(d.lastSeenAt ? { lastSeenAt: d.lastSeenAt } : {}),
        ...(d.enrolledAt ? { enrolledAt: d.enrolledAt } : {}),
        ...(d.hasCredential !== undefined ? { hasCredential: d.hasCredential } : {}),
        ...(d.activeSessionNickname ? { activeSessionNickname: d.activeSessionNickname } : {}),
      } satisfies DeviceRow,
    ];
  });
  return { items, nextCursor: raw.nextCursor ?? null };
}

export function statusLabel(status: DeviceStatus): string {
  switch (status) {
    case 'ACTIVE':
      return '사용 중';
    case 'REVOKED':
      return '폐기됨';
    case 'RETIRED':
      return '퇴역';
  }
}

export function statusTone(status: DeviceStatus): 'success' | 'danger' | 'outline' {
  return status === 'ACTIVE' ? 'success' : status === 'REVOKED' ? 'danger' : 'outline';
}

/** 서버가 로그인 세션을 아직 주지 않는다. 모르는 것을 '없음'이라고 적으면, 로그인한 기기를 빈 기기로 보게 된다 */
export const sessionText = (device: Pick<DeviceRow, 'activeSessionNickname' | 'status'>): string => device.activeSessionNickname ?? (device.status === 'ACTIVE' ? '확인할 수 없음' : '끝남');

/** 기기 자격 한 줄(d5 §7.11 상세 타일). 등록 전인지 모르면 모른다고 적는다 */
export function credentialText(device: DeviceRow): string {
  if (device.status === 'REVOKED') return '폐기됨 · 다시 등록 필요';
  if (device.status === 'RETIRED') return '퇴역함';
  const name = device.credentialType === 'MTLS_CERT' ? '기기 인증서' : '기기 키';
  if (device.hasCredential === undefined) return `${name} · 등록했는지 확인할 수 없음`;
  if (!device.hasCredential) return `${name} · 아직 등록 전`;
  return device.credentialType === 'MTLS_CERT' ? `${name} · 등록됨 · ${formatKstDate(device.certExpiresAt)}까지` : `${name} · 등록됨 · 만료 없음`;
}

/** KST 날짜 '10/15(목)'. 값이 없거나 잘못되면 '—' */
export function formatKstDate(iso: string | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const parts = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(new Date(t));
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('month')}/${get('day')}(${get('weekday')})`;
}

/** KST 날짜·시각 '10/15(목) 14:20 KST' */
export function formatKstDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(t));
  return `${formatKstDate(iso)} ${time} KST`;
}

/** 마지막 연락 '9초 전'·'6분 전'·'3일 전'. 값이 없으면 '—' */
export function relativeLastSeen(iso: string | undefined, nowMs: number): string {
  if (!iso) return '—';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '—';
  const sec = Math.max(0, Math.round((nowMs - t) / 1000));
  if (sec < 60) return `${sec}초 전`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}시간 전`;
  return `${Math.floor(hour / 24)}일 전`;
}

/** SCR-053 마지막 연락 표시. 상대 시각과 KST 절대 시각을 함께 준다. 없으면 '아직 없음' */
export function lastSeenSummary(iso: string | undefined, nowMs: number): { relative: string; absolute: string; never: boolean } {
  if (!iso || !Number.isFinite(Date.parse(iso))) return { relative: '아직 없음', absolute: '—', never: true };
  return { relative: relativeLastSeen(iso, nowMs), absolute: formatKstDateTime(iso), never: false };
}

/** 등록 코드 QR의 내용(d5 §7.11). 코드는 주소 조각에만 넣는다 */
export function enrollmentUrl(code: string, scannerOrigin: string): string {
  return `${scannerOrigin.replace(/\/+$/, '')}/enroll#code=${encodeURIComponent(code)}`;
}

export function isCodeExpired(expiresAt: string | undefined, nowMs: number): boolean {
  const t = Date.parse(expiresAt ?? '');
  return !Number.isFinite(t) || t <= nowMs;
}

/**
 * '18:14 KST까지 10분 동안 한 번 쓸 수 있습니다' 또는 만료 안내.
 * 글의 '10분'은 등록 코드 수명이고, 만료 시각(expiresAt)은 서버가 준다. 수명이 바뀌면 서버 계약과 이 글을 함께 고친다.
 */
export function enrollmentCodeNotice(expiresAt: string | undefined, nowMs: number): string {
  if (!expiresAt || isCodeExpired(expiresAt, nowMs)) return '등록 코드가 만료되었습니다. 새 코드를 만드세요';
  const time = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(expiresAt));
  return `${time} KST까지 10분 동안 한 번 쓸 수 있습니다`;
}

/** 파트너 ID를 사람이 읽을 수 있는 짧은 표기로. 이름을 받아 오기 전의 대체 표기다 */
export function promoterLabel(promoterId: string): string {
  if (!promoterId) return '배정 없음';
  return `파트너 ${promoterId.slice(0, 8)}`;
}

/** 파트너·상태 거르기. 빈 파트너 값과 'ALL'은 거르지 않는다(화면의 '전체' 고르기) */
export function filterDevices(rows: readonly DeviceRow[], f: { promoterId?: string; status?: DeviceStatus | 'ALL' }): DeviceRow[] {
  return rows.filter((d) => (f.promoterId ? d.promoterId === f.promoterId : true) && (f.status && f.status !== 'ALL' ? d.status === f.status : true));
}
