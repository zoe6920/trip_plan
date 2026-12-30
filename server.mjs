import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  fetchOsrmRoute,
  reverseGeocodeFree,
  searchFreePlaces,
} from './lib/free-map-apis.mjs';
import { parseGoogleMapsInput } from './lib/gmap-parser.mjs';
import {
  applyAiScheduleToRoom,
  runAiOptimize,
} from './lib/ai-optimizer.mjs';
import {
  DEFAULT_HOTEL,
  DEFAULT_SCHEDULE,
  optimizeItinerary,
} from './public/optimizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DEFAULT_DATA_FILE = path.join(__dirname, 'data', 'trips.json');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const MEMBER_COLORS = [
  '#E11D48',
  '#2563EB',
  '#059669',
  '#D97706',
  '#7C3AED',
  '#0891B2',
  '#DB2777',
  '#4F46E5',
];

function sanitizeRoomId(raw) {
  const cleaned = String(raw || 'tokyo-0226').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned.slice(0, 64) || 'tokyo-0226';
}

function getLanIPv4Addresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const entries of Object.values(interfaces)) {
    for (const info of entries || []) {
      if (info.family === 'IPv4' && !info.internal) {
        addresses.push(info.address);
      }
    }
  }
  return addresses;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('請求內容過大');
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON 格式無效');
  }
}

function createDefaultRoom(roomId) {
  return {
    id: roomId,
    title: '東京五天四夜同行之旅 (2/26 – 3/2)',
    hotel: { ...DEFAULT_HOTEL },
    schedule: { ...DEFAULT_SCHEDULE },
    members: [],
    places: [],
    dayOrders: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function normalizeDayOrdersMap(raw) {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
}

function prunePlaceFromDayOrders(room, placeId, keepDay = null) {
  const targetId = String(placeId ?? '');
  const dayOrders = normalizeDayOrdersMap(room.dayOrders);
  for (const key of Object.keys(dayOrders)) {
    if (keepDay !== null && Number(key) === Number(keepDay)) continue;
    const list = Array.isArray(dayOrders[key]) ? dayOrders[key] : [];
    const filtered = list.filter((id) => String(id) !== targetId);
    if (filtered.length >= 2) {
      dayOrders[key] = filtered;
    } else {
      delete dayOrders[key];
    }
  }
  room.dayOrders = dayOrders;
}

class TripStore {
  constructor(dataFile) {
    this.dataFile = dataFile;
    this.dataDir = path.dirname(dataFile);
    this.rooms = new Map();
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.dataFile)) {
        const raw = fs.readFileSync(this.dataFile, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.rooms === 'object') {
          for (const [id, room] of Object.entries(parsed.rooms)) {
            this.rooms.set(id, {
              ...createDefaultRoom(id),
              ...room,
              hotel: { ...DEFAULT_HOTEL, ...(room.hotel || {}) },
              schedule: { ...DEFAULT_SCHEDULE, ...(room.schedule || {}) },
              members: Array.isArray(room.members) ? room.members : [],
              places: Array.isArray(room.places) ? room.places : [],
              dayOrders: normalizeDayOrdersMap(room.dayOrders),
            });
          }
        }
      }
    } catch {
      this.rooms = new Map();
    }
  }

  _save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const snapshot = {
      version: 1,
      rooms: Object.fromEntries(this.rooms.entries()),
    };
    const tmpFile = `${this.dataFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(snapshot, null, 2), 'utf8');
    fs.renameSync(tmpFile, this.dataFile);
  }

  getOrCreateRoom(roomId) {
    const id = sanitizeRoomId(roomId);
    if (!this.rooms.has(id)) {
      this.rooms.set(id, createDefaultRoom(id));
      this._save();
    }
    return this.rooms.get(id);
  }

  saveRoom(room) {
    room.updatedAt = new Date().toISOString();
    this.rooms.set(room.id, room);
    this._save();
    return room;
  }
}

export function createServer({
  dataFile = DEFAULT_DATA_FILE,
  fetchImpl = globalThis.fetch,
  geminiApiKey = process.env.GEMINI_API_KEY,
  geminiModel = process.env.GEMINI_MODEL,
} = {}) {
  const store = new TripStore(dataFile);
  // roomId -> Set<{ res, memberName, pingTimer }>
  const roomClients = new Map();

  function getOnlineMembers(roomId) {
    const clients = roomClients.get(roomId);
    if (!clients) return [];
    const names = new Set();
    for (const c of clients) {
      if (c.memberName) names.add(c.memberName);
    }
    return [...names];
  }

  function broadcast(roomId, eventName, payload) {
    const clients = roomClients.get(roomId);
    if (!clients || clients.size === 0) return;
    const message = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of clients) {
      try {
        client.res.write(message);
      } catch {
        // client disconnected; cleanup happens on close
      }
    }
  }

  function buildRoomPayload(room, extra = {}) {
    const itinerary = optimizeItinerary(room);
    return {
      room,
      itinerary,
      onlineMembers: getOnlineMembers(room.id),
      ...extra,
    };
  }

  function serveStaticFile(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const resolvedPath = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
    if (!resolvedPath.startsWith(PUBLIC_DIR + path.sep)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.readFile(resolvedPath, (err, data) => {
      if (err) {
        if (err.code === 'ENOENT') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not Found');
        } else {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Internal Server Error');
        }
        return;
      }

      const ext = path.extname(resolvedPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60',
      });
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const addressInfo = server.address();
      const port = typeof addressInfo === 'object' && addressInfo ? addressInfo.port : Number(process.env.PORT || 3456);
      const url = new URL(req.url || '/', `http://localhost:${port}`);
      const pathname = url.pathname;
      const method = req.method || 'GET';

      // --- GET /api/info ---
      if (method === 'GET' && pathname === '/api/info') {
        const addresses = getLanIPv4Addresses();
        return sendJson(res, 200, {
          port,
          addresses,
          localUrl: `http://localhost:${port}`,
          lanUrls: addresses.map((ip) => `http://${ip}:${port}`),
        });
      }

      // --- GET /api/search?q=...&category=... ---
      if (method === 'GET' && pathname === '/api/search') {
        const q = (url.searchParams.get('q') || '').trim();
        const category = (url.searchParams.get('category') || '').trim();
        const results = await searchFreePlaces(q, { category, fetchImpl });
        return sendJson(res, 200, { results });
      }

      // --- GET /api/reverse?lat=...&lng=... ---
      if (method === 'GET' && pathname === '/api/reverse') {
        const latRaw = url.searchParams.get('lat');
        const lngRaw = url.searchParams.get('lng');
        const lat = latRaw === null || latRaw === '' ? NaN : Number(latRaw);
        const lng = lngRaw === null || lngRaw === '' ? NaN : Number(lngRaw);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return sendJson(res, 400, { error: '請提供有效的經緯度 (lat, lng)' });
        }
        const place = await reverseGeocodeFree(lat, lng, { fetchImpl });
        return sendJson(res, 200, { place });
      }

      // --- GET /api/route?coords=lng1,lat1;lng2,lat2;... ---
      if (method === 'GET' && pathname === '/api/route') {
        const coordsRaw = (url.searchParams.get('coords') || '').trim();
        const pairs = coordsRaw
          .split(';')
          .map((part) => {
            const [lngStr, latStr] = part.split(',');
            const lng = Number(lngStr);
            const lat = Number(latStr);
            return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
          })
          .filter(Boolean)
          .slice(0, 15);

        if (pairs.length < 2) {
          return sendJson(res, 400, { error: '請提供至少 2 個有效的座標點' });
        }

        const route = await fetchOsrmRoute(pairs, { fetchImpl });
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': route.fallback ? 'no-store' : 'public, max-age=3600',
        });
        return res.end(JSON.stringify(route));
      }

      // --- POST /api/resolve-gmap ---
      if (method === 'POST' && pathname === '/api/resolve-gmap') {
        const body = await readJsonBody(req);
        try {
          const place = await parseGoogleMapsInput(body.input, { fetchImpl });
          return sendJson(res, 200, { place });
        } catch (err) {
          return sendJson(res, 400, { error: err.message || '無法解析 Google Maps 地點' });
        }
      }

      // --- POST /api/ai-optimize ---
      if (method === 'POST' && pathname === '/api/ai-optimize') {
        const body = await readJsonBody(req);
        let targetRoom = null;
        let targetItinerary = null;
        if (body?.roomId) {
          const rId = sanitizeRoomId(body.roomId);
          targetRoom = store.getOrCreateRoom(rId);
          targetItinerary = optimizeItinerary(targetRoom);
        } else if (body?.room && typeof body.room === 'object') {
          targetRoom = body.room;
          targetItinerary = optimizeItinerary(targetRoom);
        }

        if (!targetRoom) {
          return sendJson(res, 400, { error: '請提供有效的房間代碼 (roomId) 或行程資料' });
        }

        try {
          const result = await runAiOptimize(targetRoom, targetItinerary, {
            apiKey: geminiApiKey,
            model: geminiModel || undefined,
            fetchImpl,
          });
          return sendJson(res, 200, result);
        } catch (err) {
          return sendJson(res, err?.status || 502, {
            error: err?.message || 'AI 行程健檢失敗，請稍後再試',
            code: err?.code || 'AI_ERROR',
          });
        }
      }

      // --- Room APIs: /api/rooms/:roomId/... ---
      const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)(\/.*)?$/);
      if (roomMatch) {
        const roomId = sanitizeRoomId(roomMatch[1]);
        const subPath = roomMatch[2] || '';
        const room = store.getOrCreateRoom(roomId);

        // GET /api/rooms/:roomId
        if (method === 'GET' && (subPath === '' || subPath === '/')) {
          return sendJson(res, 200, buildRoomPayload(room));
        }

        // GET /api/rooms/:roomId/events (SSE)
        if (method === 'GET' && subPath === '/events') {
          const memberName = (url.searchParams.get('member') || '').trim().slice(0, 40);
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          });

          if (!roomClients.has(roomId)) {
            roomClients.set(roomId, new Set());
          }
          const pingTimer = setInterval(() => {
            try {
              res.write(': ping\n\n');
            } catch {
              // ignore
            }
          }, 25000);
          if (typeof pingTimer.unref === 'function') {
            pingTimer.unref();
          }

          const clientEntry = { res, memberName, pingTimer };
          roomClients.get(roomId).add(clientEntry);

          res.write(
            `event: connected\ndata: ${JSON.stringify({
              roomId,
              onlineMembers: getOnlineMembers(roomId),
            })}\n\n`
          );

          if (memberName) {
            broadcast(roomId, 'presence_updated', {
              onlineMembers: getOnlineMembers(roomId),
              joinedMember: memberName,
            });
          }

          req.on('close', () => {
            clearInterval(pingTimer);
            const set = roomClients.get(roomId);
            if (set) {
              set.delete(clientEntry);
              if (set.size === 0) {
                roomClients.delete(roomId);
              }
            }
            if (memberName) {
              broadcast(roomId, 'presence_updated', {
                onlineMembers: getOnlineMembers(roomId),
                leftMember: memberName,
              });
            }
          });
          return;
        }

        // POST /api/rooms/:roomId/members
        if (method === 'POST' && subPath === '/members') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim().slice(0, 40);
          if (!name) {
            return sendJson(res, 400, { error: '請輸入你的名字' });
          }

          const existingIdx = room.members.findIndex((m) => m.name === name);
          const color =
            String(body.color || '').trim() ||
            MEMBER_COLORS[room.members.length % MEMBER_COLORS.length];
          const emoji = String(body.emoji || '').trim() || '🧳';

          let member;
          if (existingIdx >= 0) {
            member = {
              ...room.members[existingIdx],
              color: body.color ? color : room.members[existingIdx].color,
              emoji: body.emoji ? emoji : room.members[existingIdx].emoji,
              lastSeenAt: new Date().toISOString(),
            };
            room.members[existingIdx] = member;
          } else {
            member = {
              id: crypto.randomUUID(),
              name,
              color,
              emoji,
              joinedAt: new Date().toISOString(),
              lastSeenAt: new Date().toISOString(),
            };
            room.members.push(member);
          }

          store.saveRoom(room);
          const payload = buildRoomPayload(room, {
            actor: name,
            action: existingIdx >= 0 ? 'member_active' : 'member_joined',
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, { member, ...payload });
        }

        // PATCH /api/rooms/:roomId/settings
        if (method === 'PATCH' && subPath === '/settings') {
          const body = await readJsonBody(req);
          if (typeof body.title === 'string' && body.title.trim()) {
            room.title = body.title.trim().slice(0, 80);
          }
          if (body.schedule && typeof body.schedule === 'object') {
            room.schedule = {
              ...room.schedule,
              ...Object.fromEntries(
                Object.entries(body.schedule).filter(([, v]) => Number.isFinite(Number(v)) || typeof v === 'string')
              ),
            };
          }
          if (body.hotel && Number.isFinite(Number(body.hotel.lat)) && Number.isFinite(Number(body.hotel.lng))) {
            room.hotel = {
              name: String(body.hotel.name || '已設定飯店').trim().slice(0, 120),
              lat: Number(body.hotel.lat),
              lng: Number(body.hotel.lng),
              googleMapsUrl:
                body.hotel.googleMapsUrl ||
                `https://www.google.com/maps/search/?api=1&query=${body.hotel.lat},${body.hotel.lng}`,
              isPlaceholder: Boolean(body.hotel.isPlaceholder),
            };
          }
          store.saveRoom(room);
          const payload = buildRoomPayload(room, {
            actor: body.updatedBy || '同伴',
            action: 'settings_updated',
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, payload);
        }

        // PUT /api/rooms/:roomId/hotel
        if (method === 'PUT' && subPath === '/hotel') {
          const body = await readJsonBody(req);
          const lat = Number(body.lat);
          const lng = Number(body.lng);
          const name = String(body.name || '').trim().slice(0, 120);
          if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
            return sendJson(res, 400, { error: '飯店名稱與有效經緯度為必填欄位' });
          }

          room.hotel = {
            name,
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            googleMapsUrl:
              body.googleMapsUrl ||
              `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
            isPlaceholder: false,
          };

          store.saveRoom(room);
          const payload = buildRoomPayload(room, {
            actor: body.updatedBy || '同伴',
            action: 'hotel_updated',
            placeName: name,
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, payload);
        }

        // POST /api/rooms/:roomId/places
        if (method === 'POST' && subPath === '/places') {
          const body = await readJsonBody(req);
          const name = String(body.name || '').trim().slice(0, 120);
          const lat = Number(body.lat);
          const lng = Number(body.lng);
          if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
            return sendJson(res, 400, { error: '地點名稱與有效座標為必填欄位' });
          }

          const addedBy = String(body.addedBy || '匿名旅伴').trim().slice(0, 40) || '匿名旅伴';
          // Auto-register member if they haven't called /members yet
          if (!room.members.some((m) => m.name === addedBy)) {
            room.members.push({
              id: crypto.randomUUID(),
              name: addedBy,
              color: MEMBER_COLORS[room.members.length % MEMBER_COLORS.length],
              emoji: '🧳',
              joinedAt: new Date().toISOString(),
            });
          }

          const pinnedDayRaw = body.pinnedDay === null || body.pinnedDay === '' || body.pinnedDay === undefined
            ? null
            : Number(body.pinnedDay);
          const pinnedDay = pinnedDayRaw >= 1 && pinnedDayRaw <= 5 ? pinnedDayRaw : null;

          const place = {
            id: crypto.randomUUID(),
            name,
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6)),
            durationMin: Math.max(15, Math.min(720, Number(body.durationMin) || 90)),
            timePref: ['any', 'morning', 'afternoon', 'evening'].includes(body.timePref)
              ? body.timePref
              : 'any',
            pinnedDay,
            addedBy,
            category: String(body.category || '景點').trim().slice(0, 24),
            notes: String(body.notes || '').trim().slice(0, 300),
            googleMapsUrl:
              body.googleMapsUrl ||
              `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
            votes: [],
            createdAt: new Date().toISOString(),
          };

          room.places.push(place);
          store.saveRoom(room);

          const payload = buildRoomPayload(room, {
            actor: addedBy,
            action: 'place_added',
            placeName: place.name,
            highlightPlaceId: place.id,
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 201, { place, ...payload });
        }

        // PATCH or DELETE /api/rooms/:roomId/places/:placeId
        const placeMatch = subPath.match(/^\/places\/([^/]+)$/);
        if (placeMatch) {
          const placeId = decodeURIComponent(placeMatch[1]);
          const idx = room.places.findIndex((p) => p.id === placeId);
          if (idx < 0) {
            return sendJson(res, 404, { error: '找不到此地點' });
          }

          if (method === 'PATCH') {
            const body = await readJsonBody(req);
            const prevPinnedDay = room.places[idx].pinnedDay || null;
            const place = { ...room.places[idx] };

            if (typeof body.name === 'string' && body.name.trim()) {
              place.name = body.name.trim().slice(0, 120);
            }
            if (body.durationMin !== undefined) {
              place.durationMin = Math.max(15, Math.min(720, Number(body.durationMin) || 90));
            }
            if (['any', 'morning', 'afternoon', 'evening'].includes(body.timePref)) {
              place.timePref = body.timePref;
            }
            if (body.pinnedDay !== undefined) {
              const pDay = body.pinnedDay === null || body.pinnedDay === '' ? null : Number(body.pinnedDay);
              place.pinnedDay = pDay >= 1 && pDay <= 5 ? pDay : null;
              if (place.pinnedDay !== prevPinnedDay) {
                prunePlaceFromDayOrders(room, placeId, place.pinnedDay);
              }
            }
            if (typeof body.notes === 'string') {
              place.notes = body.notes.trim().slice(0, 300);
            }
            if (typeof body.category === 'string' && body.category.trim()) {
              place.category = body.category.trim().slice(0, 24);
            }
            if (typeof body.toggleVoteBy === 'string' && body.toggleVoteBy.trim()) {
              const voter = body.toggleVoteBy.trim();
              const votes = Array.isArray(place.votes) ? [...place.votes] : [];
              const vIdx = votes.indexOf(voter);
              if (vIdx >= 0) {
                votes.splice(vIdx, 1);
              } else {
                votes.push(voter);
              }
              place.votes = votes;
            }

            room.places[idx] = place;
            store.saveRoom(room);

            const payload = buildRoomPayload(room, {
              actor: body.updatedBy || body.toggleVoteBy || '同伴',
              action: body.toggleVoteBy ? 'place_voted' : 'place_updated',
              placeName: place.name,
              highlightPlaceId: place.id,
            });
            broadcast(roomId, 'trip_updated', payload);
            return sendJson(res, 200, { place, ...payload });
          }

          if (method === 'DELETE') {
            const actor = (url.searchParams.get('actor') || '同伴').trim();
            const [removed] = room.places.splice(idx, 1);
            prunePlaceFromDayOrders(room, placeId);
            store.saveRoom(room);

            const payload = buildRoomPayload(room, {
              actor,
              action: 'place_removed',
              placeName: removed.name,
            });
            broadcast(roomId, 'trip_updated', payload);
            return sendJson(res, 200, payload);
          }
        }

        // PUT /api/rooms/:roomId/days/:day/order
        const dayOrderMatch = subPath.match(/^\/days\/(\d+)\/order$/);
        if (dayOrderMatch && method === 'PUT') {
          const dayNum = Number(dayOrderMatch[1]);
          if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 5) {
            return sendJson(res, 400, { error: '無效的天數（需為 Day 1 – Day 5）' });
          }

          const body = await readJsonBody(req);
          room.dayOrders = normalizeDayOrdersMap(room.dayOrders);
          const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';

          if (body.reset === true || body.orderedIds === null) {
            delete room.dayOrders[String(dayNum)];
            store.saveRoom(room);
            const payload = buildRoomPayload(room, {
              actor,
              action: 'day_order_reset',
              day: dayNum,
            });
            broadcast(roomId, 'trip_updated', payload);
            return sendJson(res, 200, payload);
          }

          const placeMap = new Map(room.places.map((p, idx) => [String(p.id), idx]));
          const rawIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
          const seen = new Set();
          const validIds = [];
          for (const rawId of rawIds) {
            const id = String(rawId ?? '').trim();
            if (id && placeMap.has(id) && !seen.has(id)) {
              seen.add(id);
              validIds.push(id);
            }
          }

          if (validIds.length === 0) {
            return sendJson(res, 400, { error: '請提供至少 1 個有效的景點 ID' });
          }

          for (const id of validIds) {
            const pIdx = placeMap.get(id);
            if (pIdx !== undefined) {
              room.places[pIdx] = { ...room.places[pIdx], pinnedDay: dayNum };
            }
            prunePlaceFromDayOrders(room, id, dayNum);
          }

          if (validIds.length >= 2) {
            room.dayOrders[String(dayNum)] = validIds;
          } else {
            delete room.dayOrders[String(dayNum)];
          }

          store.saveRoom(room);
          const payload = buildRoomPayload(room, {
            actor,
            action: 'day_reordered',
            day: dayNum,
            highlightPlaceId: body.highlightPlaceId || validIds[0],
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, payload);
        }

        // POST /api/rooms/:roomId/apply-ai-schedule
        if (method === 'POST' && subPath === '/apply-ai-schedule') {
          const body = await readJsonBody(req);
          if (!body?.optimized_schedule || typeof body.optimized_schedule !== 'object') {
            return sendJson(res, 400, { error: '請提供有效的 optimized_schedule 排序資料' });
          }

          const applied = applyAiScheduleToRoom(room, body.optimized_schedule, body.unscheduled);
          store.saveRoom(room);
          const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';
          const payload = buildRoomPayload(room, {
            actor,
            action: 'ai_applied',
            optimizedSchedule: applied.optimized_schedule,
            unscheduledIds: applied.unscheduled,
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, payload);
        }

        // POST /api/rooms/:roomId/reset-locks
        if (method === 'POST' && subPath === '/reset-locks') {
          const body = await readJsonBody(req);
          room.places = room.places.map((p) => ({ ...p, pinnedDay: null }));
          room.dayOrders = {};
          store.saveRoom(room);
          const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';
          const payload = buildRoomPayload(room, {
            actor,
            action: 'locks_reset',
          });
          broadcast(roomId, 'trip_updated', payload);
          return sendJson(res, 200, payload);
        }

        return sendJson(res, 404, { error: 'API 路徑不存在' });
      }

      // --- Static files ---
      if (method === 'GET' || method === 'HEAD') {
        return serveStaticFile(pathname, res);
      }

      res.writeHead(405);
      res.end('Method Not Allowed');
    } catch (err) {
      sendJson(res, 500, { error: err.message || '伺服器發生錯誤' });
    }
  });

  server.on('close', () => {
    for (const clients of roomClients.values()) {
      for (const client of clients) {
        clearInterval(client.pingTimer);
        try {
          client.res.end();
        } catch {
          // ignore
        }
      }
    }
    roomClients.clear();
  });

  return server;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMainModule) {
  const port = Number(process.env.PORT || 3456);
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => {
    const lanIps = getLanIPv4Addresses();
    console.log(`Tokyo Trip Planner running at:`);
    console.log(`  Local: http://localhost:${port}`);
    for (const ip of lanIps) {
      console.log(`  LAN:   http://${ip}:${port}`);
    }
  });
}
