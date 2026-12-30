import { DAY_META, DEFAULT_SCHEDULE, formatMinutes } from '../public/optimizer.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export const AI_OPTIMIZE_SYSTEM_PROMPT = `你是資深東京自由行行程健檢師與排程顧問。請根據提供的精簡行程 JSON（含日期、航班限制、住宿樞紐與各景點資訊），進行邏輯與語意判斷，輸出健檢建議（warnings）與建議重排順序（optimized_schedule）。

你必須逐項執行以下 6 項檢查與規劃：
1. **營業時間衝突**：檢查景點或商店是否可能太早抵達尚未開門（例如百貨/逛街區多為 10:00–11:00 後開門）、排到打烊後，或有常見公休日風險。
2. **地理折返跑**：檢查同一區域或鄰近景點是否被拆散到不同天，或當天順序造成明顯來回搭車折返；盡量將同區景點集中於同一天並順路排列。
3. **用餐時段合理性**：盡量將餐廳、拉麵、市場、咖啡廳或美食類景點安排於午餐（約 11:30–14:00）或晚餐（約 17:30–20:30）時段。
4. **重複性質景點偵測**：偵測性質高度重複的景點或同類型商店（例如不同天排了兩家同品牌電器行、兩座重複展望台），在 warnings 提出精簡或二選一建議；但請勿在 optimized_schedule 中刪除任何既有景點 id。
5. **分頭行動建議**：根據 added_by（加入的旅伴）與景點性質／偏好，當不同旅伴偏好明顯分歧或同一區域有不同逛街需求時，適時在 warnings 建議可「分頭行動」的時段與集合點。
6. **嚴格遵守硬限制**：
   - 若景點有 locked_day（1–5），**絕對不可**將該景點移至其他天。
   - Day 1 須在抵達成田機場入境並完成飯店 Check-in 後才開始排景點（適合傍晚/夜間與飯店周邊）。
   - Day 5 須在航班起飛前預留足夠時間前往成田機場，通常不排耗時景點。

輸出規則：
- warnings：繁體中文、條列式、簡短明確（每條 1–2 句，最多 10 條；若行程整體順暢也可給 1–2 條實用提醒）。
- optimized_schedule：物件鍵為 "1"、"2"、"3"、"4"、"5"，值為依照當天遊玩先後排列的景點 id 陣列；只能使用輸入 places 中的合法 id，每個 id 最多出現一次且不可遺漏既有景點。`;

export const AI_OPTIMIZE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    warnings: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    optimized_schedule: {
      type: 'OBJECT',
      properties: {
        '1': { type: 'ARRAY', items: { type: 'STRING' } },
        '2': { type: 'ARRAY', items: { type: 'STRING' } },
        '3': { type: 'ARRAY', items: { type: 'STRING' } },
        '4': { type: 'ARRAY', items: { type: 'STRING' } },
        '5': { type: 'ARRAY', items: { type: 'STRING' } },
      },
      required: ['1', '2', '3', '4', '5'],
    },
  },
  required: ['warnings', 'optimized_schedule'],
};

function createHttpError(message, status = 500, code = 'AI_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Build a minimal, token-efficient JSON payload for Gemini reasoning.
 */
export function buildCompactAiPayload(room = {}, itinerary = null) {
  const sc = { ...DEFAULT_SCHEDULE, ...(room.schedule || {}) };

  const slotById = new Map();
  for (const day of itinerary?.days || []) {
    for (const stop of day.stops || []) {
      const timeRange =
        stop.startMin !== undefined && stop.endMin !== undefined
          ? ` ${formatMinutes(stop.startMin)}-${formatMinutes(stop.endMin)}`
          : '';
      slotById.set(String(stop.id), `Day${day.day}${timeRange}`);
    }
  }

  const hotelLat = Number(room.hotel?.lat);
  const hotelLng = Number(room.hotel?.lng);
  const hotelCoords =
    Number.isFinite(hotelLat) && Number.isFinite(hotelLng)
      ? `${hotelLat.toFixed(4)},${hotelLng.toFixed(4)}`
      : '';

  const places = (Array.isArray(room.places) ? room.places : []).map((p) => {
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    const area =
      String(p.area || '').trim() ||
      (Number.isFinite(lat) && Number.isFinite(lng) ? `${lat.toFixed(4)},${lng.toFixed(4)}` : '');

    const compact = {
      id: String(p.id),
      name: String(p.name || '').trim(),
      area,
      category: String(p.category || '景點').trim(),
      duration: Math.max(15, Number(p.durationMin) || 90),
      added_by: String(p.addedBy || '旅伴').trim(),
      locked_day: p.pinnedDay >= 1 && p.pinnedDay <= 5 ? Number(p.pinnedDay) : null,
      time_preference: p.timePref || 'any',
      current_slot: slotById.get(String(p.id)) || 'unscheduled',
    };

    const openingHours = String(p.openingHours || p.opening_hours || '').trim();
    if (openingHours) {
      compact.opening_hours = openingHours;
    }

    const notes = String(p.notes || '').trim();
    if (notes) {
      compact.notes = notes.slice(0, 80);
    }

    return compact;
  });

  return {
    trip: {
      dates: `${DAY_META[0].fullDate} ~ ${DAY_META[DAY_META.length - 1].fullDate}`,
      days: DAY_META.map((d) => ({ day: d.day, date: `${d.date} (${d.weekday})` })),
      arrival: `Day 1 ${formatMinutes(sc.arrivalTimeMin)} 成田機場 NRT（入境+${sc.immigrationBufferMin}分、Check-in+${sc.checkInDurationMin}分）`,
      departure: `Day 5 ${formatMinutes(sc.departureTimeMin)} 成田機場 NRT（需提前${sc.airportBufferMin}分抵達）`,
      daily_hours: `${formatMinutes(sc.dayStartMin)}–${formatMinutes(sc.dayEndMin)}`,
      hotel: {
        name: String(room.hotel?.name || '').trim(),
        coords: hotelCoords,
      },
      members: (Array.isArray(room.members) ? room.members : [])
        .map((m) => String(m?.name || '').trim())
        .filter(Boolean),
    },
    places,
  };
}

function normalizeRawSchedule(rawSchedule) {
  const normalized = { '1': [], '2': [], '3': [], '4': [], '5': [] };
  if (!rawSchedule) return normalized;

  if (Array.isArray(rawSchedule)) {
    for (const entry of rawSchedule) {
      const d = Number(entry?.day);
      if (d >= 1 && d <= 5) {
        const ids = Array.isArray(entry.place_ids)
          ? entry.place_ids
          : Array.isArray(entry.ids)
            ? entry.ids
            : [];
        normalized[String(d)].push(...ids);
      }
    }
    return normalized;
  }

  if (typeof rawSchedule === 'object') {
    for (let d = 1; d <= 5; d += 1) {
      const key = String(d);
      const list = rawSchedule[key] ?? rawSchedule[d];
      if (Array.isArray(list)) {
        normalized[key] = list;
      }
    }
  }

  return normalized;
}

/**
 * Validate and sanitize Gemini structured output against room places.
 * - Filters out unknown/hallucinated IDs and duplicates across days.
 * - Hard-enforces locked_day (pinnedDay 1..5).
 */
export function sanitizeAiOptimizeResult(rawResult, room = {}) {
  const places = Array.isArray(room.places) ? room.places : [];
  const validIds = new Set(places.map((p) => String(p.id)));
  const lockedDayById = new Map();
  for (const p of places) {
    const pd = Number(p.pinnedDay);
    if (pd >= 1 && pd <= 5) {
      lockedDayById.set(String(p.id), pd);
    }
  }

  const rawByDay = normalizeRawSchedule(rawResult?.optimized_schedule);
  const schedule = { '1': [], '2': [], '3': [], '4': [], '5': [] };
  const seen = new Set();

  // Pass 1: Keep valid, unique IDs that obey locked_day
  for (let d = 1; d <= 5; d += 1) {
    const key = String(d);
    for (const rawId of rawByDay[key]) {
      const id = String(rawId ?? '').trim();
      if (!id || !validIds.has(id) || seen.has(id)) continue;
      if (lockedDayById.has(id) && lockedDayById.get(id) !== d) continue;
      seen.add(id);
      schedule[key].push(id);
    }
  }

  // Pass 2: Hard-enforce every locked_day place is present in its locked day
  for (const [id, lockedDay] of lockedDayById.entries()) {
    if (!seen.has(id)) {
      seen.add(id);
      schedule[String(lockedDay)].push(id);
    }
  }

  const warnings = Array.isArray(rawResult?.warnings)
    ? rawResult.warnings
        .map((w) => String(w ?? '').trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  return {
    warnings,
    optimized_schedule: schedule,
  };
}

function extractResponseText(geminiJson) {
  const parts = geminiJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';

  // Gemini 2.5 Flash can return thought parts before the actual JSON output part
  const nonThoughtTexts = parts
    .filter((p) => !p?.thought && typeof p?.text === 'string')
    .map((p) => p.text);

  if (nonThoughtTexts.length > 0) {
    return nonThoughtTexts.join('').trim();
  }

  return parts
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
}

/**
 * Call Gemini Flash with Structured Outputs to audit and suggest a smart reorder.
 */
export async function runAiOptimize(
  room,
  itinerary,
  { apiKey, model = DEFAULT_GEMINI_MODEL, fetchImpl = globalThis.fetch } = {}
) {
  const trimmedKey = String(apiKey || '').trim();
  if (!trimmedKey) {
    throw createHttpError(
      '尚未設定 GEMINI_API_KEY，請先在 Cloudflare Workers secrets 設定環境變數後再試。',
      503,
      'MISSING_API_KEY'
    );
  }

  const places = Array.isArray(room?.places) ? room.places : [];
  if (places.length === 0) {
    throw createHttpError('請先加入至少 1 個景點再進行 AI 行程健檢', 400, 'EMPTY_PLACES');
  }

  if (typeof fetchImpl !== 'function') {
    throw createHttpError('目前環境不支援 HTTP 請求呼叫 Gemini API', 503, 'NO_FETCH');
  }

  const payload = buildCompactAiPayload(room, itinerary);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': trimmedKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: AI_OPTIMIZE_SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: 'user',
            parts: [{ text: JSON.stringify(payload) }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
          responseSchema: AI_OPTIMIZE_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingBudget: 1024,
          },
        },
      }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    throw createHttpError(
      `連線 Gemini API 失敗或逾時：${err?.message || '請稍後再試'}`,
      502,
      'GEMINI_NETWORK_ERROR'
    );
  }

  if (!response?.ok) {
    let detail = '';
    try {
      const errJson = await response.json();
      detail = errJson?.error?.message || '';
    } catch {
      detail = '';
    }
    throw createHttpError(
      `Gemini API 回傳錯誤 (${response?.status || 'unknown'})${detail ? `：${detail}` : ''}`,
      502,
      'GEMINI_API_ERROR'
    );
  }

  const geminiJson = await response.json();
  const rawText = extractResponseText(geminiJson);
  if (!rawText) {
    throw createHttpError('Gemini API 未回傳有效內容，請稍後再試', 502, 'GEMINI_EMPTY_RESPONSE');
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw createHttpError('Gemini API 回傳格式非有效 JSON，請稍後再試', 502, 'GEMINI_INVALID_JSON');
  }

  const sanitized = sanitizeAiOptimizeResult(parsed, room);
  const usageMeta = geminiJson?.usageMetadata;
  const usage = usageMeta
    ? {
        promptTokenCount: Number(usageMeta.promptTokenCount || 0),
        candidatesTokenCount: Number(usageMeta.candidatesTokenCount || 0),
        thoughtsTokenCount: Number(usageMeta.thoughtsTokenCount || 0),
        totalTokenCount: Number(usageMeta.totalTokenCount || 0),
      }
    : null;

  return {
    model,
    warnings: sanitized.warnings,
    optimized_schedule: sanitized.optimized_schedule,
    usage,
  };
}

/**
 * Apply a sanitized AI schedule to a room object in place:
 * updates pinnedDay for scheduled stops, rebuilds dayOrders, and preserves unmentioned unpinned stops.
 */
export function applyAiScheduleToRoom(room, optimizedSchedule) {
  const { optimized_schedule: schedule } = sanitizeAiOptimizeResult(
    { warnings: [], optimized_schedule: optimizedSchedule },
    room
  );

  const assignedDayById = new Map();
  for (let d = 1; d <= 5; d += 1) {
    for (const id of schedule[String(d)]) {
      assignedDayById.set(String(id), d);
    }
  }

  room.places = (Array.isArray(room.places) ? room.places : []).map((place) => {
    const id = String(place.id);
    if (assignedDayById.has(id)) {
      return { ...place, pinnedDay: assignedDayById.get(id) };
    }
    return place;
  });

  const nextDayOrders = {};
  for (let d = 1; d <= 5; d += 1) {
    const key = String(d);
    if (schedule[key].length >= 2) {
      nextDayOrders[key] = [...schedule[key]];
    }
  }
  room.dayOrders = nextDayOrders;

  return schedule;
}
