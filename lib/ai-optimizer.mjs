import {
  DAY_META,
  DEFAULT_HOTEL,
  DEFAULT_SCHEDULE,
  buildDayWindows,
  estimateTravel,
  formatMinutes,
} from '../public/optimizer.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const AI_OPTIMIZE_SYSTEM_PROMPT = `你是資深東京自由行行程健檢師與排程顧問。請根據提供的精簡行程 JSON（含日期、航班限制、每日可用時段 day_windows、住宿樞紐與各景點資訊），進行邏輯與語意判斷，輸出健檢建議（warnings）、建議重排順序（optimized_schedule）與備選溢出清單（unscheduled）。

你必須逐項執行以下 6 項檢查與規劃：
1. **營業時間衝突**：檢查景點或商店是否可能太早抵達尚未開門（例如百貨/逛街區多為 10:00–11:00 後開門）、排到打烊後，或有常見公休日風險。
2. **地理折返跑**：檢查同一區域或鄰近景點是否被拆散到不同天，或當天順序造成明顯來回搭車折返；盡量將同區景點集中於同一天並順路排列。
3. **用餐時段合理性**：盡量將餐廳、拉麵、市場、咖啡廳或美食類景點安排於午餐（約 11:30–14:00）或晚餐（約 17:30–20:30）時段。
4. **重複性質景點偵測**：偵測性質高度重複的景點或同類型商店（例如不同天排了兩家同品牌電器行、兩座重複展望台、重複酒吧），在 warnings 提出精簡建議，並可將重複的未鎖定景點移入 unscheduled。
5. **分頭行動建議**：根據 added_by（加入的旅伴）與景點性質／偏好，當不同旅伴偏好明顯分歧或同一區域有不同逛街需求時，適時在 warnings 建議可「分頭行動」的時段與集合點。
6. **嚴格遵守硬限制與每日容量（非常重要！）**：
   - 若景點有 locked_day（1–5），**絕對不可**將該景點移至其他天或移入 unscheduled。
   - **Day 5 機場返程硬限制**：請查看 day_windows.day5；只要 Day 5 為返程無空檔（例如 12:10 起飛、需 09:40 抵達成田），\`optimized_schedule["5"]\` **必須為空陣列 \`[]\`**（除非該景點本身明確設有 \`locked_day: 5\`），**嚴禁**把溢出的未鎖定景點塞進 Day 5！
   - **Day 1 僅晚間可用**：須在抵達成田機場入境並完成飯店 Check-in 後才開始排景點（建議最多 1–2 個飯店周邊或夜間景點）。
   - **Day 2–4 每日容量**：依 daily_hours（約 09:00–21:30），每天合理容量約 4–6 個景點（不含交通過長或超時）。
   - **超過容量請放入 unscheduled**：若總景點數超過 Day 1 晚間 + Day 2–4 可容納時間，**請將超出容量或性質重複的未鎖定景點 id 放入 \`unscheduled\`（備選清單）**，並在 warnings 說明原因；不可塞進 Day 5 或排到半夜。

輸出規則：
- warnings：繁體中文、條列式、簡短明確（每條 1–2 句，最多 10 條；若行程整體順暢也可給 1–2 條實用提醒）。
- optimized_schedule：物件鍵為 "1"、"2"、"3"、"4"、"5"，值為依照當天遊玩先後排列的合法景點 id 陣列。
- unscheduled：存放因時間已滿或性質重複而建議暫放備選清單的未鎖定景點 id 陣列。每個合法景點 id 在 optimized_schedule 與 unscheduled 合計最多出現一次。`;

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
    unscheduled: {
      type: 'ARRAY',
      description: '因 5 天時間已滿或與其他景點重複，建議暫存於備選清單的未鎖定景點 id',
      items: { type: 'STRING' },
    },
  },
  required: ['warnings', 'optimized_schedule', 'unscheduled'],
};

function createHttpError(message, status = 500, code = 'AI_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function getValidHotel(room) {
  const lat = Number(room?.hotel?.lat);
  const lng = Number(room?.hotel?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return { ...room.hotel, lat, lng };
  }
  return DEFAULT_HOTEL;
}

/**
 * Build a minimal, token-efficient JSON payload for Gemini reasoning.
 */
export function buildCompactAiPayload(room = {}, itinerary = null) {
  const sc = { ...DEFAULT_SCHEDULE, ...(room.schedule || {}) };
  const hotel = getValidHotel(room);
  const ctx = buildDayWindows(hotel, sc);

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

  const hotelCoords = `${hotel.lat.toFixed(4)},${hotel.lng.toFixed(4)}`;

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

  const day1Hours = Math.max(0, (ctx.windows[1].endMin - ctx.windows[1].startMin) / 60);
  const dayWindows = {
    day1: ctx.windows[1].autoAllowed
      ? `${formatMinutes(ctx.windows[1].startMin)}–${formatMinutes(ctx.windows[1].endMin)}（僅晚間約 ${Math.round(day1Hours * 10) / 10} 小時，建議最多 1–2 個鄰近點）`
      : '無空檔',
    day2_to_4: `${formatMinutes(sc.dayStartMin)}–${formatMinutes(sc.dayEndMin)}（每日約 4–6 個點）`,
    day5: ctx.windows[5].autoAllowed
      ? `${formatMinutes(ctx.windows[5].startMin)}–${formatMinutes(ctx.windows[5].endMin)}`
      : `無景點空檔（最晚 ${formatMinutes(ctx.latestLeaveHotelMin)} 需退房往成田機場，嚴禁排入非鎖定景點！）`,
  };

  return {
    trip: {
      dates: `${DAY_META[0].fullDate} ~ ${DAY_META[DAY_META.length - 1].fullDate}`,
      days: DAY_META.map((d) => ({ day: d.day, date: `${d.date} (${d.weekday})` })),
      arrival: `Day 1 ${formatMinutes(sc.arrivalTimeMin)} 成田機場 NRT（入境+${sc.immigrationBufferMin}分、Check-in+${sc.checkInDurationMin}分）`,
      departure: `Day 5 ${formatMinutes(sc.departureTimeMin)} 成田機場 NRT（需提前${sc.airportBufferMin}分抵達）`,
      daily_hours: `${formatMinutes(sc.dayStartMin)}–${formatMinutes(sc.dayEndMin)}`,
      day_windows: dayWindows,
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
 * Validate and sanitize Gemini structured output against room places and real trip time windows.
 * - Filters out unknown/hallucinated IDs and duplicates across days.
 * - Hard-enforces locked_day (pinnedDay 1..5).
 * - Blocks non-locked stops from Day 5 when Day 5 has no sightseeing window.
 * - Moves excess unpinned stops exceeding Day 1–4 window (+45m grace) into `unscheduled`.
 */
export function sanitizeAiOptimizeResult(rawResult, room = {}) {
  const places = Array.isArray(room.places) ? room.places : [];
  const hotel = getValidHotel(room);
  const sc = { ...DEFAULT_SCHEDULE, ...(room.schedule || {}) };
  const ctx = buildDayWindows(hotel, sc);

  const placeById = new Map();
  const validIds = new Set();
  const lockedDayById = new Map();
  for (const p of places) {
    const id = String(p.id);
    placeById.set(id, p);
    validIds.add(id);
    const pd = Number(p.pinnedDay);
    if (pd >= 1 && pd <= 5) {
      lockedDayById.set(id, pd);
    }
  }

  const rawByDay = normalizeRawSchedule(rawResult?.optimized_schedule);
  const schedule = { '1': [], '2': [], '3': [], '4': [], '5': [] };
  const seen = new Set();
  const overflowIds = [];
  let removedFromDay5Count = 0;

  // Pass 1: Keep valid, unique IDs that obey locked_day and Day 5 airport guard
  for (let d = 1; d <= 5; d += 1) {
    const key = String(d);
    for (const rawId of rawByDay[key]) {
      const id = String(rawId ?? '').trim();
      if (!id || !validIds.has(id) || seen.has(id)) continue;
      if (lockedDayById.has(id) && lockedDayById.get(id) !== d) continue;

      if (d === 5 && !ctx.windows[5].autoAllowed && lockedDayById.get(id) !== 5) {
        removedFromDay5Count += 1;
        seen.add(id);
        overflowIds.push(id);
        continue;
      }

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

  // Pass 3: Hard Day 1–4 overtime overflow guard (45-min evening grace)
  const GRACE_MIN = 45;
  for (let d = 1; d <= 4; d += 1) {
    const key = String(d);
    const win = ctx.windows[d];
    const kept = [];
    let currLoc = hotel;
    let currTime = win.startMin;

    for (const id of schedule[key]) {
      const p = placeById.get(id);
      if (!p) continue;
      const lat = Number(p.lat);
      const lng = Number(p.lng);
      const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
      const stopLoc = hasCoords ? { lat, lng } : hotel;
      const dur = Math.max(15, Number(p.durationMin) || 90);
      const leg = hasCoords ? estimateTravel(currLoc, stopLoc) : { minutes: 0 };
      const backLeg = hasCoords ? estimateTravel(stopLoc, hotel) : { minutes: 0 };
      const depart = currTime + leg.minutes + dur;

      if (lockedDayById.get(id) === d) {
        kept.push(id);
        currLoc = stopLoc;
        currTime = depart;
        continue;
      }

      if (depart + backLeg.minutes > win.endMin + GRACE_MIN) {
        overflowIds.push(id);
      } else {
        kept.push(id);
        currLoc = stopLoc;
        currTime = depart;
      }
    }

    schedule[key] = kept;
  }

  // Build complete, deduplicated unscheduled list
  const scheduledSet = new Set();
  for (let d = 1; d <= 5; d += 1) {
    for (const id of schedule[String(d)]) {
      scheduledSet.add(id);
    }
  }

  const unscheduled = [];
  const unscheduledSeen = new Set();
  const pushUnscheduled = (rawId) => {
    const id = String(rawId ?? '').trim();
    if (!id || !validIds.has(id) || scheduledSet.has(id) || unscheduledSeen.has(id)) return;
    if (lockedDayById.has(id)) return;
    unscheduledSeen.add(id);
    unscheduled.push(id);
  };

  if (Array.isArray(rawResult?.unscheduled)) {
    for (const rawId of rawResult.unscheduled) {
      pushUnscheduled(rawId);
    }
  }
  for (const id of overflowIds) {
    pushUnscheduled(id);
  }
  for (const p of places) {
    pushUnscheduled(p.id);
  }

  const warnings = Array.isArray(rawResult?.warnings)
    ? rawResult.warnings
        .map((w) => String(w ?? '').trim())
        .filter(Boolean)
        .slice(0, 12)
    : [];

  if (removedFromDay5Count > 0) {
    warnings.unshift(
      `已自動保護 Day 5 返程日（${formatMinutes(sc.departureTimeMin)} 起飛）：將 ${removedFromDay5Count} 個未鎖定景點自 Day 5 移至備選清單，避免趕不上機場。`
    );
  }

  return {
    warnings: warnings.slice(0, 12),
    optimized_schedule: schedule,
    unscheduled,
  };
}

function extractResponseText(geminiJson) {
  const parts = geminiJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return '';

  // Gemini Flash models can return thought parts before the actual JSON output part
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
          responseMimeType: 'application/json',
          responseSchema: AI_OPTIMIZE_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: 'LOW',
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
    unscheduled: sanitized.unscheduled,
    usage,
  };
}

/**
 * Apply a sanitized AI schedule to a room object in place:
 * - Pins scheduled stops to their assigned day and rebuilds dayOrders.
 * - Unpins unscheduled/overflow stops (pinnedDay = null) so they never stick to Day 5.
 */
export function applyAiScheduleToRoom(room, optimizedSchedule, unscheduledInput = []) {
  const { optimized_schedule: schedule, unscheduled } = sanitizeAiOptimizeResult(
    {
      warnings: [],
      optimized_schedule: optimizedSchedule,
      unscheduled: unscheduledInput,
    },
    room
  );

  const assignedDayById = new Map();
  for (let d = 1; d <= 5; d += 1) {
    for (const id of schedule[String(d)]) {
      assignedDayById.set(String(id), d);
    }
  }
  const unscheduledSet = new Set(unscheduled.map(String));

  room.places = (Array.isArray(room.places) ? room.places : []).map((place) => {
    const id = String(place.id);
    if (assignedDayById.has(id)) {
      return { ...place, pinnedDay: assignedDayById.get(id) };
    }
    if (unscheduledSet.has(id)) {
      return { ...place, pinnedDay: null };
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

  return {
    optimized_schedule: schedule,
    unscheduled,
  };
}
