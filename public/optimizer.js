/**
 * Pure ES module for Tokyo trip multi-day route optimization.
 * Shared cleanly by both Node.js backend (server.mjs) and browser frontend (app.js).
 */

export const NARITA_AIRPORT = {
  name: '成田國際機場 (NRT)',
  lat: 35.772,
  lng: 140.3929,
};

export const DEFAULT_HOTEL = {
  name: '上野車站周邊飯店區（預設樞紐，請設定實際 Check-in 飯店）',
  lat: 35.713768,
  lng: 139.777254,
  isPlaceholder: true,
  googleMapsUrl: 'https://www.google.com/maps/search/?api=1&query=35.713768,139.777254',
};

export const DEFAULT_SCHEDULE = {
  arrivalDate: '2027-02-26',
  arrivalTimeMin: 16 * 60 + 20, // 16:20 (980)
  immigrationBufferMin: 75,     // 入境審查 + 行李提領 + 買票進站
  checkInDurationMin: 30,       // 抵達飯店 Check-in 放行李
  departureDate: '2027-03-02',
  departureTimeMin: 12 * 60 + 10, // 12:10 (730)
  airportBufferMin: 150,          // 起飛前 2.5 小時抵達成田 (09:40)
  checkoutDurationMin: 15,        // 退房手續
  day1EndMin: 22 * 60,            // 22:00 (1320)
  dayStartMin: 9 * 60,            // 09:00 (540)
  dayEndMin: 21 * 60 + 30,        // 21:30 (1290)
  day5EarliestMin: 7 * 60 + 30,   // 07:30 (450)
};

export const DAY_META = [
  { day: 1, date: '2/26', weekday: '五', fullDate: '2027-02-26', color: '#E11D48', label: '抵達成田 & Check-in' },
  { day: 2, date: '2/27', weekday: '六', fullDate: '2027-02-27', color: '#2563EB', label: '東京探索 Day 2' },
  { day: 3, date: '2/28', weekday: '日', fullDate: '2027-02-28', color: '#059669', label: '東京探索 Day 3' },
  { day: 4, date: '3/1', weekday: '一', fullDate: '2027-03-01', color: '#D97706', label: '東京探索 Day 4' },
  { day: 5, date: '3/2', weekday: '二', fullDate: '2027-03-02', color: '#7C3AED', label: '退房 & 成田返程' },
];

/**
 * Format integer minutes since midnight (0..1440+) as HH:MM.
 */
export function formatMinutes(totalMinutes) {
  const m = Math.max(0, Math.round(totalMinutes));
  const hh = Math.floor(m / 60) % 24;
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Great-circle Haversine distance in kilometers.
 */
export function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Estimate Tokyo transit/walking time and distance between two coordinates.
 */
export function estimateTravel(a, b, { isAirportLeg = false } = {}) {
  const d = haversineKm(a, b);
  const routeKm = d * 1.3;

  if (d < 0.05) {
    return { minutes: 2, distanceKm: 0, mode: 'walk', label: '🚶 就在附近' };
  }
  if (d < 0.8) {
    const minutes = Math.max(4, Math.round((routeKm / 4.5) * 60));
    return {
      minutes,
      distanceKm: Number(routeKm.toFixed(1)),
      mode: 'walk',
      label: '🚶 步行',
    };
  }
  if (isAirportLeg || d > 35) {
    const minutes = Math.round(15 + (routeKm / 58) * 60);
    return {
      minutes,
      distanceKm: Number(routeKm.toFixed(1)),
      mode: 'express',
      label: isAirportLeg ? '🚄 機場快線/巴士' : '🚄 特急/新幹線',
    };
  }
  if (d <= 25) {
    const minutes = Math.round(10 + (routeKm / 26) * 60);
    return {
      minutes,
      distanceKm: Number(routeKm.toFixed(1)),
      mode: 'transit',
      label: '🚇 電車/地鐵',
    };
  }
  const minutes = Math.round(15 + (routeKm / 45) * 60);
  return {
    minutes,
    distanceKm: Number(routeKm.toFixed(1)),
    mode: 'rail',
    label: '🚃 鐵路/特急',
  };
}

function getTimePrefPenalty(timePref, arrivalMin) {
  if (!timePref || timePref === 'any') return 0;
  if (timePref === 'morning') {
    return arrivalMin < 750 ? 0 : 45;
  }
  if (timePref === 'afternoon') {
    return arrivalMin >= 690 && arrivalMin <= 1050 ? 0 : 45;
  }
  if (timePref === 'evening') {
    return arrivalMin >= 990 ? 0 : 45;
  }
  return 0;
}

function evaluateSequence(orderedStops, startAnchor, endAnchor, startTimeMin, { endAirportLeg = false } = {}) {
  let currLoc = startAnchor;
  let currTime = startTimeMin;
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let penalty = 0;

  for (let i = 0; i < orderedStops.length; i += 1) {
    const stop = orderedStops[i];
    const leg = estimateTravel(currLoc, stop, { isAirportLeg: false });
    currTime += leg.minutes;
    totalTravelMin += leg.minutes;
    totalDistanceKm += leg.distanceKm;
    penalty += getTimePrefPenalty(stop.timePref, currTime);
    currTime += stop.durationMin || 90;
    currLoc = stop;
  }

  const returnLeg =
    orderedStops.length > 0 || startAnchor !== endAnchor
      ? estimateTravel(currLoc, endAnchor, { isAirportLeg: endAirportLeg })
      : { minutes: 0, distanceKm: 0 };

  currTime += returnLeg.minutes;
  totalTravelMin += returnLeg.minutes;
  totalDistanceKm += returnLeg.distanceKm;

  return {
    orderedStops,
    cost: totalTravelMin + penalty,
    totalTravelMin,
    totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    endTimeMin: currTime,
    penalty,
  };
}

/**
 * Find optimal visit order for a day's stops using exact branch-and-bound (N <= 8)
 * or Nearest Neighbor + 2-opt + Or-opt local search (N > 8).
 */
export function optimizeDayOrder(
  stops,
  startAnchor,
  endAnchor,
  startTimeMin,
  { endAirportLeg = false } = {}
) {
  if (!stops || stops.length === 0) {
    return evaluateSequence([], startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  if (stops.length === 1) {
    return evaluateSequence([...stops], startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  const n = stops.length;

  // Precompute leg matrix: indices 0..n-1 are stops, n is startAnchor, n+1 is endAnchor
  const nodes = [...stops, startAnchor, endAnchor];
  const legMatrix = Array.from({ length: nodes.length }, (_, i) =>
    Array.from({ length: nodes.length }, (_, j) => {
      if (i === j) return { minutes: 0, distanceKm: 0 };
      const isAirport = endAirportLeg && j === n + 1;
      return estimateTravel(nodes[i], nodes[j], { isAirportLeg: isAirport });
    })
  );

  // Exact DFS branch-and-bound for up to 8 stops per day
  if (n <= 8) {
    let bestCost = Infinity;
    let bestOrderIdx = null;
    const used = new Array(n).fill(false);
    const current = new Array(n);

    // Quick upper bound via Nearest Neighbor
    {
      const nnUsed = new Array(n).fill(false);
      let prev = n;
      const nnOrder = [];
      for (let step = 0; step < n; step += 1) {
        let pick = -1;
        let pickMin = Infinity;
        for (let i = 0; i < n; i += 1) {
          if (!nnUsed[i] && legMatrix[prev][i].minutes < pickMin) {
            pickMin = legMatrix[prev][i].minutes;
            pick = i;
          }
        }
        nnUsed[pick] = true;
        nnOrder.push(pick);
        prev = pick;
      }
      const nnEval = evaluateSequence(
        nnOrder.map((idx) => stops[idx]),
        startAnchor,
        endAnchor,
        startTimeMin,
        { endAirportLeg }
      );
      bestCost = nnEval.cost;
      bestOrderIdx = nnOrder;
    }

    function dfs(depth, prevIdx, currTime, currCost) {
      if (currCost >= bestCost) return;

      if (depth === n) {
        const finalCost = currCost + legMatrix[prevIdx][n + 1].minutes;
        if (finalCost < bestCost) {
          bestCost = finalCost;
          bestOrderIdx = [...current];
        }
        return;
      }

      // Sort candidates by travel minutes from prevIdx to tighten pruning early
      const candidates = [];
      for (let i = 0; i < n; i += 1) {
        if (!used[i]) {
          candidates.push(i);
        }
      }
      candidates.sort((a, b) => legMatrix[prevIdx][a].minutes - legMatrix[prevIdx][b].minutes);

      for (const idx of candidates) {
        const legMin = legMatrix[prevIdx][idx].minutes;
        const arrival = currTime + legMin;
        const pen = getTimePrefPenalty(stops[idx].timePref, arrival);
        const nextCost = currCost + legMin + pen;
        if (nextCost >= bestCost) continue;

        used[idx] = true;
        current[depth] = idx;
        dfs(depth + 1, idx, arrival + (stops[idx].durationMin || 90), nextCost);
        used[idx] = false;
      }
    }

    dfs(0, n, startTimeMin, 0);
    const bestStops = (bestOrderIdx || stops.map((_, i) => i)).map((idx) => stops[idx]);
    return evaluateSequence(bestStops, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  // Heuristic for > 8 stops: Nearest Neighbor + 2-opt + Or-opt
  const remaining = [...stops];
  const route = [];
  let prev = startAnchor;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestMin = Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const m = estimateTravel(prev, remaining[i]).minutes;
      if (m < bestMin) {
        bestMin = m;
        bestIdx = i;
      }
    }
    const next = remaining.splice(bestIdx, 1)[0];
    route.push(next);
    prev = next;
  }

  let bestEval = evaluateSequence(route, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  let improved = true;
  let guard = 0;

  while (improved && guard < 40) {
    improved = false;
    guard += 1;

    // 2-opt reverse segments
    for (let i = 0; i < bestEval.orderedStops.length - 1; i += 1) {
      for (let j = i + 1; j < bestEval.orderedStops.length; j += 1) {
        const candidate = [
          ...bestEval.orderedStops.slice(0, i),
          ...bestEval.orderedStops.slice(i, j + 1).reverse(),
          ...bestEval.orderedStops.slice(j + 1),
        ];
        const candEval = evaluateSequence(candidate, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
        if (candEval.cost + 0.01 < bestEval.cost) {
          bestEval = candEval;
          improved = true;
        }
      }
    }

    // Or-opt single node relocate
    for (let i = 0; i < bestEval.orderedStops.length; i += 1) {
      for (let j = 0; j < bestEval.orderedStops.length; j += 1) {
        if (i === j) continue;
        const candidate = [...bestEval.orderedStops];
        const [moved] = candidate.splice(i, 1);
        candidate.splice(j, 0, moved);
        const candEval = evaluateSequence(candidate, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
        if (candEval.cost + 0.01 < bestEval.cost) {
          bestEval = candEval;
          improved = true;
        }
      }
    }
  }

  return bestEval;
}

/**
 * Build a Google Maps multi-stop directions URL for a single day.
 */
export function buildDayGoogleMapsUrl(dayPlan) {
  const originPoint = dayPlan.originCoord || NARITA_AIRPORT;
  const destPoint = dayPlan.destinationCoord || originPoint;
  const placeStops = (dayPlan.stops || []).slice(0, 9);

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  url.searchParams.set('origin', `${originPoint.lat},${originPoint.lng}`);
  url.searchParams.set('destination', `${destPoint.lat},${destPoint.lng}`);
  if (placeStops.length > 0) {
    url.searchParams.set(
      'waypoints',
      placeStops.map((s) => `${s.lat},${s.lng}`).join('|')
    );
  }
  url.searchParams.set('travelmode', 'transit');
  return url.toString();
}

export function buildDayWindows(hotel, schedule) {
  const s = { ...DEFAULT_SCHEDULE, ...(schedule || {}) };

  const immigrationEndMin = s.arrivalTimeMin + s.immigrationBufferMin;
  const airportToHotel = estimateTravel(NARITA_AIRPORT, hotel, { isAirportLeg: true });
  const arriveHotelMin = immigrationEndMin + airportToHotel.minutes;
  const checkInEndMin = arriveHotelMin + s.checkInDurationMin;

  const mustArriveNrtMin = s.departureTimeMin - s.airportBufferMin;
  const hotelToAirport = estimateTravel(hotel, NARITA_AIRPORT, { isAirportLeg: true });
  const latestLeaveHotelMin = mustArriveNrtMin - hotelToAirport.minutes;
  const latestCheckoutStartMin = latestLeaveHotelMin - s.checkoutDurationMin;
  const day5FreeWindowMin = latestCheckoutStartMin - s.day5EarliestMin;

  return {
    schedule: s,
    airportToHotel,
    hotelToAirport,
    immigrationEndMin,
    arriveHotelMin,
    checkInEndMin,
    mustArriveNrtMin,
    latestLeaveHotelMin,
    latestCheckoutStartMin,
    day5FreeWindowMin,
    windows: {
      1: {
        day: 1,
        startAnchor: hotel,
        endAnchor: hotel,
        startMin: checkInEndMin,
        endMin: s.day1EndMin,
        autoAllowed: s.day1EndMin - checkInEndMin >= 45,
        endAirportLeg: false,
      },
      2: {
        day: 2,
        startAnchor: hotel,
        endAnchor: hotel,
        startMin: s.dayStartMin,
        endMin: s.dayEndMin,
        autoAllowed: true,
        endAirportLeg: false,
      },
      3: {
        day: 3,
        startAnchor: hotel,
        endAnchor: hotel,
        startMin: s.dayStartMin,
        endMin: s.dayEndMin,
        autoAllowed: true,
        endAirportLeg: false,
      },
      4: {
        day: 4,
        startAnchor: hotel,
        endAnchor: hotel,
        startMin: s.dayStartMin,
        endMin: s.dayEndMin,
        autoAllowed: true,
        endAirportLeg: false,
      },
      5: {
        day: 5,
        startAnchor: hotel,
        endAnchor: NARITA_AIRPORT,
        startMin: s.day5EarliestMin,
        endMin: mustArriveNrtMin,
        autoAllowed: day5FreeWindowMin >= 60,
        endAirportLeg: true,
      },
    },
  };
}

function getStopDayFeasibility(dayNum, stop, evalResult, win) {
  if (!win.autoAllowed) return false;
  if (dayNum === 1 && stop?.timePref === 'morning') return false;
  return evalResult.endTimeMin <= win.endMin;
}

function normalizeDayOrders(rawDayOrders) {
  const result = {};
  if (!rawDayOrders || typeof rawDayOrders !== 'object' || Array.isArray(rawDayOrders)) {
    return result;
  }
  for (let d = 1; d <= 5; d += 1) {
    const rawList = rawDayOrders[d] ?? rawDayOrders[String(d)];
    if (!Array.isArray(rawList)) continue;
    const seen = new Set();
    const cleaned = [];
    for (const item of rawList) {
      const id = String(item ?? '').trim();
      if (id && !seen.has(id)) {
        seen.add(id);
        cleaned.push(id);
      }
    }
    if (cleaned.length >= 2) {
      result[d] = cleaned;
    }
  }
  return result;
}

function orderDayStops(stops, dayNum, dayOrders, startAnchor, endAnchor, startTimeMin, { endAirportLeg = false } = {}) {
  const manualIds = dayOrders?.[dayNum];
  if (!manualIds || manualIds.length < 2 || !stops || stops.length <= 1) {
    return optimizeDayOrder(stops, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  const byId = new Map(stops.map((s) => [String(s.id), s]));
  const lockedIds = new Set();
  const lockedStops = [];
  for (const id of manualIds) {
    const s = byId.get(id);
    if (s && !lockedIds.has(id)) {
      lockedStops.push(s);
      lockedIds.add(id);
    }
  }

  if (lockedStops.length < 2) {
    return optimizeDayOrder(stops, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  const freeStops = stops.filter((s) => !lockedIds.has(String(s.id)));
  if (freeStops.length === 0) {
    return evaluateSequence(lockedStops, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
  }

  // Keep manually ordered stops in exact relative order and insert new unpinned stops at best cost position
  let sequence = [...lockedStops];
  for (const freeStop of freeStops) {
    let bestSeq = null;
    let bestCost = Infinity;
    for (let pos = 0; pos <= sequence.length; pos += 1) {
      const candidate = [...sequence.slice(0, pos), freeStop, ...sequence.slice(pos)];
      const ev = evaluateSequence(candidate, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
      if (ev.cost < bestCost) {
        bestCost = ev.cost;
        bestSeq = candidate;
      }
    }
    sequence = bestSeq || [...sequence, freeStop];
  }

  return evaluateSequence(sequence, startAnchor, endAnchor, startTimeMin, { endAirportLeg });
}

/**
 * Optimize a full 5-day Tokyo itinerary for a trip object:
 * { hotel, schedule, places, dayOrders }.
 */
export function optimizeItinerary(trip = {}) {
  const hotel = trip.hotel && Number.isFinite(trip.hotel.lat) && Number.isFinite(trip.hotel.lng)
    ? trip.hotel
    : DEFAULT_HOTEL;

  const ctx = buildDayWindows(hotel, trip.schedule);
  const { windows } = ctx;
  const dayOrders = normalizeDayOrders(trip.dayOrders);

  const rawPlaces = Array.isArray(trip.places) ? trip.places : [];
  const normalizedPlaces = rawPlaces
    .filter((p) => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
    .map((p) => ({
      ...p,
      lat: Number(p.lat),
      lng: Number(p.lng),
      durationMin: Math.max(15, Number(p.durationMin) || 90),
      timePref: p.timePref || 'any',
      pinnedDay: p.pinnedDay ? Number(p.pinnedDay) : null,
      votes: Array.isArray(p.votes) ? p.votes : [],
    }));

  // 1. Seed buckets 1..5 with pinned stops
  const dayBuckets = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  const unpinned = [];

  for (const place of normalizedPlaces) {
    if (place.pinnedDay >= 1 && place.pinnedDay <= 5) {
      dayBuckets[place.pinnedDay].push(place);
    } else {
      unpinned.push(place);
    }
  }

  // 2. Sort unpinned: longer duration + farther from hotel first, deterministic tie-break by id
  unpinned.sort((a, b) => {
    const durDiff = b.durationMin - a.durationMin;
    if (Math.abs(durDiff) >= 30) return durDiff;
    const distDiff = haversineKm(hotel, b) - haversineKm(hotel, a);
    if (Math.abs(distDiff) > 0.5) return distDiff;
    return String(a.id || a.name).localeCompare(String(b.id || b.name));
  });

  // Evaluate current day solutions
  const dayEvals = {};
  for (let d = 1; d <= 5; d += 1) {
    const w = windows[d];
    dayEvals[d] = orderDayStops(dayBuckets[d], d, dayOrders, w.startAnchor, w.endAnchor, w.startMin, {
      endAirportLeg: w.endAirportLeg,
    });
  }

  const unscheduled = [];

function dayComfortLoadPenalty(busyMin) {
  return 0.03 * busyMin + 0.16 * Math.max(0, busyMin - 420);
}

  // 3. Greedy insertion into best feasible day
  for (const place of unpinned) {
    let bestDay = null;
    let bestScore = Infinity;
    let bestEvalForDay = null;

    for (let d = 1; d <= 5; d += 1) {
      const w = windows[d];
      if (!w.autoAllowed) continue;
      if (d === 1 && place.timePref === 'morning') continue;

      const candidateStops = [...dayBuckets[d], place];
      const candEval = orderDayStops(candidateStops, d, dayOrders, w.startAnchor, w.endAnchor, w.startMin, {
        endAirportLeg: w.endAirportLeg,
      });

      if (!getStopDayFeasibility(d, place, candEval, w)) continue;

      const prevCost =
        dayBuckets[d].length > 0
          ? dayEvals[d].cost + dayComfortLoadPenalty(Math.max(0, dayEvals[d].endTimeMin - w.startMin))
          : 0;
      const nextBusyMin = Math.max(0, candEval.endTimeMin - w.startMin);
      const nextCost = candEval.cost + dayComfortLoadPenalty(nextBusyMin);
      const score = nextCost - prevCost;

      if (score < bestScore) {
        bestScore = score;
        bestDay = d;
        bestEvalForDay = candEval;
      }
    }

    if (bestDay !== null) {
      dayBuckets[bestDay] = bestEvalForDay.orderedStops;
      dayEvals[bestDay] = bestEvalForDay;
    } else {
      unscheduled.push({
        ...place,
        reason: '目前各天可排時間已滿，可縮短部分景點停留時間或手動指定日期。',
      });
    }
  }

  // 4. Cross-day local search (relocate & swap among unpinned stops)
  const dayTotalCost = (d, ev, stopCount) => {
    if (stopCount === 0) return 0;
    const w = windows[d];
    const busyMin = Math.max(0, ev.endTimeMin - w.startMin);
    return ev.cost + dayComfortLoadPenalty(busyMin);
  };

  for (let pass = 0; pass < 25; pass += 1) {
    let improved = false;

    // 4a. Single-stop relocate (d1 -> d2)
    outerRelocate:
    for (let d1 = 1; d1 <= 5; d1 += 1) {
      for (let i = 0; i < dayBuckets[d1].length; i += 1) {
        const stop = dayBuckets[d1][i];
        if (stop.pinnedDay) continue;

        for (let d2 = 1; d2 <= 5; d2 += 1) {
          if (d1 === d2) continue;
          const w1 = windows[d1];
          const w2 = windows[d2];
          if (!w2.autoAllowed) continue;
          if (d2 === 1 && stop.timePref === 'morning') continue;

          const newB1 = dayBuckets[d1].filter((_, idx) => idx !== i);
          const newB2 = [...dayBuckets[d2], stop];

          const ev1 = orderDayStops(newB1, d1, dayOrders, w1.startAnchor, w1.endAnchor, w1.startMin, {
            endAirportLeg: w1.endAirportLeg,
          });
          const ev2 = orderDayStops(newB2, d2, dayOrders, w2.startAnchor, w2.endAnchor, w2.startMin, {
            endAirportLeg: w2.endAirportLeg,
          });

          if (!getStopDayFeasibility(d2, stop, ev2, w2)) continue;

          const before =
            dayTotalCost(d1, dayEvals[d1], dayBuckets[d1].length) +
            dayTotalCost(d2, dayEvals[d2], dayBuckets[d2].length);
          const after =
            dayTotalCost(d1, ev1, newB1.length) +
            dayTotalCost(d2, ev2, newB2.length);

          if (before - after > 2) {
            dayBuckets[d1] = ev1.orderedStops;
            dayEvals[d1] = ev1;
            dayBuckets[d2] = ev2.orderedStops;
            dayEvals[d2] = ev2;
            improved = true;
            break outerRelocate;
          }
        }
      }
    }

    if (improved) continue;

    // 4b. Pairwise swap (d1 <-> d2)
    outerSwap:
    for (let d1 = 1; d1 <= 5; d1 += 1) {
      for (let d2 = d1 + 1; d2 <= 5; d2 += 1) {
        const w1 = windows[d1];
        const w2 = windows[d2];
        if (!w1.autoAllowed || !w2.autoAllowed) continue;

        for (let i = 0; i < dayBuckets[d1].length; i += 1) {
          const s1 = dayBuckets[d1][i];
          if (s1.pinnedDay) continue;
          for (let j = 0; j < dayBuckets[d2].length; j += 1) {
            const s2 = dayBuckets[d2][j];
            if (s2.pinnedDay) continue;
            if ((d1 === 1 && s2.timePref === 'morning') || (d2 === 1 && s1.timePref === 'morning')) {
              continue;
            }

            const newB1 = [...dayBuckets[d1]];
            const newB2 = [...dayBuckets[d2]];
            newB1[i] = s2;
            newB2[j] = s1;

            const ev1 = orderDayStops(newB1, d1, dayOrders, w1.startAnchor, w1.endAnchor, w1.startMin, {
              endAirportLeg: w1.endAirportLeg,
            });
            const ev2 = orderDayStops(newB2, d2, dayOrders, w2.startAnchor, w2.endAnchor, w2.startMin, {
              endAirportLeg: w2.endAirportLeg,
            });

            if (ev1.endTimeMin > w1.endMin || ev2.endTimeMin > w2.endMin) continue;

            const before =
              dayTotalCost(d1, dayEvals[d1], dayBuckets[d1].length) +
              dayTotalCost(d2, dayEvals[d2], dayBuckets[d2].length);
            const after =
              dayTotalCost(d1, ev1, newB1.length) +
              dayTotalCost(d2, ev2, newB2.length);

            if (before - after > 2) {
              dayBuckets[d1] = ev1.orderedStops;
              dayEvals[d1] = ev1;
              dayBuckets[d2] = ev2.orderedStops;
              dayEvals[d2] = ev2;
              improved = true;
              break outerSwap;
            }
          }
        }
      }
    }

    if (!improved) break;
  }

  // 5. Build detailed timelines for all 5 days
  let globalOrder = 0;
  let totalTravelMin = 0;
  let totalDistanceKm = 0;
  let scheduledCount = 0;

  const days = DAY_META.map((meta) => {
    const d = meta.day;
    const w = windows[d];
    const ev = orderDayStops(dayBuckets[d], d, dayOrders, w.startAnchor, w.endAnchor, w.startMin, {
      endAirportLeg: w.endAirportLeg,
    });
    const stops = ev.orderedStops;
    const timeline = [];
    const warnings = [];
    let dayTravelMin = 0;
    let dayDistanceKm = 0;
    let originCoord = hotel;
    let destinationCoord = hotel;

    if (d === 1) {
      originCoord = NARITA_AIRPORT;
      destinationCoord = hotel;
      const { schedule: sc, airportToHotel, immigrationEndMin, arriveHotelMin, checkInEndMin } = ctx;

      timeline.push({
        type: 'fixed',
        id: 'day1-arrive-nrt',
        title: '抵達成田國際機場 (NRT) · 入境與提領行李',
        subtitle: `表定 ${formatMinutes(sc.arrivalTimeMin)} 落地（含 ${sc.immigrationBufferMin} 分鐘入境與轉乘緩衝）`,
        startMin: sc.arrivalTimeMin,
        endMin: immigrationEndMin,
        lat: NARITA_AIRPORT.lat,
        lng: NARITA_AIRPORT.lng,
        icon: '✈️',
      });

      timeline.push({
        type: 'transit',
        fromName: NARITA_AIRPORT.name,
        toName: hotel.name,
        startMin: immigrationEndMin,
        endMin: arriveHotelMin,
        minutes: airportToHotel.minutes,
        distanceKm: airportToHotel.distanceKm,
        mode: airportToHotel.mode,
        label: airportToHotel.label,
      });
      dayTravelMin += airportToHotel.minutes;
      dayDistanceKm += airportToHotel.distanceKm;

      timeline.push({
        type: 'fixed',
        id: 'day1-hotel-checkin',
        title: `飯店 Check-in · ${hotel.name}`,
        subtitle: `辦理入住與寄放行李（約 ${sc.checkInDurationMin} 分鐘）`,
        startMin: arriveHotelMin,
        endMin: checkInEndMin,
        lat: hotel.lat,
        lng: hotel.lng,
        icon: '🏨',
        isPlaceholderHotel: Boolean(hotel.isPlaceholder),
      });

      let currLoc = hotel;
      let currTime = checkInEndMin;
      stops.forEach((stop, idx) => {
        globalOrder += 1;
        scheduledCount += 1;
        const leg = estimateTravel(currLoc, stop);
        const arrival = currTime + leg.minutes;
        const depart = arrival + stop.durationMin;

        timeline.push({
          type: 'transit',
          fromName: currLoc.name,
          toName: stop.name,
          startMin: currTime,
          endMin: arrival,
          minutes: leg.minutes,
          distanceKm: leg.distanceKm,
          mode: leg.mode,
          label: leg.label,
        });
        dayTravelMin += leg.minutes;
        dayDistanceKm += leg.distanceKm;

        timeline.push({
          type: 'place',
          ...stop,
          day: d,
          orderInDay: idx + 1,
          globalOrder,
          startMin: arrival,
          endMin: depart,
        });

        currLoc = stop;
        currTime = depart;
      });

      if (stops.length > 0) {
        const backLeg = estimateTravel(currLoc, hotel);
        timeline.push({
          type: 'transit',
          fromName: currLoc.name,
          toName: hotel.name,
          startMin: currTime,
          endMin: currTime + backLeg.minutes,
          minutes: backLeg.minutes,
          distanceKm: backLeg.distanceKm,
          mode: backLeg.mode,
          label: `${backLeg.label} · 返回飯店休息`,
        });
        dayTravelMin += backLeg.minutes;
        dayDistanceKm += backLeg.distanceKm;
        if (currTime + backLeg.minutes > w.endMin) {
          warnings.push(`Day 1 預計 ${formatMinutes(currTime + backLeg.minutes)} 返回飯店，晚間行程較晚`);
        }
      }
    } else if (d === 5) {
      originCoord = hotel;
      destinationCoord = NARITA_AIRPORT;
      const { schedule: sc, hotelToAirport, mustArriveNrtMin, latestLeaveHotelMin, latestCheckoutStartMin } = ctx;

      if (stops.length === 0) {
        timeline.push({
          type: 'fixed',
          id: 'day5-checkout',
          title: `辦理退房 · ${hotel.name}`,
          subtitle: `建議最晚 ${formatMinutes(latestLeaveHotelMin)} 帶著行李出發前往機場`,
          startMin: latestCheckoutStartMin,
          endMin: latestLeaveHotelMin,
          lat: hotel.lat,
          lng: hotel.lng,
          icon: '🧳',
        });

        timeline.push({
          type: 'transit',
          fromName: hotel.name,
          toName: NARITA_AIRPORT.name,
          startMin: latestLeaveHotelMin,
          endMin: mustArriveNrtMin,
          minutes: hotelToAirport.minutes,
          distanceKm: hotelToAirport.distanceKm,
          mode: hotelToAirport.mode,
          label: hotelToAirport.label,
        });
        dayTravelMin += hotelToAirport.minutes;
        dayDistanceKm += hotelToAirport.distanceKm;

        timeline.push({
          type: 'fixed',
          id: 'day5-depart-nrt',
          title: '抵達成田機場 (NRT) 報到安檢',
          subtitle: `起飛前 ${sc.airportBufferMin} 分鐘抵達（班機 ${formatMinutes(sc.departureTimeMin)} 起飛）`,
          startMin: mustArriveNrtMin,
          endMin: sc.departureTimeMin,
          lat: NARITA_AIRPORT.lat,
          lng: NARITA_AIRPORT.lng,
          icon: '🛫',
        });
      } else {
        const checkoutStart = Math.max(360, w.startMin - sc.checkoutDurationMin);
        timeline.push({
          type: 'fixed',
          id: 'day5-checkout',
          title: `辦理退房 · ${hotel.name}`,
          subtitle: '退房後寄放或隨身攜帶行李出發',
          startMin: checkoutStart,
          endMin: w.startMin,
          lat: hotel.lat,
          lng: hotel.lng,
          icon: '🧳',
        });

        let currLoc = hotel;
        let currTime = w.startMin;
        stops.forEach((stop, idx) => {
          globalOrder += 1;
          scheduledCount += 1;
          const leg = estimateTravel(currLoc, stop);
          const arrival = currTime + leg.minutes;
          const depart = arrival + stop.durationMin;

          timeline.push({
            type: 'transit',
            fromName: currLoc.name,
            toName: stop.name,
            startMin: currTime,
            endMin: arrival,
            minutes: leg.minutes,
            distanceKm: leg.distanceKm,
            mode: leg.mode,
            label: leg.label,
          });
          dayTravelMin += leg.minutes;
          dayDistanceKm += leg.distanceKm;

          timeline.push({
            type: 'place',
            ...stop,
            day: d,
            orderInDay: idx + 1,
            globalOrder,
            startMin: arrival,
            endMin: depart,
          });

          currLoc = stop;
          currTime = depart;
        });

        const toNrtLeg = estimateTravel(currLoc, NARITA_AIRPORT, { isAirportLeg: true });
        const arriveNrt = currTime + toNrtLeg.minutes;

        timeline.push({
          type: 'transit',
          fromName: currLoc.name,
          toName: NARITA_AIRPORT.name,
          startMin: currTime,
          endMin: arriveNrt,
          minutes: toNrtLeg.minutes,
          distanceKm: toNrtLeg.distanceKm,
          mode: toNrtLeg.mode,
          label: toNrtLeg.label,
        });
        dayTravelMin += toNrtLeg.minutes;
        dayDistanceKm += toNrtLeg.distanceKm;

        timeline.push({
          type: 'fixed',
          id: 'day5-depart-nrt',
          title: '抵達成田機場 (NRT) 報到安檢',
          subtitle: `建議 ${formatMinutes(mustArriveNrtMin)} 前抵達（班機 ${formatMinutes(sc.departureTimeMin)} 起飛）`,
          startMin: arriveNrt,
          endMin: Math.max(arriveNrt + 30, sc.departureTimeMin),
          lat: NARITA_AIRPORT.lat,
          lng: NARITA_AIRPORT.lng,
          icon: '🛫',
        });

        if (arriveNrt > mustArriveNrtMin) {
          warnings.push(
            `注意：目前最後一站前往機場預計 ${formatMinutes(arriveNrt)} 才抵達成田，晚於建議報到時間 ${formatMinutes(mustArriveNrtMin)}！`
          );
        }
      }
    } else {
      // Days 2, 3, 4: Hotel -> stops -> Hotel
      originCoord = hotel;
      destinationCoord = hotel;
      timeline.push({
        type: 'fixed',
        id: `day${d}-hotel-depart`,
        title: `從飯店出發 · ${hotel.name}`,
        subtitle: `每日探索時段 ${formatMinutes(w.startMin)} – ${formatMinutes(w.endMin)}`,
        startMin: w.startMin,
        endMin: w.startMin,
        lat: hotel.lat,
        lng: hotel.lng,
        icon: '🏨',
      });

      let currLoc = hotel;
      let currTime = w.startMin;

      stops.forEach((stop, idx) => {
        globalOrder += 1;
        scheduledCount += 1;
        const leg = estimateTravel(currLoc, stop);
        const arrival = currTime + leg.minutes;
        const depart = arrival + stop.durationMin;

        timeline.push({
          type: 'transit',
          fromName: currLoc.name,
          toName: stop.name,
          startMin: currTime,
          endMin: arrival,
          minutes: leg.minutes,
          distanceKm: leg.distanceKm,
          mode: leg.mode,
          label: leg.label,
        });
        dayTravelMin += leg.minutes;
        dayDistanceKm += leg.distanceKm;

        timeline.push({
          type: 'place',
          ...stop,
          day: d,
          orderInDay: idx + 1,
          globalOrder,
          startMin: arrival,
          endMin: depart,
        });

        currLoc = stop;
        currTime = depart;
      });

      if (stops.length > 0) {
        const backLeg = estimateTravel(currLoc, hotel);
        timeline.push({
          type: 'transit',
          fromName: currLoc.name,
          toName: hotel.name,
          startMin: currTime,
          endMin: currTime + backLeg.minutes,
          minutes: backLeg.minutes,
          distanceKm: backLeg.distanceKm,
          mode: backLeg.mode,
          label: `${backLeg.label} · 返回飯店`,
        });
        dayTravelMin += backLeg.minutes;
        dayDistanceKm += backLeg.distanceKm;
        if (currTime + backLeg.minutes > w.endMin) {
          warnings.push(`本日指定行程結束時間為 ${formatMinutes(currTime + backLeg.minutes)}，已超過 ${formatMinutes(w.endMin)}`);
        }
      }
    }

    totalTravelMin += dayTravelMin;
    totalDistanceKm += dayDistanceKm;

    const placeStops = timeline.filter((item) => item.type === 'place');
    const isManualOrder = Boolean(
      dayOrders[d] &&
      stops.filter((s) => dayOrders[d].includes(String(s.id))).length >= 2
    );
    const dayResult = {
      ...meta,
      originCoord,
      destinationCoord,
      stops: placeStops,
      timeline,
      warnings,
      totalTravelMin: dayTravelMin,
      totalDistanceKm: Number(dayDistanceKm.toFixed(1)),
      windowStartMin: w.startMin,
      windowEndMin: w.endMin,
      isManualOrder,
    };
    dayResult.googleMapsRouteUrl = buildDayGoogleMapsUrl(dayResult);
    return dayResult;
  });

  return {
    days,
    unscheduled,
    summary: {
      totalPlaces: normalizedPlaces.length,
      scheduledCount,
      unscheduledCount: unscheduled.length,
      totalTravelMin,
      totalDistanceKm: Number(totalDistanceKm.toFixed(1)),
    },
    generatedAt: new Date().toISOString(),
  };
}
