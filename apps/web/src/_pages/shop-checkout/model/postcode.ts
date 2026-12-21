// Kakao Postcode Service v2(우편번호 검색). 공식 안내의 통합 로딩 스크립트를 누른 순간 한 번만 싣고, 결과는 우편번호와 주소 칸에 채운다.
// 스크립트를 못 받으면 수동 입력을 그대로 쓸 수 있게 거절만 한다. 팝업은 팝업 키로 하나만 열어 둔다.
export const KAKAO_POSTCODE_SCRIPT_URL = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';

export interface KakaoPostcodeData {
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

export interface KakaoPostcodeGlobal {
  Postcode: new (options: { oncomplete: (data: KakaoPostcodeData) => void; onclose?: (state: 'FORCE_CLOSE' | 'COMPLETE_CLOSE') => void }) => {
    open: (options?: { popupKey?: string; popupTitle?: string }) => void;
  };
}

type PostcodeWindow = Window & { kakao?: Partial<KakaoPostcodeGlobal> };

export function postcodePartsOf(data: KakaoPostcodeData): PostcodeParts {
  const road = (data.roadAddress ?? '').trim();
  const jibun = (data.jibunAddress ?? '').trim();
  const base = (data.address ?? '').trim();
  const address = data.userSelectedType === 'J' ? jibun || base || road : road || base || jibun;
  return { postalCode: (data.zonecode ?? '').trim(), address };
}

export function createKakaoPostcodeLoader(doc: Document = document, win: PostcodeWindow = window as PostcodeWindow) {
  let loading: Promise<KakaoPostcodeGlobal['Postcode']> | null = null;

  function load(): Promise<KakaoPostcodeGlobal['Postcode']> {
    const ready = win.kakao?.Postcode;
    if (ready) return Promise.resolve(ready);
    if (loading) return loading;
    loading = new Promise<KakaoPostcodeGlobal['Postcode']>((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = KAKAO_POSTCODE_SCRIPT_URL;
      script.async = true;
      script.dataset.peaketPostcode = '';
      const finish = (ok: boolean) => {
        script.onload = null;
        script.onerror = null;
        const Postcode = win.kakao?.Postcode;
        if (ok && Postcode) resolve(Postcode);
        else {
          script.remove();
          loading = null;
          reject(new Error('kakao-postcode-unavailable'));
        }
      };
      script.onload = () => finish(true);
      script.onerror = () => finish(false);
      doc.head.appendChild(script);
    });
    return loading;
  }

  return {
    load,
    /**
     * 검색 창을 연다. 고르면 onComplete, 고른 뒤 창이 닫히면 onPicked를 부른다.
     * 팝업 창이 닫히기 전(oncomplete)에는 이 창이 초점을 받지 못해, 상세 주소로 초점 옮기기는 닫힌 뒤(onclose COMPLETE_CLOSE)에 한다
     */
    async open(onComplete: (parts: PostcodeParts) => void, onPicked?: () => void): Promise<void> {
      const Postcode = await load();
      const postcode = new Postcode({
        oncomplete: (data) => onComplete(postcodePartsOf(data)),
        onclose: (state) => {
          if (state === 'COMPLETE_CLOSE') onPicked?.();
        },
      });
      postcode.open({ popupKey: 'peaket-postcode', popupTitle: '우편번호 검색' });
    },
  };
}

let activeLoader: ReturnType<typeof createKakaoPostcodeLoader> | null = null;

export function kakaoPostcode(): ReturnType<typeof createKakaoPostcodeLoader> {
  if (!activeLoader) activeLoader = createKakaoPostcodeLoader();
  return activeLoader;
}
