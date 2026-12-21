// 공연 상세의 장소 섹션(d5 §5.2 ⑮, 소유자 결정 2026-12-14, ADR-0461): 공연장 사진 · 이름과 주소 · 지도 · 지도 앱으로 여는 링크 · 이 공연장의 다른 공연.
// 지도는 카카오 지도 JavaScript SDK가 그리고, SDK를 싣지 못하면 오픈스트리트맵 삽입 화면으로 위치를 유지한다(화면에 가까워졌을 때만 싣는다).
// 좌표가 없는 공연장은 지도를 빼고 주소로 찾는 링크만 둔다.
import { CopyTextButton } from '@/features/copy-share';
import { venueImageOf } from '@/shared/config/venues';
import { PicturePoster } from '@/shared/ui/PicturePoster';
import type { DetailPlace } from '../model/detail';
import { mapAppLinks, venueLocationOf } from '../model/venue-map';
import { VenueMap } from './VenueMap';
import { VenueOthers } from './VenueOthers';

export function VenueSection({ place, productionId, sectionClass }: { place: DetailPlace; productionId: string; sectionClass: string }) {
  const localVenueImage = venueImageOf(place.name);
  const location = venueLocationOf(place);
  return (
    <section className={sectionClass} id="sec-venue" aria-labelledby="h-venue">
      <h2 className="t-lg" id="h-venue">
        장소
      </h2>
      <div className="card overflow-hidden">
        {location ? <VenueMap name={place.name} location={location} /> : null}
        <div className="col gap-4 p-4 md:p-5">
          <div className="row gap-4">
            {place.imageUrl ? (
              <PicturePoster src={place.imageUrl} alt="" width={1200} height={800} sizes="120px" className="w-[96px] flex-none rounded-(--r-md) md:w-[120px]" />
            ) : localVenueImage ? (
              <img
                src={localVenueImage}
                alt=""
                width={1200}
                height={800}
                loading="lazy"
                decoding="async"
                className="aspect-[3/2] w-[96px] flex-none rounded-(--r-md) object-cover md:w-[120px]"
              />
            ) : null}
            <div className="col grow gap-1">
              <strong className="t-md fw-b">{place.name}</strong>
              {place.address ? (
                <span className="t-sm muted" id="venue-addr">
                  {place.address}
                </span>
              ) : null}
            </div>
          </div>
          {place.address ? (
            <div className="row wrap gap-2">
              {mapAppLinks(place.name, place.address).map((l) => (
                <a key={l.label} className="btn btn-outline btn-sm" href={l.href} target="_blank" rel="noopener noreferrer">
                  {l.label}
                  <span className="sr-only">에서 열기(새 창)</span>
                </a>
              ))}
              <CopyTextButton text={place.address} label="주소 복사" describedBy="venue-addr" done="주소를 복사했습니다" />
            </div>
          ) : null}
        </div>
      </div>
      {place.id ? <VenueOthers placeId={place.id} placeName={place.name} productionId={productionId} /> : null}
    </section>
  );
}
