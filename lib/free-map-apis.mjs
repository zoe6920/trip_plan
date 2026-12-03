import { searchLocalPlaces } from './tokyo-places.mjs';

const DEFAULT_USER_AGENT = 'TokyoTripPlanner/1.0 (collaborative travel map; zero-key OSM/Photon/OSRM)';

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function mapOsmValueToCategory(osmValue) {
  const v = String(osmValue || '').toLowerCase();
  if (['hotel', 'hostel', 'guest_house', 'motel'].includes(v)) return '飯店住宿';
  if (['restaurant', 'cafe', 'fast_food', 'ramen', 'izakaya', 'bakery', 'bar'].includes(v)) return '美食';
  if (['mall', 'department_store', 'shop', 'supermarket', 'marketplace'].includes(v)) return '購物';
  if (['park', 'garden', 'nature_reserve', 'peak', 'lake'].includes(v)) return '自然風景';
  if (['temple', 'shrine', 'museum', 'place_of_worship', 'castle'].includes(v)) return '文化體驗';
  if (['theme_park', 'amusement_arcade', 'zoo', 'aquarium'].includes(v)) return '主題樂園';
  return '景點';
}

function buildGoogleMapsSearchUrl(lat, lng) {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

function isNearDuplicate(a, b) {
  return Math.abs(a.lat - b.lat) < 0.0008 && Math.abs(a.lng - b.lng) < 0.0008;
}

/**
 * Search Tokyo/Japan places using curated local DB + free Photon (Komoot) + Nominatim APIs.
 */
export async function searchFreePlaces(query = '', { category = '', fetchImpl = globalThis.fetch } = {}) {
  const q = String(query || '').trim();
  const cat = String(category || '').trim();

  const localResults = searchLocalPlaces(q, { category: cat, limit: 10 }).map((p) => ({
    name: p.name,
    lat: p.lat,
    lng: p.lng,
    category: p.category,
    defaultDurationMin: p.defaultDurationMin,
    area: p.area,
    source: p.source,
    googleMapsUrl: buildGoogleMapsSearchUrl(p.lat, p.lng),
  }));

  if (q.length < 2 || cat || typeof fetchImpl !== 'function') {
    return localResults.slice(0, 12);
  }

  const photonResults = [];
  try {
    const photonUrl = new URL('https://photon.komoot.io/api/');
    photonUrl.searchParams.set('q', q);
    photonUrl.searchParams.set('lat', '35.6895');
    photonUrl.searchParams.set('lon', '139.6917');
    photonUrl.searchParams.set('limit', '8');

    const res = await fetchImpl(photonUrl.toString(), {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(3500),
    });

    if (res?.ok) {
      const geo = await res.json();
      for (const feat of geo?.features || []) {
        const coords = feat?.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const lng = Number.parseFloat(coords[0]);
        const lat = Number.parseFloat(coords[1]);
        if (!isValidLatLng(lat, lng)) continue;

        const props = feat.properties || {};
        const name =
          props.name ||
          [props.street, props.housenumber].filter(Boolean).join(' ') ||
          q;
        const area =
          [props.district || props.suburb, props.city || props.county, props.state]
            .filter(Boolean)
            .slice(0, 2)
            .join(' · ') || '日本地圖搜尋';

        photonResults.push({
          name,
          area,
          lat: Number(lat.toFixed(6)),
          lng: Number(lng.toFixed(6)),
          category: mapOsmValueToCategory(props.osm_value),
          defaultDurationMin: 90,
          source: 'photon',
          googleMapsUrl: buildGoogleMapsSearchUrl(Number(lat.toFixed(6)), Number(lng.toFixed(6))),
        });
      }
    }
  } catch {
    // Gracefully continue to Nominatim / local results
  }

  const nominatimResults = [];
  if (photonResults.length < 4) {
    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/search');
      nomUrl.searchParams.set('format', 'json');
      nomUrl.searchParams.set('limit', '5');
      nomUrl.searchParams.set('accept-language', 'zh-TW,ja,en');
      nomUrl.searchParams.set('viewbox', '138.4,36.4,140.9,34.9');
      nomUrl.searchParams.set('q', q);

      const nomRes = await fetchImpl(nomUrl.toString(), {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          'Accept-Language': 'zh-TW,ja,en',
        },
        signal: AbortSignal.timeout(3500),
      });

      if (nomRes?.ok) {
        const items = await nomRes.json();
        if (Array.isArray(items)) {
          for (const item of items) {
            const lat = Number.parseFloat(item.lat);
            const lng = Number.parseFloat(item.lon);
            if (!isValidLatLng(lat, lng)) continue;
            const parts = String(item.display_name || '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);
            const latFixed = Number(lat.toFixed(6));
            const lngFixed = Number(lng.toFixed(6));
            nominatimResults.push({
              name: parts[0] || q,
              area: parts.slice(1, 3).join(' · ') || '日本搜尋結果',
              lat: latFixed,
              lng: lngFixed,
              category: '景點',
              defaultDurationMin: 90,
              source: 'nominatim',
              googleMapsUrl: buildGoogleMapsSearchUrl(latFixed, lngFixed),
            });
          }
        }
      }
    } catch {
      // Ignore Nominatim timeout/errors
    }
  }

  const combined = [...localResults];
  for (const candidate of [...photonResults, ...nominatimResults]) {
    if (!combined.some((existing) => isNearDuplicate(existing, candidate))) {
      combined.push(candidate);
    }
  }

  return combined.slice(0, 12);
}

/**
 * Reverse geocode coordinates using free Photon Reverse + Nominatim Reverse APIs.
 */
export async function reverseGeocodeFree(latInput, lngInput, { fetchImpl = globalThis.fetch } = {}) {
  const lat = Number(latInput);
  const lng = Number(lngInput);
  if (!isValidLatLng(lat, lng)) {
    throw new Error('無效的經緯度座標');
  }

  const latFixed = Number(lat.toFixed(6));
  const lngFixed = Number(lng.toFixed(6));

  if (typeof fetchImpl === 'function') {
    // 1. Try Photon Reverse
    try {
      const photonUrl = new URL('https://photon.komoot.io/reverse');
      photonUrl.searchParams.set('lat', String(latFixed));
      photonUrl.searchParams.set('lon', String(lngFixed));

      const res = await fetchImpl(photonUrl.toString(), {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3500),
      });

      if (res?.ok) {
        const geo = await res.json();
        const props = geo?.features?.[0]?.properties;
        if (props) {
          const name =
            props.name ||
            [props.street, props.housenumber].filter(Boolean).join(' ') ||
            props.district ||
            props.city;
          if (name) {
            const area = [props.district || props.suburb, props.city || props.county]
              .filter(Boolean)
              .join(' · ');
            return {
              name: String(name).trim(),
              area,
              lat: latFixed,
              lng: lngFixed,
              source: 'photon',
            };
          }
        }
      }
    } catch {
      // Fall back to Nominatim
    }

    // 2. Fallback to Nominatim Reverse
    try {
      const nomUrl = new URL('https://nominatim.openstreetmap.org/reverse');
      nomUrl.searchParams.set('format', 'json');
      nomUrl.searchParams.set('lat', String(latFixed));
      nomUrl.searchParams.set('lon', String(lngFixed));
      nomUrl.searchParams.set('accept-language', 'zh-TW,ja,en');

      const res = await fetchImpl(nomUrl.toString(), {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          'Accept-Language': 'zh-TW,ja,en',
        },
        signal: AbortSignal.timeout(3500),
      });

      if (res?.ok) {
        const data = await res.json();
        const parts = String(data?.display_name || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const name = data?.name || parts[0];
        if (name) {
          return {
            name: String(name).trim(),
            area: parts.slice(1, 3).join(' · '),
            lat: latFixed,
            lng: lngFixed,
            source: 'nominatim',
          };
        }
      }
    } catch {
      // Fall back to coordinate label
    }
  }

  return {
    name: `地圖自選地點 (${latFixed.toFixed(4)}, ${lngFixed.toFixed(4)})`,
    area: '',
    lat: latFixed,
    lng: lngFixed,
    source: 'fallback',
  };
}

/**
 * Fetch street-level route geometry from free OSRM public API.
 * Accepts [{ lat, lng }, ...] (2..15 waypoints) and returns Leaflet-ordered [[lat, lng], ...].
 */
export async function fetchOsrmRoute(coordPairs = [], { fetchImpl = globalThis.fetch } = {}) {
  const valid = (Array.isArray(coordPairs) ? coordPairs : [])
    .map((p) => ({ lat: Number(p?.lat), lng: Number(p?.lng) }))
    .filter((p) => isValidLatLng(p.lat, p.lng))
    .slice(0, 15);

  if (valid.length < 2 || typeof fetchImpl !== 'function') {
    return { coordinates: null, fallback: true };
  }

  const coordStr = valid.map((p) => `${p.lng},${p.lat}`).join(';');
  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=simplified&geometries=geojson&steps=false`;

  try {
    const res = await fetchImpl(osrmUrl, {
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(4000),
    });

    if (!res?.ok) {
      return { coordinates: null, fallback: true };
    }

    const data = await res.json();
    const route = data?.code === 'Ok' ? data.routes?.[0] : null;
    const rawCoords = route?.geometry?.coordinates;
    if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
      return { coordinates: null, fallback: true };
    }

    // GeoJSON coordinates are [lng, lat]; Leaflet expects [lat, lng]
    const coordinates = rawCoords
      .filter((pair) => Array.isArray(pair) && pair.length >= 2)
      .map(([lng, lat]) => [Number(Number(lat).toFixed(6)), Number(Number(lng).toFixed(6))]);

    return {
      coordinates,
      distanceKm: Number(((route.distance || 0) / 1000).toFixed(1)),
      durationMin: Math.max(1, Math.round((route.duration || 0) / 60)),
      source: 'osrm',
      fallback: false,
    };
  } catch {
    return { coordinates: null, fallback: true };
  }
}
