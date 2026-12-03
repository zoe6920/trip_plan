import { searchLocalPlaces } from './tokyo-places.mjs';
import { searchFreePlaces } from './free-map-apis.mjs';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const SHORT_HOST_RE = /^(?:maps\.app\.goo\.gl|goo\.gl|g\.co)$/i;
const GOOGLE_MAPS_HOST_RE = /(?:^|\.)google\.[a-z.]+$/i;

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6)
  );
}

function safeDecode(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function cleanPlaceName(raw) {
  if (!raw) return '';
  let name = decodeHtmlEntities(String(raw))
    .replace(/\+/g, ' ')
    .replace(/\s*[-–·|]\s*Google\s*(?:Maps|地圖|マップ).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^Google\s*(?:Maps|地圖|マップ)$/i.test(name)) {
    return '';
  }
  return name;
}

function parseCoordPair(str) {
  if (!str) return null;
  const match = String(str).match(/(-?\d{1,3}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)/);
  if (!match) return null;
  const lat = Number.parseFloat(match[1]);
  const lng = Number.parseFloat(match[2]);
  if (!isValidLatLng(lat, lng)) return null;
  return { lat, lng };
}

function extractCoordsFromUrl(urlStr) {
  if (!urlStr) return null;
  const decoded = safeDecode(urlStr);

  // 1. Exact pin coordinate (!3dLAT!4dLNG) — preferred over viewport @lat,lng
  const pinMatches = [...decoded.matchAll(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g)];
  if (pinMatches.length > 0) {
    const last = pinMatches[pinMatches.length - 1];
    const lat = Number.parseFloat(last[1]);
    const lng = Number.parseFloat(last[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 2. Viewport / center coordinate (@lat,lng)
  const atMatch = decoded.match(/@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
  if (atMatch) {
    const lat = Number.parseFloat(atMatch[1]);
    const lng = Number.parseFloat(atMatch[2]);
    if (isValidLatLng(lat, lng)) return { lat, lng };
  }

  // 3. Query params: q, query, ll, center, destination, daddr, sll
  try {
    const parsed = new URL(urlStr);
    for (const key of ['q', 'query', 'll', 'center', 'destination', 'daddr', 'sll']) {
      const val = parsed.searchParams.get(key);
      if (val) {
        const pair = parseCoordPair(val);
        if (pair) return pair;
      }
    }
  } catch {
    // ignore malformed URL
  }

  return null;
}

function extractNameFromUrl(urlStr) {
  if (!urlStr) return '';

  try {
    const parsed = new URL(urlStr);
    const pathname = safeDecode(parsed.pathname);

    // /maps/place/<Place+Name>/...
    const placeMatch = pathname.match(/\/maps\/place\/([^/]+)/);
    if (placeMatch && placeMatch[1]) {
      const candidate = cleanPlaceName(safeDecode(placeMatch[1]));
      if (candidate && !parseCoordPair(candidate)) {
        return candidate;
      }
    }

    // /maps/search/<Query>/...
    const searchMatch = pathname.match(/\/maps\/search\/([^/]+)/);
    if (searchMatch && searchMatch[1]) {
      const candidate = cleanPlaceName(safeDecode(searchMatch[1]));
      if (candidate && !parseCoordPair(candidate)) {
        return candidate;
      }
    }

    // Query params q / query / destination
    for (const key of ['q', 'query', 'destination']) {
      const val = parsed.searchParams.get(key);
      if (val) {
        const parenMatch = val.match(/^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*\(([^)]+)\)/);
        if (parenMatch) {
          const candidate = cleanPlaceName(parenMatch[1]);
          if (candidate) return candidate;
        }
        if (!parseCoordPair(val)) {
          const candidate = cleanPlaceName(val);
          if (candidate) return candidate;
        }
      }
    }
  } catch {
    // ignore malformed URL
  }

  return '';
}

function extractFromHtml(html) {
  if (!html) return { coords: null, name: '' };

  let name = '';
  const ogTitle = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
  if (ogTitle?.[1]) {
    name = cleanPlaceName(ogTitle[1]);
  }
  if (!name) {
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch?.[1]) {
      name = cleanPlaceName(titleMatch[1]);
    }
  }

  let coords = null;
  const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
    || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
  if (ogImage?.[1]) {
    const decodedImg = decodeHtmlEntities(safeDecode(ogImage[1]));
    const centerMatch = decodedImg.match(/[?&](?:center|markers|ll)=(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/);
    if (centerMatch) {
      const lat = Number.parseFloat(centerMatch[1]);
      const lng = Number.parseFloat(centerMatch[2]);
      if (isValidLatLng(lat, lng)) coords = { lat, lng };
    }
  }

  if (!coords) {
    const pinMatches = [...html.matchAll(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g)];
    if (pinMatches.length > 0) {
      const last = pinMatches[pinMatches.length - 1];
      const lat = Number.parseFloat(last[1]);
      const lng = Number.parseFloat(last[2]);
      if (isValidLatLng(lat, lng)) coords = { lat, lng };
    }
  }

  if (!coords) {
    const llMatch = html.match(/\[null,null,(-?\d{1,3}\.\d{3,}),(-?\d{1,3}\.\d{3,})\]/);
    if (llMatch) {
      const lat = Number.parseFloat(llMatch[1]);
      const lng = Number.parseFloat(llMatch[2]);
      if (isValidLatLng(lat, lng)) coords = { lat, lng };
    }
  }

  return { coords, name };
}

function unwrapConsentUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.hostname.startsWith('consent.google.') && u.searchParams.get('continue')) {
      return u.searchParams.get('continue');
    }
  } catch {
    // ignore
  }
  return urlStr;
}

async function resolveShortOrMapsUrl(startUrl, fetchImpl) {
  let currentUrl = unwrapConsentUrl(startUrl);
  let html = '';

  const headers = {
    'User-Agent': DEFAULT_USER_AGENT,
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8,ja;q=0.7',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };

  for (let hop = 0; hop < 6; hop += 1) {
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(8000),
      });
    } catch (err) {
      if (hop === 0) {
        // Fallback to default redirect mode if manual fails in custom fetch implementations
        response = await fetchImpl(currentUrl, {
          method: 'GET',
          redirect: 'follow',
          headers,
          signal: AbortSignal.timeout(8000),
        });
      } else {
        break;
      }
    }

    if (response?.url && response.url !== currentUrl) {
      currentUrl = unwrapConsentUrl(response.url);
    }

    const location = response?.headers?.get?.('location');
    if (location && response.status >= 300 && response.status < 400) {
      currentUrl = unwrapConsentUrl(new URL(location, currentUrl).toString());
      continue;
    }

    if (typeof response?.text === 'function') {
      try {
        html = await response.text();
      } catch {
        html = '';
      }
    }
    break;
  }

  return { resolvedUrl: currentUrl, html };
}

async function geocodeWithNominatim(query, fetchImpl) {
  const endpoint = new URL('https://nominatim.openstreetmap.org/search');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('limit', '1');
  endpoint.searchParams.set('accept-language', 'zh-TW,ja,en');
  endpoint.searchParams.set('viewbox', '138.5,36.2,140.9,35.0');
  endpoint.searchParams.set('q', query);

  const response = await fetchImpl(endpoint.toString(), {
    headers: {
      'User-Agent': 'TokyoTripPlanner/1.0 (local collaborative app)',
      'Accept-Language': 'zh-TW,ja,en',
    },
    signal: AbortSignal.timeout(4000),
  });

  if (!response?.ok) return null;
  const results = await response.json();
  if (!Array.isArray(results) || results.length === 0) return null;

  const first = results[0];
  const lat = Number.parseFloat(first.lat);
  const lng = Number.parseFloat(first.lon);
  if (!isValidLatLng(lat, lng)) return null;

  const shortName = String(first.display_name || query).split(',')[0].trim();
  return { name: shortName || query, lat, lng };
}

/**
 * Parse a Google Maps URL, mobile share text, raw coordinates, or place name
 * into { name, lat, lng, googleMapsUrl, source }.
 */
export async function parseGoogleMapsInput(rawText, { fetchImpl = globalThis.fetch } = {}) {
  const input = String(rawText || '').trim();
  if (!input) {
    throw new Error('請貼上 Google Maps 連結、地點名稱或經緯度座標');
  }

  // 1. Extract first URL if present (handles mobile share text like "淺草寺\nhttps://maps.app.goo.gl/...")
  const urlMatch = input.match(/https?:\/\/[^\s<>"']+/i);
  if (urlMatch) {
    const rawUrl = urlMatch[0].replace(/[),.;!?]+$/, '');
    const fallbackText = cleanPlaceName(
      input
        .replace(urlMatch[0], ' ')
        .replace(/(?:分享地點|查看|在\s*Google\s*地圖上查看)[:：]?/gi, ' ')
    );

    let parsedUrlObj;
    try {
      parsedUrlObj = new URL(rawUrl);
    } catch {
      throw new Error('Google Maps 連結格式不正確，請確認貼上的網址是否完整');
    }

    let resolvedUrl = rawUrl;
    let html = '';

    const needsFetch =
      SHORT_HOST_RE.test(parsedUrlObj.hostname) ||
      (!extractCoordsFromUrl(rawUrl) && GOOGLE_MAPS_HOST_RE.test(parsedUrlObj.hostname));

    if (needsFetch && typeof fetchImpl === 'function') {
      try {
        const fetched = await resolveShortOrMapsUrl(rawUrl, fetchImpl);
        if (fetched.resolvedUrl) resolvedUrl = fetched.resolvedUrl;
        if (fetched.html) html = fetched.html;
      } catch {
        // Keep whatever we can parse directly from URL/fallbackText
      }
    }

    let coords = extractCoordsFromUrl(resolvedUrl);
    let name = extractNameFromUrl(resolvedUrl);

    if ((!coords || !name) && html) {
      const fromHtml = extractFromHtml(html);
      if (!coords && fromHtml.coords) coords = fromHtml.coords;
      if (!name && fromHtml.name) name = fromHtml.name;
    }

    if (!name && fallbackText) {
      name = fallbackText;
    }

    // If URL resolved to a place name without coordinates, try local Tokyo DB then Photon/Nominatim
    if (!coords && name) {
      try {
        const hits = await searchFreePlaces(name, { fetchImpl });
        if (hits.length > 0) {
          coords = { lat: hits[0].lat, lng: hits[0].lng };
        }
      } catch {
        // ignore network errors
      }
    }

    if (!coords) {
      throw new Error('無法從此 Google Maps 連結取得經緯度座標，請嘗試改貼完整網址、直接搜尋地名或點選地圖加入');
    }

    const finalName =
      name ||
      fallbackText ||
      `Google Maps 地點 (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`;

    return {
      name: finalName,
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
      googleMapsUrl: resolvedUrl.startsWith('http')
        ? resolvedUrl
        : `https://www.google.com/maps/search/?api=1&query=${coords.lat},${coords.lng}`,
      source: SHORT_HOST_RE.test(parsedUrlObj.hostname) ? 'google-maps-shortlink' : 'google-maps-url',
    };
  }

  // 2. Direct coordinate pair (e.g. "35.7148, 139.7967")
  const fullCoordMatch = input.match(/^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (fullCoordMatch) {
    const lat = Number.parseFloat(fullCoordMatch[1]);
    const lng = Number.parseFloat(fullCoordMatch[2]);
    if (!isValidLatLng(lat, lng)) {
      throw new Error('經緯度數值超出合理範圍（緯度 -90~90、經度 -180~180）');
    }
    return {
      name: `自訂座標 (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
      source: 'coordinates',
    };
  }

  // 3. Place name text -> local curated DB first, then free Photon / Nominatim
  const hits = await searchFreePlaces(input, { fetchImpl });
  if (hits.length > 0) {
    const hit = hits[0];
    return {
      name: hit.name,
      lat: hit.lat,
      lng: hit.lng,
      category: hit.category,
      durationMin: hit.defaultDurationMin || 90,
      googleMapsUrl: hit.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${hit.lat},${hit.lng}`,
      source: hit.source || 'free-map-api',
    };
  }

  throw new Error(`找不到「${input}」的座標位置，建議改貼 Google Maps 分享連結或直接在地圖上點選`);
}
