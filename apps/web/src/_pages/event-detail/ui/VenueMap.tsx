'use client';
// 공연 상세 장소 지도(ADR-0461). 카카오 지도 JavaScript SDK로 지도와 표식을 그리고,
// 키가 없거나 SDK를 싣지 못하면(카카오 콘솔에서 지도 서비스가 꺼진 경우 포함) 기존 지도 삽입으로 위치를 유지한다.
import { useEffect, useRef, useState } from 'react';
import { kakaoMapScriptUrl, mapEmbedUrl, type VenueLocation } from '../model/venue-map';

interface KakaoLatLng {
  readonly latitude: number;
  readonly longitude: number;
}
interface KakaoMaps {
  LatLng: new (latitude: number, longitude: number) => KakaoLatLng;
  Map: new (container: HTMLElement, options: { center: KakaoLatLng; level: number }) => unknown;
  Marker: new (options: { position: KakaoLatLng; map: unknown }) => unknown;
  load(callback: () => void): void;
}

type KakaoWindow = Window & { kakao?: { maps?: KakaoMaps } };

let sdkPromise: Promise<KakaoMaps> | null = null;

function loadKakaoMaps(key: string): Promise<KakaoMaps> {
  const w = window as KakaoWindow;
  const loaded = w.kakao?.maps;
  if (loaded) return Promise.resolve(loaded);
  sdkPromise ??= new Promise<KakaoMaps>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = kakaoMapScriptUrl(key);
    script.async = true;
    script.onload = () => {
      const maps = w.kakao?.maps;
      if (!maps) {
        reject(new Error('카카오 지도 SDK의 maps 객체가 없다'));
        return;
      }
      maps.load(() => resolve(maps));
    };
    script.onerror = () => reject(new Error('카카오 지도 SDK를 받지 못했다'));
    document.head.appendChild(script);
  }).catch((e) => {
    sdkPromise = null;
    throw e;
  });
  return sdkPromise;
}

export function VenueMap({ name, location }: { name: string; location?: VenueLocation }) {
  const key = process.env.NEXT_PUBLIC_KAKAO_JS_KEY?.trim() ?? '';
  const latitude = location?.latitude;
  const longitude = location?.longitude;
  const hasLocation = latitude !== undefined && longitude !== undefined;
  const [mode, setMode] = useState<'loading' | 'ready' | 'fallback'>(() => (key && hasLocation ? 'loading' : 'fallback'));
  const containerRef = useRef<HTMLDivElement>(null);
  const mapsRef = useRef<KakaoMaps | null>(null);

  useEffect(() => {
    if (latitude === undefined || longitude === undefined || !key) {
      setMode('fallback');
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fallback = () => {
      if (stopped) return;
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      setMode('fallback');
    };
    setMode('loading');
    timer = setTimeout(fallback, 8000);
    loadKakaoMaps(key).then(
      (maps) => {
        if (stopped) return;
        stopped = true;
        if (timer !== undefined) clearTimeout(timer);
        mapsRef.current = maps;
        setMode('ready');
      },
      () => fallback(),
    );
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [key, latitude, longitude]);

  useEffect(() => {
    const maps = mapsRef.current;
    const container = containerRef.current;
    if (mode !== 'ready' || !maps || !container || latitude === undefined || longitude === undefined) return;
    const center = new maps.LatLng(latitude, longitude);
    const map = new maps.Map(container, { center, level: 4 });
    new maps.Marker({ position: center, map });
    return () => {
      container.replaceChildren();
    };
  }, [mode, latitude, longitude]);

  if (latitude === undefined || longitude === undefined) return null;
  return (
    <div className="relative h-[220px] w-full overflow-hidden md:h-[320px]" style={{ background: 'var(--surface-muted)' }} role="region" aria-label={`${name} 위치 지도`}>
      {mode === 'fallback' ? (
        <iframe
          className="block h-full w-full border-0"
          src={mapEmbedUrl({ latitude, longitude })}
          title={`${name} 지도`}
          loading="lazy"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-popups"
        />
      ) : (
        <div ref={containerRef} className="h-full w-full" aria-hidden="true" />
      )}
    </div>
  );
}
