// SCR-017 계정 설정의 본문(프로필 ⑦ → 본인확인 ① → 로그인한 기기 ② → 로그인 수단 ③ → 예매 제한 → 알림 수신 ④ → 개인정보 ⑤ → 탈퇴 ⑥).
// 미리보기(SettingsPage)와 실제 흐름(SettingsLive)이 같은 배치를 쓰도록 본문을 여기에 둔다.
// 실제 흐름에서는 값이 모두 GET /v1/identity/profile의 응답이고, 미리보기에서는 기존 보드 목업이다.
import type { ReactNode } from 'react';
import Link from 'next/link';
import { MARKETING_NOTICE, MARKETING_USE_NOTICE, OptionalNotice, PHONE_NOTICE } from '@/entities/consent-notice';
import { VERIFY_PURPOSE_TEXT, VerifyIdentityButton } from '@/features/identity-verify';
import { AdmissionDevicesPanel } from '@/features/admission-device/ui/AdmissionDevicesPanel';
import { cx } from '@/shared/lib/cx';
import { avatarText, MISSING, savedBookerText, type ConsentBoard, type OptionalConsentKind, type ProfileView } from '../model/profile';
import { LINKED_PROVIDERS, PROVIDER_INFO, RESTRICTION } from '../model/account';
import { CiConsentRow } from './CiConsentRow';
import { ConsentErrorLine } from './ConsentErrorLine';
import { ContactEditor, NicknameEditor, SavedBookerEditor, type ProfileEditing } from './ProfileEditors';
import { CopyCodeButton, SettingsDevices, WithdrawStartButton } from './SettingsFlows';

/** 휴대폰은 맨 섹션, 태블릿부터 카드(키트 .card와 같은 테두리·모서리) */
const CARD = 'md:rounded-(--r-xl) md:border md:border-solid md:border-(--border) md:bg-(--surface)';
/** 섹션 안쪽 여백(휴대폰 24·16 → 카드 20·24) */
const PAD = 'px-4 py-6 md:px-6 md:py-5';
const PROVIDERS_HREF = '/my/settings/providers';
const PRIVACY_HREF = '/policy/privacy';
const ALERTS_HREF = '/my/likes?tab=alerts';

/** 실제 흐름의 선택 동의 칸: 지금 값, 저장 중인 종류, 저장을 막는 이유(오프라인·프로필 못 읽음) */
export interface ConsentBinding {
  board: ConsentBoard;
  disabled: boolean;
  onToggle: (kind: OptionalConsentKind, next: boolean) => void;
}

/** 실제 흐름의 프로필 읽기 상태(첫 그리기·읽는 중·실패) */
export interface AccountLoad {
  loading?: boolean;
  /** 실패했을 때의 안내와 [다시 시도] */
  error?: { text: string; traceId?: string } | null;
  offline?: boolean;
  onRetry?: () => void;
}

export interface AccountViewProps extends AccountLoad {
  profile: ProfileView;
  /** 휴대폰 본인확인을 마쳤는가(미리보기 '본인확인 전'은 false) */
  verified: boolean;
  /** 로그인 수단 이름. 실제 흐름은 로그인 수단 목록을 받기 전이라 null(목업 제공자 이름을 보이지 않는다) */
  providerLabel: string | null;
  restricted: boolean;
  live: boolean;
  /** 실제 흐름의 선택 동의. 미리보기면 null(기존 보드의 정적 토글을 그린다) */
  consents?: ConsentBinding | null;
  /** 실제 흐름의 프로필 고치기. 미리보기면 null(누를 수 없는 보드 모양) */
  editing?: ProfileEditing | null;
  /** 실제 흐름의 가려진 내 후기 목록. 서버 값 캐시를 싣는 부품이라 늦게 싣는 쪽(SettingsLive)이 넘긴다 */
  hiddenReviews?: ReactNode;
}

export function AccountView({
  profile,
  verified,
  providerLabel,
  restricted,
  live,
  consents = null,
  editing = null,
  hiddenReviews = null,
  loading = false,
  error = null,
  offline = false,
  onRetry,
}: AccountViewProps) {
  const subtitle = loading
    ? '계정 정보를 불러오는 중입니다'
    : error
      ? '계정 정보를 불러오지 못했습니다'
      : providerLabel
        ? `${profile.nickname} · ${providerLabel}로 로그인했습니다`
        : `${profile.nickname} · 로그인했습니다`;

  return (
    <div className="pb-10 md:px-6 md:pt-6 md:pb-12 lg:mx-auto lg:grid lg:w-full lg:max-w-[1040px] lg:grid-cols-12 lg:items-start lg:gap-x-6 lg:px-8 lg:pt-8 lg:pb-16">
      <SideMenu profile={profile} verified={verified} />
      <div className="col md:gap-4 lg:col-span-9 lg:gap-5">
        <div className="col px-4 pt-5 pb-2 md:px-0 md:pt-0 lg:pb-0" style={{ gap: 4 }}>
          <h1 className="t-xl md:text-[32px] md:leading-[42px] md:tracking-[-.01em]">계정 설정</h1>
          <p className="t-sm muted">{subtitle}</p>
        </div>

        {offline ? (
          <div className="banner banner-info mx-4 md:mx-0" role="status">
            <i className="ic ic-wifi-off" aria-hidden="true" />
            <div className="banner-body">인터넷 연결이 끊겼습니다. 연결되면 다시 불러오고 동의를 바꿀 수 있습니다</div>
          </div>
        ) : null}

        {error ? (
          <div className="banner banner-danger mx-4 md:mx-0" role="alert">
            <i className="ic ic-alert-circle" aria-hidden="true" />
            <div className="banner-body col" style={{ gap: 8, alignItems: 'flex-start' }}>
              <span>{error.text}</span>
              {error.traceId ? (
                <span className="t-xs">
                  문의 번호 <span className="mono">{error.traceId}</span>
                </span>
              ) : null}
              {onRetry ? (
                <button className="btn btn-outline btn-sm" type="button" onClick={onRetry}>
                  다시 시도
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="col md:grid md:grid-cols-2 md:gap-4 lg:gap-5">
          <ProfileSection profile={profile} providerLabel={providerLabel} live={live} consents={consents} editing={editing} loading={loading} />
          <Gap />
          <VerifySection verified={verified} verifiedAt={profile.verifiedAt} loading={loading} unknown={Boolean(error)} consents={consents} />
          <Gap />
          <DevicesSection providerLabel={providerLabel} />
          <Gap />
          <AdmissionDevicesPanel live={live} />
          <Gap />
          <ProvidersSection />
          <Gap />
          <RestrictionSection restricted={restricted} />
          <Gap />
          <NotificationSection consents={consents} />
          <Gap />
          {hiddenReviews && !loading && !error ? <HiddenReviewSection>{hiddenReviews}</HiddenReviewSection> : null}
          <Gap />
          <PrivacySection />
          <Gap />
          <WithdrawSection />
        </div>
      </div>
    </div>
  );
}

function Gap() {
  return <div className="section-gap md:hidden" aria-hidden="true" />;
}

const NOTIFICATIONS_HREF = '/my/settings/notifications';

/** 데스크톱 왼쪽: 프로필 요약 + 계정 설정 메뉴(한 메뉴가 한 페이지를 연다) */
function SideMenu({ profile, verified }: { profile: ProfileView; verified: boolean }) {
  const items = [
    { href: '/my/settings', icon: 'user', label: '계정 설정', current: true },
    { href: NOTIFICATIONS_HREF, icon: 'bell', label: '알림 설정' },
    { href: PROVIDERS_HREF, icon: 'key', label: '로그인 수단·계정 합치기' },
    { href: PRIVACY_HREF, icon: 'doc', label: '개인정보 처리방침' },
  ];
  return (
    <div className="hidden lg:col-span-3 lg:flex lg:flex-col" style={{ gap: 20 }}>
      <div className="row" style={{ gap: 12 }}>
        <span className="avatar" style={{ width: 44, height: 44, fontSize: 16 }} aria-hidden="true">
          {avatarText(profile.nickname)}
        </span>
        <span className="col" style={{ gap: 4, alignItems: 'flex-start' }}>
          <strong className="t-md fw-b">{profile.nickname}</strong>
          {verified ? (
            <span className="badge badge-success">
              <i className="ic ic-check" aria-hidden="true" />
              본인확인 완료
            </span>
          ) : null}
        </span>
      </div>
      <nav className="col" style={{ gap: 2 }} aria-label="계정 설정 메뉴">
        {items.map((it) => (
          <Link key={it.label} className={cx('menu-item', it.current && 'is-active')} href={it.href} aria-current={it.current ? 'page' : undefined}>
            <i className={`ic ic-${it.icon} ic-16`} aria-hidden="true" />
            {it.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function ProfileSection({
  profile,
  providerLabel,
  live,
  consents,
  editing,
  loading,
}: {
  profile: ProfileView;
  providerLabel: string | null;
  live: boolean;
  consents: ConsentBinding | null;
  editing: ProfileEditing | null;
  loading: boolean;
}) {
  return (
    <section className={cx('col gap-1 px-4 pt-3 pb-6 md:col-span-2 md:gap-0 md:px-6 md:pt-5 md:pb-1', CARD)} aria-labelledby="h-profile" aria-busy={loading || undefined}>
      <div className="section-title md:pb-1">
        <h2 id="h-profile">프로필</h2>
      </div>
      <ul className="col md:grid md:grid-cols-2 md:gap-x-8">
        {editing ? (
          <NicknameEditor key={profile.nickname} nickname={profile.nickname} editing={editing} />
        ) : (
        <li className="li">
          <span className="col grow" style={{ gap: 2 }}>
            <span className="li-sub">닉네임</span>
            <span className="li-title">{profile.nickname}</span>
          </span>
          <button className="btn btn-outline btn-sm" type="button" aria-label="닉네임 바꾸기">
            바꾸기
          </button>
        </li>
        )}
        <li className="li">
          <span className="col grow" style={{ gap: 2 }}>
            <span className="li-sub">내 회원 코드</span>
            <span className="li-title mono">{profile.memberCode}</span>
            <span className="li-sub">티켓을 양도받을 때 보내는 분에게 알려 주는 코드입니다</span>
          </span>
          {profile.memberCode === MISSING ? null : <CopyCodeButton code={profile.memberCode} />}
        </li>
        {editing ? (
          <ContactEditor phoneMasked={profile.phoneMasked} editing={editing} />
        ) : (
        <li className="li md:border-b-0">
          <span className="col grow" style={{ gap: 2 }}>
            <span className="li-sub">연락처</span>
            <span className="li-title num">{profile.phoneMasked}</span>
            <span className="li-sub">{providerLabel ? `바꾸기 전에 ${providerLabel}로 다시 로그인합니다` : '바꾸기 전에 다시 로그인해 확인합니다'}</span>
          </span>
          <button className="btn btn-outline btn-sm" type="button" aria-label="연락처 바꾸기">
            바꾸기
          </button>
        </li>
        )}
        {consents ? (
          // 휴대폰 번호 수집 동의(PRIVACY_PHONE). 철회하면 계정의 번호도 비운다(openapi DELETE /v1/identity/consents/{kind})
          <li className="li md:border-b-0">
            <span className="col grow" style={{ gap: 2 }}>
              <label className="li-title" htmlFor="sw-phone-consent">
                휴대폰 번호 수집 <span className="t-sm muted">(선택)</span>
              </label>
              <span className="li-sub">동의를 철회하면 양도받는 분 찾기와 공연 당일 문자 알림에 번호를 쓰지 않습니다</span>
              <OptionalNotice items={PHONE_NOTICE} />
              <ConsentErrorLine board={consents.board} kind="PRIVACY_PHONE" />
            </span>
            <ConsentSwitch id="sw-phone-consent" kind="PRIVACY_PHONE" binding={consents} />
          </li>
        ) : null}
        {editing ? (
          <SavedBookerEditor key={savedBookerText(profile)} profile={profile} editing={editing} />
        ) : (
        <li className="li md:border-b-0">
          <span className="col grow" style={{ gap: 2 }}>
            <span className="li-title">저장된 예매자 정보</span>
            {/* 관리 화면은 아직 정본 경로가 없다(d5 §5.17 ⑦). 값은 실제 흐름에서만 서버 값을 보인다 */}
            {live ? <span className="li-sub num">{savedBookerText(profile)}</span> : null}
          </span>
          <button className="btn btn-outline btn-sm" type="button" aria-label="저장된 예매자 정보 관리">
            관리
          </button>
        </li>
        )}
      </ul>
    </section>
  );
}

function VerifySection({ verified, verifiedAt, loading, unknown, consents }: { verified: boolean; verifiedAt: string; loading: boolean; unknown: boolean; consents: ConsentBinding | null }) {
  return (
    <section className={cx('col gap-3 md:col-span-2', PAD, CARD)} aria-labelledby="h-verify" aria-busy={loading || undefined}>
      <div className="section-title">
        <h2 id="h-verify">휴대폰 본인확인</h2>
        {verified && !loading && !unknown ? (
          <span className="badge badge-success">
            <i className="ic ic-check" aria-hidden="true" />
            완료
          </span>
        ) : null}
      </div>
      {loading ? (
        <p className="t-sm muted" role="status">
          본인확인 상태를 불러오는 중입니다
        </p>
      ) : unknown ? (
        <p className="t-sm muted" role="status">
          본인확인 상태를 확인하지 못했습니다
        </p>
      ) : verified ? (
        <>
          <dl className="kv md:hidden">
            <dt>인증한 날</dt>
            <dd>{verifiedAt}</dd>
          </dl>
          <p className="t-sm muted md:hidden">계정당 한 번 인증합니다.</p>
          <div className="row between hidden md:flex">
            <span className="t-sm">
              <span className="muted">인증한 날</span> <span className="num fw-b">{verifiedAt}</span>
            </span>
            <span className="t-sm muted">계정당 한 번 인증합니다.</span>
          </div>
        </>
      ) : (
        // 본인확인 전이면 [지금 본인확인](d5 §5.17 ①). 본인확인 창구의 하나다(docs/features/identity.md §5 '창구', BUILD_ORDER BOT-020)
        <div className="col" style={{ gap: 8 }}>
          <p className="t-sm muted" id="vf-purpose-settings">
            {VERIFY_PURPOSE_TEXT.first}
          </p>
          <VerifyIdentityButton className="btn btn-secondary" describedBy="vf-purpose-settings" style={{ alignSelf: 'flex-start' }}>
            지금 본인확인
          </VerifyIdentityButton>
        </div>
      )}
      {consents && !loading && !unknown ? <CiConsentRow binding={consents} /> : null}
    </section>
  );
}

function DevicesSection({ providerLabel }: { providerLabel: string | null }) {
  return (
    <section className={cx('col gap-2 md:col-span-2', PAD, CARD)} aria-labelledby="h-dev">
      <div className="section-title">
        <h2 id="h-dev">로그인한 기기</h2>
        <span className="t-sm muted">최대 5대</span>
      </div>
      <SettingsDevices />
      <p className="t-xs muted row" style={{ gap: 6 }}>
        <i className="ic ic-shield ic-14" aria-hidden="true" />
        {providerLabel ? `다른 기기에서 로그아웃하기 전에 ${providerLabel}로 다시 로그인합니다` : '다른 기기에서 로그아웃하기 전에 한 번 더 로그인해 확인합니다'}
      </p>
    </section>
  );
}

function ProvidersSection() {
  const labels = LINKED_PROVIDERS.map((p) => PROVIDER_INFO[p].label).join(' · ');
  return (
    <section className={cx('col gap-3.5', PAD, CARD)} aria-labelledby="h-prov">
      <div className="section-title">
        <h2 id="h-prov">로그인 수단</h2>
      </div>
      <div className="row" style={{ gap: 8 }}>
        {LINKED_PROVIDERS.map((p) => (
          <span key={p} className={`btn ${PROVIDER_INFO[p].btn}`} aria-hidden="true" style={{ width: 36, minHeight: 36, padding: 0 }}>
            <i className={`prov ${PROVIDER_INFO[p].prov}`} />
          </span>
        ))}
        <span className="t-md grow" style={{ marginLeft: 4 }}>
          {labels} 연결됨
        </span>
      </div>
      <Link className="link-more" href={PROVIDERS_HREF}>
        로그인 수단·계정 합치기
        <i className="ic ic-chevron-right" aria-hidden="true" />
      </Link>
    </section>
  );
}

function HiddenReviewSection({ children }: { children: ReactNode }) {
  return (
    <section className={cx('col gap-3 md:col-span-2', PAD, CARD)} aria-labelledby="h-hidden-reviews">
      <div className="section-title">
        <h2 id="h-hidden-reviews">가려진 내 후기</h2>
      </div>
      {children}
    </section>
  );
}

function RestrictionSection({ restricted }: { restricted: boolean }) {
  return (
    <section className={cx('col gap-2.5', PAD, CARD)} aria-labelledby="h-limit">
      <div className="section-title">
        <h2 id="h-limit">예매 제한</h2>
        {restricted ? (
          <span className="badge badge-danger">
            제한 중 · 소명 기한 <span className="num">{RESTRICTION.appealDeadlineText}</span>
          </span>
        ) : (
          <span className="badge">없음</span>
        )}
      </div>
      {restricted ? (
        <Link className="link-more" href={RESTRICTION.appealHref}>
          소명하기
          <i className="ic ic-chevron-right" aria-hidden="true" />
        </Link>
      ) : (
        <p className="t-sm muted">제한이 생기면 이유와 소명 기한을 이메일로 알려 드리고, 여기에서 소명할 수 있습니다.</p>
      )}
    </section>
  );
}

function NotificationSection({ consents }: { consents: ConsentBinding | null }) {
  return (
    <section
      className={cx('col gap-1 px-4 py-6 md:col-span-2 md:gap-0 md:px-6 md:pt-5 md:pb-1 lg:col-span-1 lg:self-start', CARD)}
      aria-labelledby="h-noti"
    >
      <div className="section-title md:pb-1">
        <h2 id="h-noti">알림 수신</h2>
      </div>
      <ul className="col">
        <li className="li">
          <span className="col grow" style={{ gap: 2 }}>
            <Link className="li-title" href={NOTIFICATIONS_HREF}>
              알림 받는 방법 설정
            </Link>
            <span className="li-sub">오픈·취소표 알림을 받을 방법을 고릅니다</span>
          </span>
          <Link className="link-more" href={NOTIFICATIONS_HREF}>
            설정
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </li>
        <li className="li">
          <Link className="link-more" href={ALERTS_HREF}>
            오픈·취소표 신청 목록
            <i className="ic ic-chevron-right" aria-hidden="true" />
          </Link>
        </li>
        <li className="li md:border-b-0">
          <span className="col grow" style={{ gap: 2 }}>
            <label className="li-title" htmlFor="sw-mkt">
              광고성 정보 수신 동의 <span className="t-sm muted">(선택)</span>
            </label>
            <span className="t-sm muted">피켓이 이메일과 웹 푸시로 보내는 공연·상품 소식</span>
            <OptionalNotice items={MARKETING_NOTICE} />
            {consents ? <ConsentErrorLine board={consents.board} kind="MARKETING" /> : null}
          </span>
          {consents ? (
            <ConsentSwitch id="sw-mkt" kind="MARKETING" binding={consents} />
          ) : (
            <input className="sw" type="checkbox" role="switch" id="sw-mkt" />
          )}
        </li>
        <li className="li md:border-b-0">
          <span className="col grow" style={{ gap: 2 }}>
            <label className="li-title" htmlFor="sw-mkt-use">
              개인정보의 홍보 이용 동의 <span className="t-sm muted">(선택)</span>
            </label>
            <span className="t-sm muted">위 동의와 둘 다 켜야 소식을 보냅니다</span>
            <OptionalNotice items={MARKETING_USE_NOTICE} />
            {consents ? <ConsentErrorLine board={consents.board} kind="MARKETING_USE" /> : null}
          </span>
          {consents ? (
            <ConsentSwitch id="sw-mkt-use" kind="MARKETING_USE" binding={consents} />
          ) : (
            <input className="sw" type="checkbox" role="switch" id="sw-mkt-use" />
          )}
        </li>
      </ul>
    </section>
  );
}

/** 선택 동의 스위치. 저장 중에는 꺼 두어 연타를 막고, 저장 중임을 낭독기에 알린다 */
function ConsentSwitch({ id, kind, binding }: { id: string; kind: OptionalConsentKind; binding: ConsentBinding }) {
  const saving = binding.board.saving === kind;
  return (
    <input
      className="sw"
      type="checkbox"
      role="switch"
      id={id}
      checked={binding.board.values[kind]}
      disabled={binding.disabled || saving}
      aria-busy={saving || undefined}
      onChange={(e) => binding.onToggle(kind, e.target.checked)}
    />
  );
}

function PrivacySection() {
  return (
    <section className={cx('col gap-1 px-4 py-6 md:self-start md:px-6 md:pt-5 md:pb-2', CARD)} aria-labelledby="h-privacy">
      <div className="section-title">
        <h2 id="h-privacy">개인정보</h2>
      </div>
      <Link className="li md:border-b-0" href={PRIVACY_HREF} style={{ color: 'inherit' }}>
        <span className="li-title grow">개인정보 처리방침</span>
        <i className="ic ic-chevron-right" aria-hidden="true" />
      </Link>
    </section>
  );
}

function WithdrawSection() {
  return (
    <section
      className={cx('col gap-3 px-4 pt-6 pb-2 md:self-start md:px-6 md:py-5 lg:col-span-2 lg:flex-row lg:items-center lg:gap-6 lg:self-auto lg:p-6', CARD)}
      aria-labelledby="h-del"
    >
      <div className="col gap-3 lg:grow lg:gap-1.5">
        <div className="section-title">
          <h2 id="h-del" className="tx-danger">
            회원 탈퇴
          </h2>
        </div>
        <p className="t-sm muted">탈퇴하면 주문·결제 기록은 법에 따라 5년간 분리 보관 후 파기됩니다</p>
      </div>
      <WithdrawStartButton className="btn btn-danger-outline btn-block lg:w-auto" />
    </section>
  );
}
