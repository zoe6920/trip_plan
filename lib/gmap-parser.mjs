import {
  reverseGeocodeFree,
  searchFreePlaces,
} from './free-map-apis.mjs';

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

function toHalfWidth(str) {
  return String(str || '')
    .replace(/\u3000/g, ' ')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[−ー―]/g, '-');
}

function stripAddressNoise(part) {
  return String(part || '')
    .replace(/(?:〒\s*)?\d{3}-\d{4}/g, ' ')
    .replace(/\bJapan\b/gi, ' ')
    .replace(/日本/g, ' ')
    .replace(/\s+(?:City|Ward|Prefecture)\b/gi, '')
    .replace(
      /(?:^|\s)(?:地下\s*\d+\s*階|B?\d+\s*(?:階|F)(?:-?[A-Za-z0-9]{1,3})?|#\s*[A-Za-z0-9-]+|\d+\s*号室)(?=\s|$)/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAddressQuery(addr) {
  return toHalfWidth(addr)
    .replace(/(\d+)\s*Chome\s*-?\s*/gi, '$1-')
    .replace(/(\d+)\s*丁目\s*/g, '$1-')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAddressGeocodeCandidates(rawAddress, postalCode = '') {
  const norm = normalizeAddressQuery(rawAddress);
  if (!norm) return [];

  const effectivePostal =
    postalCode || norm.match(/(?:〒\s*)?(\d{3}-\d{4})/)?.[1] || '';

  const candidates = [];
  const cleanParts = norm
    .split(',')
    .map((p) => stripAddressNoise(p))
    .filter(Boolean);

  if (cleanParts.length >= 2) {
    const n = cleanParts.length;
    // Descending Japan format: ["Tokyo", "Taito", "Higashiueno", "4-20-5"]
    if (n >= 3 && /^\d+(?:-\d+)*$/.test(cleanParts[n - 1])) {
      candidates.push(
        [cleanParts[n - 2], cleanParts[n - 1], ...cleanParts.slice(0, n - 2).reverse()].join(' ')
      );
      candidates.push(
        [cleanParts[n - 2], ...cleanParts.slice(0, n - 2).reverse()].join(' ')
      );
    }

    // Ascending street-number-first format: ["6-12-15 Ginza", "Chuo", "Tokyo"]
    const ascMatch = cleanParts[0].match(/^(\d+(?:-\d+)*)\s+(.+)$/);
    if (ascMatch) {
      const [, block, area] = ascMatch;
      candidates.push([area, block, ...cleanParts.slice(1)].join(' '));
      candidates.push(cleanParts.join(' '));
      candidates.push([area, ...cleanParts.slice(1)].join(' '));
    }

    candidates.push([...cleanParts].reverse().join(' '));
    candidates.push(cleanParts.join(' '));
  } else {
    const single = stripAddressNoise(norm);
    if (single) {
      candidates.push(single);
      const chomeMatch = single.match(/^(.*?)(\d+)-\d+(?:-\d+)*$/);
      if (chomeMatch) {
        candidates.push(`${chomeMatch[1]}${chomeMatch[2]}丁目`);
      }
      const district = single.replace(/\d+(?:-\d+)*$/, '').trim();
      if (district && district !== single) {
        candidates.push(district);
      }
    }
  }

  if (effectivePostal) {
    candidates.push(`${effectivePostal} Japan`);
  }

  return [...new Set(candidates.filter(Boolean))];
}

function isJapanHintText(text) {
  return /(?:日本|〒\d{3}-\d{4}|Tokyo|Japan|東京|成田|Narita|横浜|橫濱|鎌倉|箱根|川越|河口湖)/i.test(
    String(text || '')
  );
}

function isInJapanBounds(lat, lng) {
  return lat >= 24 && lat <= 46 && lng >= 122 && lng <= 146;
}

/**
 * Split Google Maps place slugs that glue a full Japanese postal address before or after the place name.
 * Examples:
 * - "日本〒110-0015 Tokyo, Taito City, Higashiueno, 4 Chome−20−5 Terra Hotel Ueno - JR上野駅"
 *   -> { displayName: "Terra Hotel Ueno - JR上野駅", geocodeQuery: "Higashiueno 4-20-5 Taito Tokyo" }
 * - "淺草寺, 日本〒111-0032 東京都台東区浅草2丁目3−1"
 *   -> { displayName: "淺草寺", geocodeQuery: "東京都台東区浅草2-3-1" }
 */
export function splitGooglePlaceNameAndAddress(rawSlug) {
  const raw = cleanPlaceName(rawSlug);
  if (!raw) return { displayName: '', geocodeQuery: '', geocodeCandidates: [], isJapan: false };

  const normalized = toHalfWidth(raw);
  const isJapan = isJapanHintText(normalized);
  const postalCode = normalized.match(/(?:〒\s*)?(\d{3}-\d{4})/)?.[1] || '';

  const makeResult = (displayName, rawAddr, jpFlag = true) => {
    const geocodeCandidates = buildAddressGeocodeCandidates(rawAddr, postalCode);
    return {
      displayName: displayName.trim(),
      geocodeQuery: geocodeCandidates[0] || '',
      geocodeCandidates,
      isJapan: jpFlag,
    };
  };

  // Case 1: Name-first format with trailing Japanese postal/address ("淺草寺, 日本〒111-0032 東京都..." or "Senso-ji, 2 Chome-3-1 Asakusa, Taito City, Tokyo, Japan")
  const commaParts = normalized.split(',').map((s) => s.trim()).filter(Boolean);
  if (
    commaParts.length >= 2 &&
    !/^(?:日本|Japan|〒)/i.test(commaParts[0]) &&
    /(?:〒\d{3}-\d{4}|\b\d{3}-\d{4}\b|\d+\s*Chome|\d+丁目|東京都|Tokyo|City|Ward|Prefecture|Japan|日本)/i.test(
      commaParts.slice(1).join(', ')
    )
  ) {
    return makeResult(
      commaParts[0],
      commaParts.slice(1).join(', ').replace(/^(?:日本\s*)?〒\d{3}-\d{4}\s*/, '')
    );
  }

  // Case 2: Postal prefix + English-style Chome address + Place Name
  const engChomeMatch = normalized.match(
    /^(?:日本\s*)?〒\d{3}-\d{4}\s+(.+?,\s*\d+\s*Chome(?:-\d+)*)\s+(.+)$/i
  );
  if (engChomeMatch) {
    return makeResult(engChomeMatch[2], engChomeMatch[1]);
  }

  // Case 3: Postal prefix + English-style hyphenated block address + Place Name
  const engBlockMatch = normalized.match(
    /^(?:日本\s*)?〒\d{3}-\d{4}\s+(.+?,\s*\d+(?:-\d+)+)\s+(.+)$/i
  );
  if (engBlockMatch) {
    return makeResult(engBlockMatch[2], engBlockMatch[1]);
  }

  // Case 4: Postal prefix + Japanese Kanji 丁目/番地 address + Place Name
  const jpChomeMatch = normalized.match(
    /^(?:日本\s*)?〒\d{3}-\d{4}\s+(.+?\d+\s*丁目\s*\d+(?:-\d+)*(?:番\d+号?)?)\s+(.+)$/
  );
  if (jpChomeMatch) {
    return makeResult(jpChomeMatch[2], jpChomeMatch[1]);
  }

  // Case 5: Postal prefix + Prefecture/City + block number + Place Name
  const jpPrefMatch = normalized.match(
    /^(?:日本\s*)?〒\d{3}-\d{4}\s+([^\s]+?[都道府県].+?\d+(?:-\d+)+)\s+(.+)$/
  );
  if (jpPrefMatch) {
    return makeResult(jpPrefMatch[2], jpPrefMatch[1]);
  }

  return {
    displayName: raw,
    geocodeQuery: '',
    geocodeCandidates: [],
    isJapan,
  };
}

function parseCoordPair(str) {
  if (!str) return null;
  const trimmed = String(str).trim();
  const match = trimmed.match(
    /^(?:loc:)?(-?\d{1,3}(?:\.\d+)?)\s*[,，\s]\s*(-?\d{1,3}(?:\.\d+)?)(?:\s*\([^)]*\))?$/i
  );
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
    const itemName = html.match(/<meta[^>]+itemprop=["']name["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']name["']/i);
    if (itemName?.[1]) {
      name = cleanPlaceName(itemName[1]);
    }
  }
  if (!name) {
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch?.[1]) {
      name = cleanPlaceName(titleMatch[1]);
    }
  }

  let coords = null;
  const pinMatches = [...html.matchAll(/!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/g)];
  if (pinMatches.length > 0) {
    const last = pinMatches[pinMatches.length - 1];
    const lat = Number.parseFloat(last[1]);
    const lng = Number.parseFloat(last[2]);
    if (isValidLatLng(lat, lng)) coords = { lat, lng };
  }

  // Only trust og:image center or embedded viewport coords when Google rendered a real place page (non-empty place name)
  if (!coords && name) {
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
  }

  if (!coords && name) {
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
  let curr = urlStr;
  for (let i = 0; i < 3; i += 1) {
    try {
      const u = new URL(curr);
      const isConsentOrSorry =
        u.hostname.startsWith('consent.google.') ||
        (GOOGLE_MAPS_HOST_RE.test(u.hostname) && u.pathname.startsWith('/sorry'));
      const cont = u.searchParams.get('continue');
      if (isConsentOrSorry && cont) {
        curr = cont;
        continue;
      }
    } catch {
      // ignore
    }
    break;
  }
  return curr;
}

function isGoogleSorryUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.pathname.startsWith('/sorry') || u.hostname.startsWith('consent.google.');
  } catch {
    return false;
  }
}

async function resolveShortOrMapsUrl(startUrl, fetchImpl) {
  let currentUrl = unwrapConsentUrl(startUrl);
  let bestMapsUrl = extractCoordsFromUrl(currentUrl) || extractNameFromUrl(currentUrl) ? currentUrl : '';
  let html = '';

  const headers = {
    'User-Agent': DEFAULT_USER_AGENT,
    'Accept-Language': 'zh-TW,zh;q=0.9,en;q=0.8,ja;q=0.7',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  };

  for (let hop = 0; hop < 6; hop += 1) {
    if (isGoogleSorryUrl(currentUrl)) {
      return { resolvedUrl: bestMapsUrl || startUrl, html: '' };
    }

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
      const next = unwrapConsentUrl(response.url);
      if (!isGoogleSorryUrl(next)) {
        currentUrl = next;
        if (extractCoordsFromUrl(currentUrl) || extractNameFromUrl(currentUrl)) {
          bestMapsUrl = currentUrl;
        }
      } else {
        return { resolvedUrl: bestMapsUrl || startUrl, html: '' };
      }
    }

    const location = response?.headers?.get?.('location');
    if (location && response.status >= 300 && response.status < 400) {
      const next = unwrapConsentUrl(new URL(location, currentUrl).toString());
      if (isGoogleSorryUrl(next)) {
        return { resolvedUrl: bestMapsUrl || startUrl, html: '' };
      }
      currentUrl = next;
      if (extractCoordsFromUrl(currentUrl) || extractNameFromUrl(currentUrl)) {
        bestMapsUrl = currentUrl;
      }
      if (extractCoordsFromUrl(currentUrl)) {
        return { resolvedUrl: currentUrl, html: '' };
      }
      try {
        const u = new URL(currentUrl);
        if (GOOGLE_MAPS_HOST_RE.test(u.hostname) && extractNameFromUrl(currentUrl)) {
          return { resolvedUrl: currentUrl, html: '' };
        }
      } catch {
        // ignore
      }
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

  return { resolvedUrl: isGoogleSorryUrl(currentUrl) ? (bestMapsUrl || startUrl) : currentUrl, html };
}

function trimTrailingUrlPunctuation(raw) {
  let url = String(raw || '');
  while (url.length > 0) {
    const last = url[url.length - 1];
    if (',.;!?'.includes(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const opens = (url.match(/\(/g) || []).length;
      const closes = (url.match(/\)/g) || []).length;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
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
    const rawUrl = trimTrailingUrlPunctuation(urlMatch[0]);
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
      (GOOGLE_MAPS_HOST_RE.test(parsedUrlObj.hostname) &&
        !extractCoordsFromUrl(rawUrl) &&
        !extractNameFromUrl(rawUrl));

    if (needsFetch && typeof fetchImpl === 'function') {
      try {
        const fetched = await resolveShortOrMapsUrl(rawUrl, fetchImpl);
        if (fetched.resolvedUrl) resolvedUrl = fetched.resolvedUrl;
        if (fetched.html) html = fetched.html;
      } catch {
        // Keep whatever we can parse directly from URL/fallbackText
      }
    }

    let coords = extractCoordsFromUrl(resolvedUrl) || extractCoordsFromUrl(rawUrl);
    let rawName = extractNameFromUrl(resolvedUrl) || extractNameFromUrl(rawUrl);

    if ((!coords || !rawName) && html) {
      const fromHtml = extractFromHtml(html);
      if (!coords && fromHtml.coords) coords = fromHtml.coords;
      if (!rawName && fromHtml.name) rawName = fromHtml.name;
    }

    const split = splitGooglePlaceNameAndAddress(rawName);
    let name = split.displayName || fallbackText || '';
    if (fallbackText && /^〒?\d{3}-\d{4}/.test(name)) {
      name = fallbackText;
    }

    // If URL resolved to a place name/address without coordinates, geocode it while preserving the Google Maps name
    if (!coords && (name || split.geocodeQuery)) {
      const requireJapan = split.isJapan || isJapanHintText(fallbackText) || isJapanHintText(rawName);
      const queries = [
        ...new Set([...(split.geocodeCandidates || []), name, fallbackText].filter(Boolean)),
      ].slice(0, 5);
      for (const q of queries) {
        try {
          const hits = await searchFreePlaces(q, { fetchImpl });
          const filtered = requireJapan
            ? hits.filter((h) => isInJapanBounds(h.lat, h.lng))
            : hits;
          const pick = filtered[0] || (!requireJapan ? hits[0] : null);
          if (pick) {
            coords = { lat: pick.lat, lng: pick.lng };
            break;
          }
        } catch {
          // ignore network errors and try next query
        }
      }
    }

    if (!coords) {
      throw new Error('無法從此 Google Maps 連結取得經緯度座標，請嘗試改貼完整網址、直接搜尋地名或點選地圖加入');
    }

    // If coordinate-only Google Maps link had no place name, try reverse geocoding
    if (!name) {
      try {
        const rev = await reverseGeocodeFree(coords.lat, coords.lng, { fetchImpl });
        if (rev?.name && rev.source !== 'fallback') {
          name = rev.name;
        }
      } catch {
        // ignore reverse geocode failure
      }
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
