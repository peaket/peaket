// 카카오 우편번호 검색(공식 통합 로딩 스크립트 v2). 누른 순간에만 싣고, 준 자리 안에 펼친다(ADR-0507 결정 5).
// 파트너 화면은 COOP same-origin이라 새 창이 고른 값을 돌려주지 못한다. 그래서 open이 아니라 embed를 쓴다.
// 스크립트 주소와 값 해석은 팬 웹(apps/web shop-checkout/model/postcode.ts, ADR-0494)과 같다. 앱끼리는 가져올 수 없어 따로 둔다.
const SCRIPT_URL = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';

interface KakaoPostcodeData {
  zonecode?: string;
  address?: string;
  roadAddress?: string;
  jibunAddress?: string;
  userSelectedType?: 'R' | 'J';
}

export interface PostcodeParts {
  postalCode: string;
  address: string;
}

type PostcodeConstructor = new (options: { oncomplete: (data: KakaoPostcodeData) => void; onclose: () => void; width: string; height: string }) => {
  embed: (el: HTMLElement) => void;
};
type PostcodeWindow = Window & { kakao?: { Postcode?: PostcodeConstructor } };

export interface PostcodeHandlers {
  onComplete: (parts: PostcodeParts) => void;
  onClose: () => void;
}

/** 지번을 골랐으면 지번 주소, 아니면 도로명 주소 */
function partsOf(data: KakaoPostcodeData): PostcodeParts {
  const road = (data.roadAddress ?? '').trim();
  const jibun = (data.jibunAddress ?? '').trim();
  const base = (data.address ?? '').trim();
  const address = data.userSelectedType === 'J' ? jibun || base || road : road || base || jibun;
  return { postalCode: (data.zonecode ?? '').trim(), address };
}

export function createKakaoPostcodeLoader(doc: Document, win: Window) {
  const target = win as PostcodeWindow;
  let loading: Promise<PostcodeConstructor> | null = null;

  function load(): Promise<PostcodeConstructor> {
    const ready = target.kakao?.Postcode;
    if (ready) return Promise.resolve(ready);
    loading ??= new Promise<PostcodeConstructor>((resolve, reject) => {
      const script = doc.createElement('script');
      const settle = () => {
        script.onload = null;
        script.onerror = null;
        const Postcode = target.kakao?.Postcode;
        if (Postcode) {
          resolve(Postcode);
          return;
        }
        // 실패를 기억하지 않는다. 다음에 누르면 새로 싣는다
        script.remove();
        loading = null;
        reject(new Error('kakao-postcode-unavailable'));
      };
      script.src = SCRIPT_URL;
      script.async = true;
      script.onload = settle;
      script.onerror = settle;
      doc.head.appendChild(script);
    });
    return loading;
  }

  return {
    /** el 안에 검색을 펼친다. 스크립트를 싣지 못하면 거절한다 */
    async embed(el: HTMLElement, { onComplete, onClose }: PostcodeHandlers): Promise<void> {
      const Postcode = await load();
      new Postcode({
        oncomplete: (data) => onComplete(partsOf(data)),
        onclose: () => onClose(),
        width: '100%',
        height: '100%',
      }).embed(el);
    },
  };
}

let shared: ReturnType<typeof createKakaoPostcodeLoader> | null = null;

/** 이 문서가 함께 쓰는 하나(스크립트를 두 번 싣지 않는다) */
export function kakaoPostcode(): ReturnType<typeof createKakaoPostcodeLoader> {
  shared ??= createKakaoPostcodeLoader(document, window);
  return shared;
}
