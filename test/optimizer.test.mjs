import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import {
  DEFAULT_HOTEL,
  NARITA_AIRPORT,
  estimateTravel,
  optimizeDayOrder,
  optimizeItinerary,
} from '../public/optimizer.js';
import {
  parseGoogleMapsInput,
  splitGooglePlaceNameAndAddress,
} from '../lib/gmap-parser.mjs';
import {
  fetchOsrmRoute,
  reverseGeocodeFree,
  searchFreePlaces,
} from '../lib/free-map-apis.mjs';
import {
  DEFAULT_GEMINI_MODEL,
  applyAiScheduleToRoom,
  buildCompactAiPayload,
  runAiOptimize,
} from '../lib/ai-optimizer.mjs';
import { createServer } from '../server.mjs';

/**
 * Dispatch an HTTP request directly through Node's http.Server instance so tests
 * verify real HTTP routing, body parsing, headers, and persistence without needing
 * outbound loopback sockets inside restricted sandboxes.
 */
async function invokeServer(server, method, urlPath, bodyObj = null) {
  const socket = new PassThrough();
  const req = new http.IncomingMessage(socket);
  req.method = method;
  req.url = urlPath;
  req.headers = {};

  let rawBody = '';
  if (bodyObj !== null) {
    rawBody = JSON.stringify(bodyObj);
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(Buffer.byteLength(rawBody));
  }

  const res = new http.ServerResponse(req);
  const chunks = [];
  res.assignSocket(socket);
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = (chunk, encoding, cb) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    return origWrite(chunk, encoding, cb);
  };

  const resultPromise = new Promise((resolve) => {
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const fullText = Buffer.concat(chunks).toString('utf8');
      // Strip HTTP status/headers prefix written by ServerResponse when socket is assigned
      const headerSepIdx = fullText.indexOf('\r\n\r\n');
      const bodyText = headerSepIdx >= 0 ? fullText.slice(headerSepIdx + 4) : fullText;
      origEnd(chunk, encoding, cb);
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        text: bodyText,
        json() {
          return JSON.parse(bodyText);
        },
      });
    };
  });

  server.emit('request', req, res);
  if (rawBody) {
    req.push(rawBody);
  }
  req.push(null);

  return resultPromise;
}

describe('Multi-day Tokyo Route Optimizer', () => {
  it('enforces Day 1 arrival at Narita 16:20 and hotel check-in before any sightseeing stop', () => {
    const itinerary = optimizeItinerary({
      hotel: { ...DEFAULT_HOTEL, isPlaceholder: false },
      places: [
        {
          id: 'p-asakusa',
          name: '淺草寺',
          lat: 35.714765,
          lng: 139.796655,
          durationMin: 90,
          pinnedDay: 1,
        },
        {
          id: 'p-skytree',
          name: '東京晴空塔',
          lat: 35.710063,
          lng: 139.8107,
          durationMin: 90,
        },
      ],
    });

    const day1 = itinerary.days[0];
    assert.equal(day1.day, 1);

    const fixedArrive = day1.timeline.find((x) => x.id === 'day1-arrive-nrt');
    const fixedCheckin = day1.timeline.find((x) => x.id === 'day1-hotel-checkin');
    assert.ok(fixedArrive);
    assert.ok(fixedCheckin);
    assert.equal(fixedArrive.startMin, 16 * 60 + 20);
    assert.ok(fixedCheckin.startMin > fixedArrive.endMin);

    const checkInIdx = day1.timeline.findIndex((x) => x.id === 'day1-hotel-checkin');
    const firstPlaceIdx = day1.timeline.findIndex((x) => x.type === 'place');
    assert.ok(firstPlaceIdx > checkInIdx, 'Sightseeing place must appear after hotel check-in');
    assert.ok(
      day1.timeline[firstPlaceIdx].startMin > fixedCheckin.endMin,
      'Sightseeing start time must be after check-in completes'
    );
  });

  it('enforces Day 5 checkout and arrival at Narita at or before 09:40 for 12:10 flight', () => {
    const itinerary = optimizeItinerary({
      hotel: {
        name: '新宿飯店',
        lat: 35.689607,
        lng: 139.700571,
        isPlaceholder: false,
      },
      places: [
        { id: 'p1', name: '淺草寺', lat: 35.714765, lng: 139.796655, durationMin: 120 },
        { id: 'p2', name: '明治神宮', lat: 35.676398, lng: 139.699326, durationMin: 90 },
      ],
    });

    const day5 = itinerary.days[4];
    assert.equal(day5.day, 5);
    assert.equal(day5.stops.length, 0, 'Central Tokyo hotel leaves no auto-scheduled sightseeing on Day 5');

    const departNode = day5.timeline.find((x) => x.id === 'day5-depart-nrt');
    assert.ok(departNode);
    assert.ok(departNode.startMin <= 9 * 60 + 40, `Expected <= 09:40, got ${departNode.startMin}`);
  });

  it('clusters East and West Tokyo spots together and beats unoptimized zig-zag travel time', () => {
    const hotel = { name: '東京車站飯店', lat: 35.681236, lng: 139.767125, isPlaceholder: false };
    const zigZagPlaces = [
      { id: 'w1', name: '明治神宮', lat: 35.676398, lng: 139.699326, durationMin: 90 },
      { id: 'e1', name: '淺草寺', lat: 35.714765, lng: 139.796655, durationMin: 90 },
      { id: 'w2', name: 'SHIBUYA SKY', lat: 35.658483, lng: 139.702218, durationMin: 90 },
      { id: 'e2', name: '東京晴空塔', lat: 35.710063, lng: 139.8107, durationMin: 90 },
      { id: 'w3', name: '原宿竹下通', lat: 35.671645, lng: 139.703121, durationMin: 90 },
      { id: 'e3', name: '上野恩賜公園', lat: 35.714045, lng: 139.774099, durationMin: 90 },
    ];

    // Calculate unoptimized single-day zig-zag travel time for comparison
    let naiveTravel = 0;
    let prev = hotel;
    for (const p of zigZagPlaces) {
      naiveTravel += estimateTravel(prev, p).minutes;
      prev = p;
    }
    naiveTravel += estimateTravel(prev, hotel).minutes;

    const singleDayOptimal = optimizeDayOrder(zigZagPlaces, hotel, hotel, 540);
    assert.ok(
      singleDayOptimal.totalTravelMin < naiveTravel,
      `Optimal single-day travel (${singleDayOptimal.totalTravelMin}m) should beat naive zig-zag (${naiveTravel}m)`
    );

    const multiDay = optimizeItinerary({ hotel, places: zigZagPlaces });
    assert.equal(multiDay.summary.scheduledCount, 6);

    // Check that East stops and West stops stay geographically grouped on the same days
    const dayOf = {};
    for (const d of multiDay.days) {
      for (const s of d.stops) dayOf[s.id] = d.day;
    }
    assert.equal(dayOf.e1, dayOf.e2, '淺草寺 and 晴空塔 should be grouped on the same day');
    assert.equal(dayOf.w1, dayOf.w2, '明治神宮 and SHIBUYA SKY should be grouped on the same day');
  });

  it('recalculates when new places are added and places overflow into unscheduled when full', () => {
    const hotel = { name: '新宿飯店', lat: 35.689607, lng: 139.700571, isPlaceholder: false };
    const places = [
      { id: 'd1', name: '迪士尼樂園', lat: 35.632896, lng: 139.880394, durationMin: 480 },
      { id: 'd2', name: '迪士尼海洋', lat: 35.626711, lng: 139.885078, durationMin: 480 },
      { id: 'd3', name: '哈利波特影城', lat: 35.744374, lng: 139.646118, durationMin: 480 },
    ];

    const first = optimizeItinerary({ hotel, places });
    assert.equal(first.summary.scheduledCount, 3);
    assert.equal(first.summary.unscheduledCount, 0);

    // Add a 4th 360-min day trip — Days 2..4 already each hold a 480-min spot, and Day 1 evening can't fit 360 min
    const second = optimizeItinerary({
      hotel,
      places: [
        ...places,
        { id: 'd4', name: '富士河口湖', lat: 35.504251, lng: 138.771272, durationMin: 360 },
      ],
    });
    assert.equal(second.summary.scheduledCount, 3);
    assert.equal(second.summary.unscheduledCount, 1);
    assert.equal(second.unscheduled[0].id, 'd4');
  });

  it('respects manual intra-day dayOrders, preserves relative order on additions, and restores optimal on reset', () => {
    const hotel = { name: '上野飯店', lat: 35.7125, lng: 139.7768, isPlaceholder: false };
    const places = [
      { id: 'ueno', name: '上野恩賜公園', lat: 35.714045, lng: 139.774099, durationMin: 60, pinnedDay: 2 },
      { id: 'shibuya', name: 'SHIBUYA SKY', lat: 35.658483, lng: 139.702218, durationMin: 120, pinnedDay: 2 },
      { id: 'odaiba', name: '台場海濱公園', lat: 35.6298, lng: 139.775, durationMin: 90, pinnedDay: 2 },
    ];

    const auto = optimizeItinerary({ hotel, places });
    const autoDay2 = auto.days.find((d) => d.day === 2);
    assert.equal(autoDay2.isManualOrder, false);
    assert.equal(autoDay2.stops[0].id, 'ueno', 'Auto order should visit nearest stop (ueno) either first or last');

    // Force a deliberately zig-zag order: shibuya -> ueno -> odaiba (returns through hotel mid-day)
    const manualSeq = ['shibuya', 'ueno', 'odaiba'];
    const manual = optimizeItinerary({
      hotel,
      places,
      dayOrders: { 2: manualSeq },
    });
    const manualDay2 = manual.days.find((d) => d.day === 2);
    assert.equal(manualDay2.isManualOrder, true);
    assert.deepEqual(manualDay2.stops.map((s) => s.id), manualSeq);
    assert.ok(
      manualDay2.totalTravelMin >= autoDay2.totalTravelMin,
      `Manual zig-zag (${manualDay2.totalTravelMin}m) should be respected even when >= optimal (${autoDay2.totalTravelMin}m)`
    );

    // Arrival/departure times strictly increase in manual order, and Google Maps waypoints match manualSeq
    assert.ok(manualDay2.stops[0].endMin < manualDay2.stops[1].startMin);
    assert.ok(manualDay2.stops[1].endMin < manualDay2.stops[2].startMin);
    const routeUrl = new URL(manualDay2.googleMapsRouteUrl);
    assert.equal(
      routeUrl.searchParams.get('waypoints'),
      `${places[1].lat},${places[1].lng}|${places[0].lat},${places[0].lng}|${places[2].lat},${places[2].lng}`
    );

    // Adding an extra stop to the same day preserves relative order of manually locked stops
    const withExtra = optimizeItinerary({
      hotel,
      places: [
        ...places,
        { id: 'asakusa', name: '淺草寺', lat: 35.714765, lng: 139.796655, durationMin: 90, pinnedDay: 2 },
      ],
      dayOrders: { 2: manualSeq },
    });
    const extraDay2Ids = withExtra.days.find((d) => d.day === 2).stops.map((s) => s.id);
    assert.equal(extraDay2Ids.length, 4);
    assert.ok(extraDay2Ids.indexOf('shibuya') < extraDay2Ids.indexOf('ueno'));
    assert.ok(extraDay2Ids.indexOf('ueno') < extraDay2Ids.indexOf('odaiba'));

    // Removing dayOrders[2] restores automatic optimal order
    const reset = optimizeItinerary({ hotel, places, dayOrders: {} });
    const resetDay2 = reset.days.find((d) => d.day === 2);
    assert.equal(resetDay2.isManualOrder, false);
    assert.deepEqual(resetDay2.stops.map((s) => s.id), autoDay2.stops.map((s) => s.id));
  });
});

describe('Google Maps URL & Input Parser', () => {
  it('prefers exact !3d...!4d... pin coordinates over @ viewport coordinates', async () => {
    const url =
      'https://www.google.com/maps/place/%E6%B7%BA%E8%8D%89%E5%AF%BA/@35.710000,139.790000,15z/data=!3m1!4b1!4m6!3m5!1s0x60188ec1a4463afb:0xab!8m2!3d35.714765!4d139.796655!16z';
    const parsed = await parseGoogleMapsInput(url);
    assert.equal(parsed.name, '淺草寺');
    assert.equal(parsed.lat, 35.714765);
    assert.equal(parsed.lng, 139.796655);
  });

  it('parses @lat,lng and ?q=lat,lng URLs', async () => {
    const atParsed = await parseGoogleMapsInput('https://www.google.com/maps/@35.658580,139.745433,17z');
    assert.equal(atParsed.lat, 35.65858);
    assert.equal(atParsed.lng, 139.745433);

    const qParsed = await parseGoogleMapsInput('https://maps.google.com/?q=35.681236,139.767125');
    assert.equal(qParsed.lat, 35.681236);
    assert.equal(qParsed.lng, 139.767125);
  });

  it('parses raw lat, lng coordinates', async () => {
    const parsed = await parseGoogleMapsInput('35.676398, 139.699326');
    assert.equal(parsed.lat, 35.676398);
    assert.equal(parsed.lng, 139.699326);
    assert.equal(parsed.source, 'coordinates');
  });

  it('resolves mobile share text with shortened maps.app.goo.gl link via redirect and consent unwrap', async () => {
    const targetUrl =
      'https://www.google.com/maps/place/%E6%9D%B1%E4%BA%AC%E6%99%B4%E7%A9%BA%E5%A1%94/data=!4m2!3m1!1s0x0:0x0!8m2!3d35.710063!4d139.810700';
    const consentUrl = `https://consent.google.com/m?continue=${encodeURIComponent(targetUrl)}`;

    const mockFetch = async (url) => {
      if (String(url).startsWith('https://maps.app.goo.gl/')) {
        return {
          status: 302,
          headers: new Headers({ location: consentUrl }),
          url,
        };
      }
      return {
        status: 200,
        headers: new Headers(),
        url: String(url),
        text: async () => '',
      };
    };

    const shareText = '東京晴空塔\nhttps://maps.app.goo.gl/AbCdEf123';
    const parsed = await parseGoogleMapsInput(shareText, { fetchImpl: mockFetch });
    assert.equal(parsed.name, '東京晴空塔');
    assert.equal(parsed.lat, 35.710063);
    assert.equal(parsed.lng, 139.8107);
    assert.equal(parsed.source, 'google-maps-shortlink');
  });

  it('strips Japanese postal address prefixes cleanly and ignores generic og:image IP center coords', async () => {
    const mobileHotelUrl =
      'https://www.google.com/maps/place/%E6%97%A5%E6%9C%AC%E3%80%92110-0015+Tokyo,+Taito+City,+Higashiueno,+4+Chome%E2%88%9220%E2%88%925+Terra+Hotel+Ueno+-+JR%E4%B8%8A%E9%87%8E%E9%A7%85/data=!4m2!3m1!1s0x60188f018bc7e885:0x79a658838f27cf44';

    const genericGoogleSpaHtml = `
      <html>
        <head>
          <title>Google 地圖</title>
          <meta content="Google Maps" property="og:title">
          <meta content="https://maps.google.com/maps/api/staticmap?center=37.545574%2C-121.96905&zoom=15" property="og:image">
        </head>
      </html>
    `;

    const mockFetch = async (url) => {
      const s = String(url);
      if (s.includes('google.com/maps')) {
        return {
          status: 200,
          headers: new Headers(),
          url: mobileHotelUrl,
          text: async () => genericGoogleSpaHtml,
        };
      }
      if (s.startsWith('https://photon.komoot.io/api/')) {
        return {
          ok: true,
          json: async () => ({
            features: [
              {
                geometry: { coordinates: [139.779774, 35.712631] },
                properties: { name: '台東区役所', district: '東上野', city: '東京' },
              },
            ],
          }),
        };
      }
      return { ok: false };
    };

    const parsed = await parseGoogleMapsInput(mobileHotelUrl, { fetchImpl: mockFetch });
    assert.equal(parsed.name, 'Terra Hotel Ueno - JR上野駅');
    assert.equal(parsed.lat, 35.712631);
    assert.equal(parsed.lng, 139.779774);
  });

  it('splits Kanji prefix, name-first formats, ascending geocode candidates, and preserves numbered place names', () => {
    const hotel = splitGooglePlaceNameAndAddress(
      '日本〒110-0015 Tokyo, Taito City, Higashiueno, 4 Chome−20−5 Terra Hotel Ueno - JR上野駅'
    );
    assert.equal(hotel.displayName, 'Terra Hotel Ueno - JR上野駅');
    assert.ok(hotel.geocodeCandidates.includes('Higashiueno 4-20-5 Taito Tokyo'));

    const kanji = splitGooglePlaceNameAndAddress('日本〒111-0032 東京都台東区浅草2丁目3−1 浅草寺');
    assert.equal(kanji.displayName, '浅草寺');
    assert.ok(kanji.geocodeQuery.includes('2-3-1'));

    const nameFirst = splitGooglePlaceNameAndAddress('淺草寺, 日本〒111-0032 東京都台東区浅草2丁目3−1');
    assert.equal(nameFirst.displayName, '淺草寺');

    const shibuya109 = splitGooglePlaceNameAndAddress('SHIBUYA 109');
    assert.equal(shibuya109.displayName, 'SHIBUYA 109');
  });

  it('reverse-geocodes coordinate-only Google Maps links into readable names', async () => {
    const mockFetch = async (url) => {
      if (String(url).startsWith('https://photon.komoot.io/reverse')) {
        return {
          ok: true,
          json: async () => ({
            features: [{ properties: { name: '淺草寺 雷門', district: '淺草', city: '東京' } }],
          }),
        };
      }
      return { ok: false };
    };

    const parsed = await parseGoogleMapsInput('https://maps.google.com/?q=35.7148,139.7967', {
      fetchImpl: mockFetch,
    });
    assert.equal(parsed.name, '淺草寺 雷門');
    assert.equal(parsed.lat, 35.7148);
    assert.equal(parsed.lng, 139.7967);
  });

  it('unwraps /sorry/index?continue=... redirects on short links without losing place name or coords', async () => {
    const targetUrl =
      'https://www.google.com/maps/place/%E6%9D%B1%E4%BA%AC%E9%90%B5%E5%A1%94/data=!4m2!3m1!1s0x0:0x0!8m2!3d35.658580!4d139.745433';
    const sorryUrl = `https://www.google.com/sorry/index?continue=${encodeURIComponent(targetUrl)}`;

    const mockFetch = async (url) => {
      if (String(url).startsWith('https://maps.app.goo.gl/')) {
        return {
          status: 302,
          headers: new Headers({ location: sorryUrl }),
          url,
        };
      }
      throw new Error('Should not fetch target after extracting coords from unwrapped URL');
    };

    const parsed = await parseGoogleMapsInput('https://maps.app.goo.gl/SorryTest123', {
      fetchImpl: mockFetch,
    });
    assert.equal(parsed.name, '東京鐵塔');
    assert.equal(parsed.lat, 35.65858);
    assert.equal(parsed.lng, 139.745433);
  });

  it('does not mistake adjacent numbers in place names (e.g. "reload 1 5 APFR TOKYO") for coordinates', async () => {
    const targetUrl =
      'https://www.google.com/maps/place/%E6%97%A5%E6%9C%AC%E3%80%92155-0031+Tokyo,+Setagaya+City,+Kitazawa,+3+Chome%E2%88%9219%E2%88%9220+reload+1+5+APFR+TOKYO/data=!4m2!3m1!1s0x6018f39955ecf66f:0x82925dd7199baa87';

    let fetchedGooglePlacePage = false;
    const mockFetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://maps.app.goo.gl/')) {
        return {
          status: 302,
          headers: new Headers({ location: targetUrl }),
          url,
        };
      }
      if (s.includes('google.com/maps/place')) {
        fetchedGooglePlacePage = true;
        throw new Error('Should stop redirecting once /maps/place name is extracted');
      }
      if (s.startsWith('https://photon.komoot.io/api/')) {
        return {
          ok: true,
          json: async () => ({
            features: [
              {
                geometry: { coordinates: [139.6697, 35.6641] },
                properties: { name: 'reload / APFR TOKYO', district: '北沢', city: '世田谷区' },
              },
            ],
          }),
        };
      }
      return { ok: false };
    };

    const parsed = await parseGoogleMapsInput('https://maps.app.goo.gl/awj5gKrqQbSKiDmH9', {
      fetchImpl: mockFetch,
    });
    assert.equal(fetchedGooglePlacePage, false);
    assert.equal(parsed.name, 'reload 1 5 APFR TOKYO');
    assert.equal(parsed.lat, 35.6641);
    assert.equal(parsed.lng, 139.6697);

    const queryParsed = await parseGoogleMapsInput('https://maps.google.com/?q=reload+1+5+APFR+TOKYO', {
      fetchImpl: mockFetch,
    });
    assert.equal(queryParsed.name, 'reload 1 5 APFR TOKYO');
    assert.equal(queryParsed.lat, 35.6641);
    assert.equal(queryParsed.lng, 139.6697);
  });

  it('still parses ?q=loc:lat,lng and ?q=lat,lng+(Label) query formats accurately', async () => {
    const locParsed = await parseGoogleMapsInput('https://maps.google.com/?q=loc:35.7148,139.7967', {
      fetchImpl: async (url) => {
        if (String(url).startsWith('https://photon.komoot.io/reverse')) {
          return {
            ok: true,
            json: async () => ({
              features: [{ properties: { name: '淺草寺', district: '浅草', city: '台東区' } }],
            }),
          };
        }
        return { ok: false };
      },
    });
    assert.equal(locParsed.lat, 35.7148);
    assert.equal(locParsed.lng, 139.7967);
    assert.equal(locParsed.name, '淺草寺');

    const labelParsed = await parseGoogleMapsInput(
      'https://maps.google.com/?q=35.7148,139.7967+(%E6%B7%BA%E8%8D%89%E5%AF%BA)'
    );
    assert.equal(labelParsed.lat, 35.7148);
    assert.equal(labelParsed.lng, 139.7967);
    assert.equal(labelParsed.name, '淺草寺');
  });

  it('strips full-width floor/suite markers and glued postal/country tokens for Nominatim fallback', async () => {
    const rawSlug =
      'Ginza Duck Soba Kyudaime Keisuke, １階Ａ 6 Chome-12-15 Ginza, Chuo City, Tokyo 104-0061日本';
    const split = splitGooglePlaceNameAndAddress(rawSlug);
    assert.equal(split.displayName, 'Ginza Duck Soba Kyudaime Keisuke');
    assert.equal(split.geocodeCandidates[0], 'Ginza 6-12-15 Chuo Tokyo');
    for (const candidate of split.geocodeCandidates) {
      assert.ok(!/[階Ａ日本]/.test(candidate), `Unexpected noisy token in candidate: ${candidate}`);
    }
    assert.ok(split.geocodeCandidates.includes('104-0061 Japan'));

    const targetUrl =
      'https://www.google.com/maps/place/Ginza+Duck+Soba+Kyudaime+Keisuke,+%EF%BC%91%E9%9A%8E%EF%BC%A1+6+Chome-12-15+Ginza,+Chuo+City,+Tokyo+104-0061%E6%97%A5%E6%9C%AC/data=!4m2!3m1!1s0x60188be7ad1ea5cb:0xc84b222964b62608!18m1!1e1?g_st=ac';

    const mockFetch = async (url) => {
      const s = String(url);
      if (s.startsWith('https://maps.app.goo.gl/')) {
        return {
          status: 302,
          headers: new Headers({ location: targetUrl }),
          url,
        };
      }
      if (s.startsWith('https://photon.komoot.io/api/')) {
        return { ok: false, status: 429 };
      }
      if (s.startsWith('https://nominatim.openstreetmap.org/search')) {
        const q = new URL(s).searchParams.get('q') || '';
        if (/[階日本]/.test(q)) {
          return { ok: true, json: async () => [] };
        }
        if (q === 'Ginza 6-12-15 Chuo Tokyo') {
          return {
            ok: true,
            json: async () => [
              {
                lat: '35.669261',
                lon: '139.764429',
                display_name: '銀座六丁目, 銀座, 中央区, 東京都, 日本',
              },
            ],
          };
        }
        return { ok: true, json: async () => [] };
      }
      return { ok: false, status: 404 };
    };

    const parsed = await parseGoogleMapsInput('https://maps.app.goo.gl/YWxMH3pJi1TGUzwY7?g_st=ac', {
      fetchImpl: mockFetch,
    });
    assert.equal(parsed.name, 'Ginza Duck Soba Kyudaime Keisuke');
    assert.equal(parsed.lat, 35.669261);
    assert.equal(parsed.lng, 139.764429);
  });
});

describe('HTTP Collaborative API End-to-End', () => {
  it('supports room creation, companion joining, hotel update, place CRUD, voting, search, and gmap resolve', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokyo-trip-test-'));
    const dataFile = path.join(tmpDir, 'trips.json');
    const server = createServer({ dataFile, fetchImpl: null });

    try {
      // 1. Get room & static HTML
      const indexRes = await invokeServer(server, 'GET', '/');
      assert.equal(indexRes.status, 200);
      assert.ok(indexRes.text.includes('東京同行規劃'));

      const roomRes = await invokeServer(server, 'GET', '/api/rooms/test-trip');
      assert.equal(roomRes.status, 200);
      const roomJson = roomRes.json();
      assert.equal(roomJson.room.id, 'test-trip');
      assert.equal(roomJson.itinerary.days.length, 5);

      // 2. Join two companions
      const join1 = await invokeServer(server, 'POST', '/api/rooms/test-trip/members', {
        name: 'Zoe',
        emoji: '🦊',
        color: '#E11D48',
      });
      assert.equal(join1.status, 200);

      const join2 = await invokeServer(server, 'POST', '/api/rooms/test-trip/members', {
        name: '小明',
        emoji: '🐻',
        color: '#2563EB',
      });
      assert.equal(join2.status, 200);
      const join2Data = join2.json();
      assert.equal(join2Data.room.members.length, 2);

      // 3. Set check-in hotel
      const hotelRes = await invokeServer(server, 'PUT', '/api/rooms/test-trip/hotel', {
        name: '上野三井花園飯店',
        lat: 35.7125,
        lng: 139.7768,
        updatedBy: 'Zoe',
      });
      assert.equal(hotelRes.status, 200);
      const hotelData = hotelRes.json();
      assert.equal(hotelData.room.hotel.isPlaceholder, false);
      assert.equal(hotelData.room.hotel.name, '上野三井花園飯店');

      // 4. Add places & verify recalculation
      const p1Res = await invokeServer(server, 'POST', '/api/rooms/test-trip/places', {
        name: '淺草寺',
        lat: 35.714765,
        lng: 139.796655,
        durationMin: 90,
        addedBy: 'Zoe',
      });
      assert.equal(p1Res.status, 201);
      const p1Data = p1Res.json();
      assert.equal(p1Data.itinerary.summary.scheduledCount, 1);

      const p2Res = await invokeServer(server, 'POST', '/api/rooms/test-trip/places', {
        name: '東京晴空塔',
        lat: 35.710063,
        lng: 139.8107,
        durationMin: 120,
        addedBy: '小明',
      });
      assert.equal(p2Res.status, 201);
      const p2Data = p2Res.json();
      assert.equal(p2Data.itinerary.summary.scheduledCount, 2);

      // 5. Vote & update duration
      const patchRes = await invokeServer(
        server,
        'PATCH',
        `/api/rooms/test-trip/places/${p1Data.place.id}`,
        { toggleVoteBy: '小明', durationMin: 120 }
      );
      assert.equal(patchRes.status, 200);
      const patchData = patchRes.json();
      assert.deepEqual(patchData.place.votes, ['小明']);
      assert.equal(patchData.place.durationMin, 120);

      // 6. Search, reverse geocode, route & resolve-gmap
      const searchRes = await invokeServer(
        server,
        'GET',
        `/api/search?q=${encodeURIComponent('明治神宮')}`
      );
      assert.equal(searchRes.status, 200);
      const searchData = searchRes.json();
      assert.ok(searchData.results.length >= 1);
      assert.ok(searchData.results[0].name.includes('明治神宮'));

      const reverseRes = await invokeServer(
        server,
        'GET',
        '/api/reverse?lat=35.714765&lng=139.796655'
      );
      assert.equal(reverseRes.status, 200);
      const reverseData = reverseRes.json();
      assert.ok(reverseData.place.name);

      const reverseBad = await invokeServer(server, 'GET', '/api/reverse?lat=abc&lng=139.7');
      assert.equal(reverseBad.status, 400);

      const routeRes = await invokeServer(
        server,
        'GET',
        '/api/route?coords=139.7773,35.7138;139.7967,35.7148'
      );
      assert.equal(routeRes.status, 200);
      const routeData = routeRes.json();
      assert.equal(routeData.fallback, true);

      const routeBad = await invokeServer(server, 'GET', '/api/route?coords=139.77,35.71');
      assert.equal(routeBad.status, 400);

      const resolveRes = await invokeServer(server, 'POST', '/api/resolve-gmap', {
        input: 'https://www.google.com/maps/place/Tokyo+Tower/@35.65858,139.745433,17z',
      });
      assert.equal(resolveRes.status, 200);
      const resolveData = resolveRes.json();
      assert.equal(resolveData.place.lat, 35.65858);

      // 6b. Intra-day reorder, reset, and validation
      const reorderRes = await invokeServer(server, 'PUT', '/api/rooms/test-trip/days/2/order', {
        orderedIds: [p2Data.place.id, p1Data.place.id],
        updatedBy: 'Zoe',
      });
      assert.equal(reorderRes.status, 200);
      const reorderData = reorderRes.json();
      const reorderedDay2 = reorderData.itinerary.days.find((d) => d.day === 2);
      assert.deepEqual(reorderedDay2.stops.map((s) => s.id), [p2Data.place.id, p1Data.place.id]);
      assert.equal(reorderedDay2.isManualOrder, true);
      assert.deepEqual(reorderData.room.dayOrders['2'], [p2Data.place.id, p1Data.place.id]);

      const resetOrderRes = await invokeServer(server, 'PUT', '/api/rooms/test-trip/days/2/order', {
        reset: true,
        updatedBy: 'Zoe',
      });
      assert.equal(resetOrderRes.status, 200);
      const resetOrderData = resetOrderRes.json();
      const resetDay2 = resetOrderData.itinerary.days.find((d) => d.day === 2);
      assert.equal(resetDay2.isManualOrder, false);
      assert.equal(resetOrderData.room.dayOrders['2'], undefined);

      const invalidDayRes = await invokeServer(server, 'PUT', '/api/rooms/test-trip/days/9/order', {
        orderedIds: [p1Data.place.id],
      });
      assert.equal(invalidDayRes.status, 400);

      // Re-apply manual order before deleting p2 to verify pruning cleans up dayOrders
      const reapplyRes = await invokeServer(server, 'PUT', '/api/rooms/test-trip/days/2/order', {
        orderedIds: [p2Data.place.id, p1Data.place.id],
        updatedBy: 'Zoe',
      });
      assert.equal(reapplyRes.status, 200);

      // 7. Delete place & verify persistence file exists and dayOrders was pruned
      const delRes = await invokeServer(
        server,
        'DELETE',
        `/api/rooms/test-trip/places/${p2Data.place.id}`
      );
      assert.equal(delRes.status, 200);
      const delData = delRes.json();
      assert.equal(delData.itinerary.summary.scheduledCount, 1);
      assert.equal(delData.room.dayOrders['2'], undefined);
      assert.equal(delData.itinerary.days.find((d) => d.day === 2).isManualOrder, false);
      assert.ok(fs.existsSync(dataFile));
    } finally {
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Free Map APIs Client (Photon, Nominatim, OSRM)', () => {
  it('merges and deduplicates Photon search results with local Tokyo spots', async () => {
    const mockFetch = async (url) => {
      if (String(url).startsWith('https://photon.komoot.io/api/')) {
        return {
          ok: true,
          json: async () => ({
            features: [
              {
                geometry: { coordinates: [139.796655, 35.714765] }, // near duplicate of Senso-ji
                properties: { name: '淺草寺雷門重複點', city: '台東區', osm_value: 'temple' },
              },
              {
                geometry: { coordinates: [139.7011, 35.6938] },
                properties: { name: '一蘭拉麵 新宿中央東口店', district: '新宿', city: '東京', osm_value: 'restaurant' },
              },
            ],
          }),
        };
      }
      return { ok: true, json: async () => [] };
    };

    const hits = await searchFreePlaces('淺草', { fetchImpl: mockFetch });
    const sensojiCount = hits.filter(
      (h) => Math.abs(h.lat - 35.714765) < 0.0008 && Math.abs(h.lng - 139.796655) < 0.0008
    ).length;
    assert.equal(sensojiCount, 1, 'Should deduplicate near-identical coordinates');
    const ichiran = hits.find((h) => h.name.includes('一蘭拉麵'));
    assert.ok(ichiran);
    assert.equal(ichiran.category, '美食');
    assert.equal(ichiran.source, 'photon');
  });

  it('reverse geocodes with Photon and falls back cleanly on network error', async () => {
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        features: [
          {
            properties: {
              name: '雷門',
              district: '淺草',
              city: '台東區',
            },
          },
        ],
      }),
    });

    const hit = await reverseGeocodeFree(35.7111, 139.7964, { fetchImpl: mockFetch });
    assert.equal(hit.name, '雷門');
    assert.equal(hit.source, 'photon');

    const fallback = await reverseGeocodeFree(35.7111, 139.7964, {
      fetchImpl: async () => {
        throw new Error('offline');
      },
    });
    assert.equal(fallback.source, 'fallback');
    assert.ok(fallback.name.includes('35.7111'));
  });

  it('converts OSRM GeoJSON [lng, lat] coordinates to Leaflet [lat, lng] and handles failures', async () => {
    const mockFetch = async (url) => {
      assert.ok(String(url).includes('139.7773,35.7138;139.7967,35.7148'));
      return {
        ok: true,
        json: async () => ({
          code: 'Ok',
          routes: [
            {
              distance: 2450,
              duration: 540,
              geometry: {
                type: 'LineString',
                coordinates: [
                  [139.7773, 35.7138],
                  [139.786, 35.7142],
                  [139.7967, 35.7148],
                ],
              },
            },
          ],
        }),
      };
    };

    const route = await fetchOsrmRoute(
      [
        { lat: 35.7138, lng: 139.7773 },
        { lat: 35.7148, lng: 139.7967 },
      ],
      { fetchImpl: mockFetch }
    );
    assert.equal(route.fallback, false);
    assert.equal(route.source, 'osrm');
    assert.equal(route.distanceKm, 2.5);
    assert.equal(route.durationMin, 9);
    assert.deepEqual(route.coordinates[0], [35.7138, 139.7773]);
    assert.deepEqual(route.coordinates[2], [35.7148, 139.7967]);

    const failed = await fetchOsrmRoute(
      [
        { lat: 35.7138, lng: 139.7773 },
        { lat: 35.7148, lng: 139.7967 },
      ],
      { fetchImpl: async () => ({ ok: false }) }
    );
    assert.equal(failed.fallback, true);
    assert.equal(failed.coordinates, null);
  });
});

describe('AI Itinerary Audit & Smart Reorder (Gemini Hybrid)', () => {
  it('builds a token-minimized payload without bulky fields while keeping required metadata', () => {
    const room = {
      hotel: { name: '上野飯店', lat: 35.7125, lng: 139.7768 },
      members: [{ name: 'Zoe' }, { name: '亮' }],
      places: [
        {
          id: 'p1',
          name: '淺草寺',
          lat: 35.714765,
          lng: 139.796655,
          durationMin: 90,
          openingHours: '06:00-17:00',
          addedBy: 'Zoe',
          pinnedDay: 2,
          timePref: 'morning',
          category: '文化體驗',
          googleMapsUrl: 'https://maps.google.com/?q=35.7148,139.7967',
          votes: ['Zoe', '亮'],
          createdAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'p2',
          name: '銀座鴨そば',
          lat: 35.669261,
          lng: 139.764429,
          durationMin: 60,
          addedBy: '亮',
          pinnedDay: null,
          timePref: 'afternoon',
          category: '美食',
        },
      ],
    };

    const itinerary = optimizeItinerary(room);
    const compact = buildCompactAiPayload(room, itinerary);

    assert.ok(compact.trip.arrival.includes('16:20'));
    assert.ok(compact.trip.departure.includes('12:10'));
    assert.equal(compact.trip.hotel.name, '上野飯店');
    assert.deepEqual(compact.trip.members, ['Zoe', '亮']);
    assert.equal(compact.places.length, 2);

    const p1 = compact.places[0];
    assert.equal(p1.id, 'p1');
    assert.equal(p1.name, '淺草寺');
    assert.equal(p1.duration, 90);
    assert.equal(p1.opening_hours, '06:00-17:00');
    assert.equal(p1.added_by, 'Zoe');
    assert.equal(p1.locked_day, 2);
    assert.equal(p1.time_preference, 'morning');
    assert.ok(p1.current_slot.startsWith('Day'));
    assert.equal(p1.googleMapsUrl, undefined);
    assert.equal(p1.votes, undefined);
    assert.equal(p1.createdAt, undefined);

    const p2 = compact.places[1];
    assert.equal(p2.opening_hours, undefined);
    assert.equal(p2.locked_day, null);
  });

  it('calls Gemini 2.5 Flash with Structured Outputs, ignores thought parts, strips invalid IDs, and hard-enforces locked_day', async () => {
    const room = {
      hotel: { name: '上野飯店', lat: 35.7125, lng: 139.7768 },
      members: [{ name: 'Zoe' }, { name: '亮' }],
      places: [
        { id: 'p-locked', name: '淺草寺', lat: 35.7148, lng: 139.7967, durationMin: 90, pinnedDay: 2, addedBy: 'Zoe' },
        { id: 'p-free', name: '銀座鴨そば', lat: 35.6693, lng: 139.7644, durationMin: 60, pinnedDay: null, addedBy: '亮' },
      ],
    };
    const itinerary = optimizeItinerary(room);

    let capturedUrl = '';
    let capturedHeaders = null;
    let capturedBody = null;
    const mockFetch = async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers;
      capturedBody = JSON.parse(init?.body || '{}');
      return {
        ok: true,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  { thought: true, text: '內部推理思考過程...' },
                  {
                    text: JSON.stringify({
                      warnings: ['銀座鴨そば建議排在午餐時段。'],
                      optimized_schedule: {
                        '1': [],
                        '2': ['hallucinated-id'],
                        // Deliberately violate locked_day by putting p-locked in Day 4
                        '3': ['p-free'],
                        '4': ['p-locked', 'p-free'],
                        '5': [],
                      },
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: {
            promptTokenCount: 510,
            candidatesTokenCount: 120,
            thoughtsTokenCount: 200,
            totalTokenCount: 830,
          },
        }),
      };
    };

    const result = await runAiOptimize(room, itinerary, {
      apiKey: 'secret-test-key',
      fetchImpl: mockFetch,
    });

    assert.ok(capturedUrl.includes(`/${DEFAULT_GEMINI_MODEL}:generateContent`));
    assert.ok(!capturedUrl.includes('secret-test-key'), 'API key must not appear in URL query');
    assert.equal(capturedHeaders['x-goog-api-key'], 'secret-test-key');
    assert.equal(capturedBody.generationConfig.responseMimeType, 'application/json');
    assert.equal(capturedBody.generationConfig.responseSchema.type, 'OBJECT');

    assert.deepEqual(result.warnings, ['銀座鴨そば建議排在午餐時段。']);
    assert.deepEqual(result.optimized_schedule['2'], ['p-locked'], 'locked_day must be hard-enforced');
    assert.deepEqual(result.optimized_schedule['3'], ['p-free']);
    assert.deepEqual(result.optimized_schedule['4'], [], 'duplicate/violated IDs must be stripped');
    assert.equal(result.usage.totalTokenCount, 830);
  });

  it('rejects cleanly with 503 MISSING_API_KEY when GEMINI_API_KEY is missing', async () => {
    const room = {
      hotel: { name: '上野飯店', lat: 35.7125, lng: 139.7768 },
      places: [{ id: 'p1', name: '淺草寺', lat: 35.7148, lng: 139.7967, durationMin: 90 }],
    };

    await assert.rejects(
      () => runAiOptimize(room, optimizeItinerary(room), { apiKey: '' }),
      (err) => err.status === 503 && err.code === 'MISSING_API_KEY'
    );
  });

  it('handles POST /api/ai-optimize and POST /api/rooms/:roomId/apply-ai-schedule end-to-end', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokyo-ai-test-'));
    const dataFile = path.join(tmpDir, 'trips.json');

    const mockGeminiFetch = async (url) => {
      if (String(url).includes('generativelanguage.googleapis.com')) {
        return {
          ok: true,
          json: async () => ({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        warnings: ['建議將淺草寺與晴空塔排在同一天避免折返。'],
                        optimized_schedule: {
                          '1': [],
                          '2': [],
                          '3': [],
                          '4': [],
                          '5': [],
                        },
                      }),
                    },
                  ],
                },
              },
            ],
            usageMetadata: { totalTokenCount: 420 },
          }),
        };
      }
      return { ok: false, status: 404 };
    };

    const serverWithKey = createServer({
      dataFile,
      fetchImpl: mockGeminiFetch,
      geminiApiKey: 'test-key-never-expose',
    });
    const serverNoKey = createServer({
      dataFile,
      fetchImpl: mockGeminiFetch,
      geminiApiKey: '',
    });

    try {
      const p1 = (
        await invokeServer(serverWithKey, 'POST', '/api/rooms/ai-room/places', {
          name: '淺草寺',
          lat: 35.714765,
          lng: 139.796655,
          durationMin: 90,
          addedBy: 'Zoe',
        })
      ).json().place;
      const p2 = (
        await invokeServer(serverWithKey, 'POST', '/api/rooms/ai-room/places', {
          name: '東京晴空塔',
          lat: 35.710063,
          lng: 139.8107,
          durationMin: 120,
          addedBy: '亮',
        })
      ).json().place;

      // Without API key -> 503
      const noKeyRes = await invokeServer(serverNoKey, 'POST', '/api/ai-optimize', {
        roomId: 'ai-room',
      });
      assert.equal(noKeyRes.status, 503);
      assert.equal(noKeyRes.json().code, 'MISSING_API_KEY');

      // With API key -> 200 and no API key leaked
      const aiRes = await invokeServer(serverWithKey, 'POST', '/api/ai-optimize', {
        roomId: 'ai-room',
      });
      assert.equal(aiRes.status, 200);
      assert.ok(!aiRes.text.includes('test-key-never-expose'));
      assert.equal(aiRes.json().warnings[0], '建議將淺草寺與晴空塔排在同一天避免折返。');

      // Apply AI schedule -> pins Day 2 in order [p2, p1] and recalculates distances/times
      const applyRes = await invokeServer(
        serverWithKey,
        'POST',
        '/api/rooms/ai-room/apply-ai-schedule',
        {
          optimized_schedule: { '1': [], '2': [p2.id, p1.id], '3': [], '4': [], '5': [] },
          updatedBy: 'Zoe',
        }
      );
      assert.equal(applyRes.status, 200);
      const applyData = applyRes.json();
      const day2 = applyData.itinerary.days.find((d) => d.day === 2);
      assert.deepEqual(day2.stops.map((s) => s.id), [p2.id, p1.id]);
      assert.equal(day2.isManualOrder, true);
      assert.ok(day2.totalTravelMin > 0);
      assert.ok(day2.stops[0].endMin < day2.stops[1].startMin);
      assert.deepEqual(applyData.room.dayOrders['2'], [p2.id, p1.id]);

      // Sanity check shared mutation helper preserves unmentioned unpinned place
      const sampleRoom = {
        places: [
          { id: 'a', pinnedDay: null },
          { id: 'b', pinnedDay: 3 },
          { id: 'c', pinnedDay: null },
        ],
        dayOrders: {},
      };
      applyAiScheduleToRoom(sampleRoom, { '1': ['a'], '2': [], '3': [], '4': [], '5': [] });
      assert.equal(sampleRoom.places.find((p) => p.id === 'a').pinnedDay, 1);
      assert.equal(sampleRoom.places.find((p) => p.id === 'b').pinnedDay, 3);
      assert.equal(sampleRoom.places.find((p) => p.id === 'c').pinnedDay, null);

      // Reset all locks clears pinnedDay and dayOrders
      const resetLocksRes = await invokeServer(
        serverWithKey,
        'POST',
        '/api/rooms/ai-room/reset-locks',
        { updatedBy: 'Zoe' }
      );
      assert.equal(resetLocksRes.status, 200);
      const resetLocksData = resetLocksRes.json();
      assert.ok(resetLocksData.room.places.every((p) => p.pinnedDay === null));
      assert.deepEqual(resetLocksData.room.dayOrders, {});
    } finally {
      serverWithKey.close();
      serverNoKey.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('blocks unpinned stops from Day 5 airport departure day and overflows Day 1-4 overtime into unscheduled', async () => {
    const hotel = { name: 'Terra Hotel Ueno', lat: 35.71393, lng: 139.780936, isPlaceholder: false };
    const places = [
      { id: 'd5-locked', name: '上野公園早晨散步', lat: 35.714, lng: 139.774, durationMin: 30, pinnedDay: 5 },
      { id: 'd5-unpinned-1', name: '銀座無印良品', lat: 35.6706, lng: 139.772, durationMin: 90, pinnedDay: null },
      { id: 'd5-unpinned-2', name: '合羽橋道具街', lat: 35.7126, lng: 139.7801, durationMin: 90, pinnedDay: null },
      { id: 'd2-1', name: '迪士尼樂園', lat: 35.6329, lng: 139.8804, durationMin: 480, pinnedDay: null },
      { id: 'd2-2', name: '迪士尼海洋', lat: 35.6267, lng: 139.8851, durationMin: 480, pinnedDay: null },
    ];
    const room = { hotel, places, members: [{ name: 'Zoe' }] };
    const mockFetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    warnings: ['景點數較多。'],
                    optimized_schedule: {
                      '1': [],
                      '2': ['d2-1', 'd2-2'],
                      '3': [],
                      '4': [],
                      '5': ['d5-locked', 'd5-unpinned-1', 'd5-unpinned-2'],
                    },
                    unscheduled: [],
                  }),
                },
              ],
            },
          },
        ],
      }),
    });

    const result = await runAiOptimize(room, optimizeItinerary(room), {
      apiKey: 'test-key',
      fetchImpl: mockFetch,
    });

    // Day 5 keeps ONLY explicitly locked stop; unpinned stops move to unscheduled with a warning
    assert.deepEqual(result.optimized_schedule['5'], ['d5-locked']);
    assert.ok(result.unscheduled.includes('d5-unpinned-1'));
    assert.ok(result.unscheduled.includes('d5-unpinned-2'));
    assert.ok(result.warnings.some((w) => w.includes('Day 5')));

    // Day 2 keeps first 480m stop and overflows second 480m stop past 21:30 (+45m grace)
    assert.deepEqual(result.optimized_schedule['2'], ['d2-1']);
    assert.ok(result.unscheduled.includes('d2-2'));

    // applyAiScheduleToRoom unpins all unscheduled stops so they never stick to Day 5
    const mutableRoom = {
      hotel,
      places: places.map((p) =>
        p.id === 'd5-unpinned-1' ? { ...p, pinnedDay: null } : { ...p }
      ),
      dayOrders: { '5': ['d5-locked', 'd5-unpinned-1'] },
    };
    const applied = applyAiScheduleToRoom(
      mutableRoom,
      {
        '1': [],
        '2': ['d2-1', 'd2-2'],
        '3': [],
        '4': [],
        '5': ['d5-locked', 'd5-unpinned-1', 'd5-unpinned-2'],
      },
      []
    );
    assert.deepEqual(applied.optimized_schedule['5'], ['d5-locked']);
    assert.equal(mutableRoom.places.find((p) => p.id === 'd5-unpinned-1').pinnedDay, null);
    assert.equal(mutableRoom.places.find((p) => p.id === 'd5-unpinned-2').pinnedDay, null);
    assert.equal(mutableRoom.places.find((p) => p.id === 'd2-2').pinnedDay, null);
    assert.equal(mutableRoom.dayOrders['5'], undefined);
  });
});
