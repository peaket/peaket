// 화면 함수들이 받는 문맥. 화면은 이 문맥으로만 상태를 바꾸고 시트·대화상자를 연다.
import type { EventFixture, ProductFixture } from './fixtures';
import type { CancelAlertApi } from './live/cancel-alert.ts';
import type { QueueView } from './live/controller.ts';
import type { EventMeta } from './live/meta.ts';
import type { AccountDisplay } from './live/account.ts';
import type { Preference, Tier } from './live/preference.ts';
import type { BoardState } from './states';

export type ModalKey = 'logout' | 'notify' | 'cancel' | 'info' | 'pref' | 'rejoin' | 'menu';

/** 모든 화면이 쓰는 것 */
export interface BaseCtx {
  /** 지금 주소의 경로(로그인 뒤 돌아올 곳) */
  path: string;
  /** 시트·대화상자 열기. opener는 닫은 뒤 초점이 돌아갈 버튼 */
  open(key: ModalKey, opener: HTMLElement | null): void;
  /** 다시 그릴 때 정리할 타이머 */
  onCleanup(fn: () => void): void;
}

/** 퍼블리싱 화면(로비·굿즈 대기, 데이터 연결 전): `?state=`로 고른다 */
export interface Ctx extends BaseCtx {
  state: BoardState;
  /** 시연용 상태 바꾸기(같은 주소의 ?state=를 바꾸고 다시 그린다. 초점은 새 화면의 h1로) */
  go(stateName: string): void;
}

export interface EventCtx extends Ctx {
  ev: EventFixture;
}

export interface GoodsCtx extends Ctx {
  product: ProductFixture;
}

/** 머리가 쓰는 공연 값(목업과 실제 공개 요약 모두) */
export interface HeaderEvent {
  id: string;
  title: string;
  when: string;
}

/** 자동 배정 공연의 희망 조건(ADR-0212 결정 1). 직접 선택 공연이면 없다 */
export interface PrefApi {
  tiers: readonly Tier[];
  max: number;
  read(): Preference | null;
  save(p: Preference): boolean;
}

/** [차례 알림 받기](ADR-0212 결정 4). push면 창을 닫아도 서버가 보낸다(ADR-0533) */
export type AlertResult = 'push' | 'granted' | 'denied' | 'unsupported' | 'ios-install';
export interface AlertApi {
  on(): boolean;
  /** 마지막으로 켠 결과(다시 연 시트가 그대로 보인다) */
  last(): AlertResult | null;
  /** iOS·iPadOS에서 홈 화면 앱이 아니다(누르기 전에 추가 방법을 먼저 안내한다) */
  iosInstall(): boolean;
  /** 누른 동작 안에서 오디오를 열고 알림 권한을 묻는다 */
  enable(): Promise<AlertResult>;
}

/** 대기열·매진 화면(데이터 연결, ADR-0207): 상태 기계가 낸 화면 값과 동작 */
export interface LiveCtx extends BaseCtx {
  ev: EventMeta;
  view: QueueView;
  /** 머리 계정 메뉴에 보일 로그인한 팬. 받기 전·실패·비로그인이면 null(이름 없이 '계정') */
  account: AccountDisplay | null;
  pref: PrefApi | null;
  /** SCR-018 [취소표 알림 받기](ADR-0213 결정 5). 매진 화면에서만 쓴다 */
  cancelAlert: CancelAlertApi;
  /** 다른 화면으로 전체 이동(로그인 등) */
  navigate(url: string): void;
  actions: {
    /** 대기 취소(확인 대화상자 뒤). 실패하면 false */
    cancel(): Promise<boolean>;
    /** 다시 줄 서기·이 기기에서 다시 참가 */
    rejoin(): void;
    /** 사람 확인 실패 뒤 [다시 시도] */
    retry(): void;
    /** 차례 도래 유예의 [지금 입장] */
    admitNow(): void;
  };
}
