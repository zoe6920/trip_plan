import { DurableObject } from 'cloudflare:workers';
import {
  fetchOsrmRoute,
  reverseGeocodeFree,
  searchFreePlaces,
} from '../lib/free-map-apis.mjs';
import { parseGoogleMapsInput } from '../lib/gmap-parser.mjs';
import {
  applyAiScheduleToRoom,
  runAiOptimize,
} from '../lib/ai-optimizer.mjs';
import {
  DEFAULT_HOTEL,
  DEFAULT_SCHEDULE,
  optimizeItinerary,
} from '../public/optimizer.js';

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

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function readJsonBody(request) {
  const text = (await request.text()).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('JSON 格式無效');
  }
}

export class TripRoomDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        )
      `);
    });
  }

  _getOrCreateRoom(rawRoomId) {
    const roomId = sanitizeRoomId(rawRoomId);
    const rows = this.ctx.storage.sql
      .exec('SELECT data FROM room_state WHERE id = ?', roomId)
      .toArray();

    if (rows.length > 0) {
      try {
        const parsed = JSON.parse(rows[0].data);
        return {
          ...createDefaultRoom(roomId),
          ...parsed,
          hotel: { ...DEFAULT_HOTEL, ...(parsed.hotel || {}) },
          schedule: { ...DEFAULT_SCHEDULE, ...(parsed.schedule || {}) },
          members: Array.isArray(parsed.members) ? parsed.members : [],
          places: Array.isArray(parsed.places) ? parsed.places : [],
          dayOrders: normalizeDayOrdersMap(parsed.dayOrders),
        };
      } catch {
        // Fall through to recreate default room if corrupted
      }
    }

    const room = createDefaultRoom(roomId);
    this._saveRoom(room);
    return room;
  }

  _saveRoom(room) {
    room.updatedAt = new Date().toISOString();
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO room_state (id, data) VALUES (?, ?)',
      room.id,
      JSON.stringify(room)
    );
    return room;
  }

  _getOnlineMembers(excludeWs = null) {
    const names = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      try {
        const meta = ws.deserializeAttachment();
        if (meta?.memberName) names.add(meta.memberName);
      } catch {
        // ignore unattached or closed WebSocket
      }
    }
    return [...names];
  }

  _broadcast(eventName, data, excludeWs = null) {
    const payload = JSON.stringify({ event: eventName, data });
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === excludeWs) continue;
      try {
        ws.send(payload);
      } catch {
        // ignore broken WebSocket
      }
    }
  }

  _buildRoomPayload(room, extra = {}) {
    return {
      room,
      itinerary: optimizeItinerary(room),
      onlineMembers: this._getOnlineMembers(),
      ...extra,
    };
  }

  async getRoom(roomId) {
    const room = this._getOrCreateRoom(roomId);
    return { status: 200, body: this._buildRoomPayload(room) };
  }

  async joinMember(roomId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) {
      return { status: 400, body: { error: '請輸入你的名字' } };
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

    this._saveRoom(room);
    const payload = this._buildRoomPayload(room, {
      actor: name,
      action: existingIdx >= 0 ? 'member_active' : 'member_joined',
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: { member, ...payload } };
  }

  async updateSettings(roomId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    if (typeof body.title === 'string' && body.title.trim()) {
      room.title = body.title.trim().slice(0, 80);
    }
    if (body.schedule && typeof body.schedule === 'object') {
      room.schedule = {
        ...room.schedule,
        ...Object.fromEntries(
          Object.entries(body.schedule).filter(
            ([, v]) => Number.isFinite(Number(v)) || typeof v === 'string'
          )
        ),
      };
    }
    if (
      body.hotel &&
      Number.isFinite(Number(body.hotel.lat)) &&
      Number.isFinite(Number(body.hotel.lng))
    ) {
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

    this._saveRoom(room);
    const payload = this._buildRoomPayload(room, {
      actor: body.updatedBy || '同伴',
      action: 'settings_updated',
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async updateHotel(roomId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const name = String(body.name || '').trim().slice(0, 120);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { status: 400, body: { error: '飯店名稱與有效經緯度為必填欄位' } };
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

    this._saveRoom(room);
    const payload = this._buildRoomPayload(room, {
      actor: body.updatedBy || '同伴',
      action: 'hotel_updated',
      placeName: name,
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async addPlace(roomId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    const name = String(body.name || '').trim().slice(0, 120);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { status: 400, body: { error: '地點名稱與有效座標為必填欄位' } };
    }

    const addedBy = String(body.addedBy || '匿名旅伴').trim().slice(0, 40) || '匿名旅伴';
    if (!room.members.some((m) => m.name === addedBy)) {
      room.members.push({
        id: crypto.randomUUID(),
        name: addedBy,
        color: MEMBER_COLORS[room.members.length % MEMBER_COLORS.length],
        emoji: '🧳',
        joinedAt: new Date().toISOString(),
      });
    }

    const pinnedDayRaw =
      body.pinnedDay === null || body.pinnedDay === '' || body.pinnedDay === undefined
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
    this._saveRoom(room);

    const payload = this._buildRoomPayload(room, {
      actor: addedBy,
      action: 'place_added',
      placeName: place.name,
      highlightPlaceId: place.id,
    });
    this._broadcast('trip_updated', payload);
    return { status: 201, body: { place, ...payload } };
  }

  async updatePlace(roomId, placeId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    const idx = room.places.findIndex((p) => p.id === placeId);
    if (idx < 0) {
      return { status: 404, body: { error: '找不到此地點' } };
    }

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
    this._saveRoom(room);

    const payload = this._buildRoomPayload(room, {
      actor: body.updatedBy || body.toggleVoteBy || '同伴',
      action: body.toggleVoteBy ? 'place_voted' : 'place_updated',
      placeName: place.name,
      highlightPlaceId: place.id,
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: { place, ...payload } };
  }

  async deletePlace(roomId, placeId, actor = '同伴') {
    const room = this._getOrCreateRoom(roomId);
    const idx = room.places.findIndex((p) => p.id === placeId);
    if (idx < 0) {
      return { status: 404, body: { error: '找不到此地點' } };
    }

    const [removed] = room.places.splice(idx, 1);
    prunePlaceFromDayOrders(room, placeId);
    this._saveRoom(room);

    const payload = this._buildRoomPayload(room, {
      actor: String(actor || '同伴').trim(),
      action: 'place_removed',
      placeName: removed.name,
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async reorderDay(roomId, dayNumRaw, body = {}) {
    const dayNum = Number(dayNumRaw);
    if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 5) {
      return { status: 400, body: { error: '無效的天數（需為 Day 1 – Day 5）' } };
    }

    const room = this._getOrCreateRoom(roomId);
    room.dayOrders = normalizeDayOrdersMap(room.dayOrders);
    const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';

    if (body.reset === true || body.orderedIds === null) {
      delete room.dayOrders[String(dayNum)];
      this._saveRoom(room);
      const payload = this._buildRoomPayload(room, {
        actor,
        action: 'day_order_reset',
        day: dayNum,
      });
      this._broadcast('trip_updated', payload);
      return { status: 200, body: payload };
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
      return { status: 400, body: { error: '請提供至少 1 個有效的景點 ID' } };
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

    this._saveRoom(room);
    const payload = this._buildRoomPayload(room, {
      actor,
      action: 'day_reordered',
      day: dayNum,
      highlightPlaceId: body.highlightPlaceId || validIds[0],
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async applyAiSchedule(roomId, body = {}) {
    if (!body?.optimized_schedule || typeof body.optimized_schedule !== 'object') {
      return { status: 400, body: { error: '請提供有效的 optimized_schedule 排序資料' } };
    }

    const room = this._getOrCreateRoom(roomId);
    const applied = applyAiScheduleToRoom(room, body.optimized_schedule, body.unscheduled);
    this._saveRoom(room);

    const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';
    const payload = this._buildRoomPayload(room, {
      actor,
      action: 'ai_applied',
      optimizedSchedule: applied.optimized_schedule,
      unscheduledIds: applied.unscheduled,
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async resetAllLocks(roomId, body = {}) {
    const room = this._getOrCreateRoom(roomId);
    room.places = room.places.map((p) => ({ ...p, pinnedDay: null }));
    room.dayOrders = {};
    this._saveRoom(room);

    const actor = String(body.updatedBy || '同伴').trim().slice(0, 40) || '同伴';
    const payload = this._buildRoomPayload(room, {
      actor,
      action: 'locks_reset',
    });
    this._broadcast('trip_updated', payload);
    return { status: 200, body: payload };
  }

  async fetch(request) {
    const upgradeHeader = request.headers.get('Upgrade');
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== 'websocket') {
      return new Response('Expected Upgrade: websocket', { status: 426 });
    }

    const url = new URL(request.url);
    const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    const roomId = sanitizeRoomId(roomMatch?.[1] || 'tokyo-0226');
    const memberName = (url.searchParams.get('member') || '').trim().slice(0, 40);

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ memberName, roomId });

    const onlineMembers = this._getOnlineMembers();
    server.send(
      JSON.stringify({
        event: 'connected',
        data: { roomId, onlineMembers },
      })
    );

    if (memberName) {
      this._broadcast(
        'presence_updated',
        { onlineMembers, joinedMember: memberName },
        server
      );
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (message === 'ping') {
      try {
        ws.send('pong');
      } catch {
        // ignore
      }
    }
  }

  async webSocketClose(ws) {
    this._handleSocketLeave(ws);
  }

  async webSocketError(ws) {
    this._handleSocketLeave(ws);
  }

  _handleSocketLeave(ws) {
    let meta = null;
    try {
      meta = ws.deserializeAttachment();
    } catch {
      meta = null;
    }
    if (meta?.memberName) {
      this._broadcast(
        'presence_updated',
        {
          onlineMembers: this._getOnlineMembers(ws),
          leftMember: meta.memberName,
        },
        ws
      );
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const method = request.method;

    try {
      // --- GET /api/info ---
      if (method === 'GET' && pathname === '/api/info') {
        return jsonResponse({
          mode: 'cloudflare-workers',
          realtime: 'ws',
          lanUrls: [],
        });
      }

      // --- GET /api/search ---
      if (method === 'GET' && pathname === '/api/search') {
        const q = (url.searchParams.get('q') || '').trim();
        const category = (url.searchParams.get('category') || '').trim();
        const results = await searchFreePlaces(q, {
          category,
          fetchImpl: globalThis.fetch.bind(globalThis),
        });
        return jsonResponse({ results });
      }

      // --- GET /api/reverse ---
      if (method === 'GET' && pathname === '/api/reverse') {
        const latRaw = url.searchParams.get('lat');
        const lngRaw = url.searchParams.get('lng');
        const lat = latRaw === null || latRaw === '' ? NaN : Number(latRaw);
        const lng = lngRaw === null || lngRaw === '' ? NaN : Number(lngRaw);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return jsonResponse({ error: '請提供有效的經緯度 (lat, lng)' }, 400);
        }
        const place = await reverseGeocodeFree(lat, lng, {
          fetchImpl: globalThis.fetch.bind(globalThis),
        });
        return jsonResponse({ place });
      }

      // --- GET /api/route ---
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
          return jsonResponse({ error: '請提供至少 2 個有效的座標點' }, 400);
        }

        const route = await fetchOsrmRoute(pairs, {
          fetchImpl: globalThis.fetch.bind(globalThis),
        });
        return new Response(JSON.stringify(route), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': route.fallback ? 'no-store' : 'public, max-age=3600',
          },
        });
      }

      // --- POST /api/resolve-gmap ---
      if (method === 'POST' && pathname === '/api/resolve-gmap') {
        let body;
        try {
          body = await readJsonBody(request);
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }
        try {
          const place = await parseGoogleMapsInput(body.input, {
            fetchImpl: globalThis.fetch.bind(globalThis),
          });
          return jsonResponse({ place });
        } catch (err) {
          return jsonResponse({ error: err.message || '無法解析 Google Maps 地點' }, 400);
        }
      }

      // --- POST /api/ai-optimize ---
      if (method === 'POST' && pathname === '/api/ai-optimize') {
        let body;
        try {
          body = await readJsonBody(request);
        } catch (err) {
          return jsonResponse({ error: err.message }, 400);
        }

        let targetRoom = null;
        let targetItinerary = null;
        if (body?.roomId) {
          const roomId = sanitizeRoomId(body.roomId);
          const stub = env.TRIP_ROOMS.getByName(roomId);
          const res = await stub.getRoom(roomId);
          targetRoom = res.body?.room || null;
          targetItinerary = res.body?.itinerary || null;
        } else if (body?.room && typeof body.room === 'object') {
          targetRoom = body.room;
          targetItinerary = optimizeItinerary(targetRoom);
        }

        if (!targetRoom) {
          return jsonResponse({ error: '請提供有效的房間代碼 (roomId) 或行程資料' }, 400);
        }

        try {
          const result = await runAiOptimize(targetRoom, targetItinerary, {
            apiKey: env.GEMINI_API_KEY,
            model: env.GEMINI_MODEL || undefined,
            fetchImpl: globalThis.fetch.bind(globalThis),
          });
          return jsonResponse(result, 200);
        } catch (err) {
          return jsonResponse(
            {
              error: err?.message || 'AI 行程健檢失敗，請稍後再試',
              code: err?.code || 'AI_ERROR',
            },
            err?.status || 502
          );
        }
      }

      // --- Room APIs: /api/rooms/:roomId/... ---
      const roomMatch = pathname.match(/^\/api\/rooms\/([^/]+)(\/.*)?$/);
      if (roomMatch) {
        const roomId = sanitizeRoomId(roomMatch[1]);
        const subPath = roomMatch[2] || '';
        const stub = env.TRIP_ROOMS.getByName(roomId);

        if (method === 'GET' && subPath === '/ws') {
          return stub.fetch(request);
        }

        if (method === 'GET' && (subPath === '' || subPath === '/')) {
          const res = await stub.getRoom(roomId);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'POST' && subPath === '/members') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.joinMember(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'PATCH' && subPath === '/settings') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.updateSettings(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'PUT' && subPath === '/hotel') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.updateHotel(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'POST' && subPath === '/places') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.addPlace(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        const dayOrderMatch = subPath.match(/^\/days\/(\d+)\/order$/);
        if (dayOrderMatch && method === 'PUT') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.reorderDay(roomId, Number(dayOrderMatch[1]), body);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'POST' && subPath === '/apply-ai-schedule') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.applyAiSchedule(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        if (method === 'POST' && subPath === '/reset-locks') {
          let body;
          try {
            body = await readJsonBody(request);
          } catch (err) {
            return jsonResponse({ error: err.message }, 400);
          }
          const res = await stub.resetAllLocks(roomId, body);
          return jsonResponse(res.body, res.status);
        }

        const placeMatch = subPath.match(/^\/places\/([^/]+)$/);
        if (placeMatch) {
          let placeId;
          try {
            placeId = decodeURIComponent(placeMatch[1]);
          } catch {
            placeId = placeMatch[1];
          }

          if (method === 'PATCH') {
            let body;
            try {
              body = await readJsonBody(request);
            } catch (err) {
              return jsonResponse({ error: err.message }, 400);
            }
            const res = await stub.updatePlace(roomId, placeId, body);
            return jsonResponse(res.body, res.status);
          }

          if (method === 'DELETE') {
            const actor = (url.searchParams.get('actor') || '同伴').trim();
            const res = await stub.deletePlace(roomId, placeId, actor);
            return jsonResponse(res.body, res.status);
          }
        }

        return jsonResponse({ error: 'API 路徑不存在' }, 404);
      }

      return new Response('Not Found', { status: 404 });
    } catch (err) {
      return jsonResponse({ error: err?.message || '伺服器發生錯誤' }, 500);
    }
  },
};
