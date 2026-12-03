import { NARITA_AIRPORT } from '/optimizer.js';

const TILE_PROVIDERS = {
  osm: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    maxZoom: 19,
  },
  gsi_pale: {
    url: 'https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png',
    attribution: '&copy; 國土地理院 (GSI Japan)',
    maxZoom: 18,
  },
  gsi: {
    url: 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png',
    attribution: '&copy; 國土地理院 (GSI Japan)',
    maxZoom: 18,
  },
  gsi_photo: {
    url: 'https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg',
    attribution: '&copy; 國土地理院 (GSI Japan)',
    maxZoom: 18,
  },
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(url) {
  const s = String(url || '').trim();
  return /^https?:\/\//i.test(s) ? s : '#';
}

export function createMapController({ containerEl, onSelectPlace, onPickLocation }) {
  let map = null;
  let overlayLayer = null;
  let currentTileLayer = null;
  let currentStyleKey = 'osm';
  let pickMarker = null;
  let pickMode = null; // 'place' | 'hotel' | null
  let markerById = new Map();
  let lastData = null;
  let lastSelectedDay = 'all';
  let renderToken = 0;
  const routeCache = new Map();

  const hasLeaflet = typeof window !== 'undefined' && typeof window.L !== 'undefined';

  function mountTileLayer(styleKey) {
    if (!hasLeaflet || !map) return;
    const L = window.L;
    const key = TILE_PROVIDERS[styleKey] ? styleKey : 'osm';
    currentStyleKey = key;
    const cfg = TILE_PROVIDERS[key];

    if (currentTileLayer) {
      map.removeLayer(currentTileLayer);
    }

    let switchedOnError = false;
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
    });

    layer.on('tileerror', () => {
      if (switchedOnError) return;
      switchedOnError = true;
      const fallbackKey = key === 'osm' ? 'gsi_pale' : 'osm';
      if (currentTileLayer === layer) {
        mountTileLayer(fallbackKey);
      }
    });

    layer.addTo(map);
    currentTileLayer = layer;
  }

  if (hasLeaflet) {
    const L = window.L;
    map = L.map(containerEl, {
      center: [35.6895, 139.75],
      zoom: 12,
      zoomControl: true,
    });

    mountTileLayer('osm');
    overlayLayer = L.layerGroup().addTo(map);

    map.on('click', (e) => {
      if (!pickMode) return;
      const lat = Number(e.latlng.lat.toFixed(6));
      const lng = Number(e.latlng.lng.toFixed(6));

      if (pickMarker) {
        overlayLayer.removeLayer(pickMarker);
      }
      pickMarker = L.marker([lat, lng], {
        icon: L.divIcon({
          className: 'custom-pin-icon',
          html: `<div class="pin-bubble" style="background:#1C1917;">📌</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
      }).addTo(overlayLayer);

      const mode = pickMode;
      setPickMode(null);
      if (typeof onPickLocation === 'function') {
        onPickLocation({ lat, lng, mode });
      }
    });
  }

  function setTileStyle(styleKey) {
    mountTileLayer(styleKey);
  }

  function setPickMode(mode) {
    pickMode = mode;
    containerEl.classList.toggle('pick-mode', Boolean(mode));
  }

  function drawDayRoutePolyline(dayRouteLayer, coordsLatLng, day) {
    if (!hasLeaflet || !window.L) return;
    const L = window.L;
    const isAirportEdgeDay = day.day === 1 || day.day === 5;
    L.polyline(coordsLatLng, {
      color: '#FFFFFF',
      weight: 7,
      opacity: 0.9,
      dashArray: isAirportEdgeDay ? '10 6' : null,
    }).addTo(dayRouteLayer);
    L.polyline(coordsLatLng, {
      color: day.color,
      weight: 4.2,
      opacity: 0.88,
      dashArray: isAirportEdgeDay ? '10 6' : null,
    }).addTo(dayRouteLayer);
  }

  function renderSvgFallback(itinerary, hotel, selectedDay) {
    const points = [{ lat: hotel.lat, lng: hotel.lng }, { lat: NARITA_AIRPORT.lat, lng: NARITA_AIRPORT.lng }];
    const visibleDays = (itinerary?.days || []).filter(
      (d) => selectedDay === 'all' || d.day === Number(selectedDay)
    );
    for (const day of visibleDays) {
      for (const s of day.stops) points.push({ lat: s.lat, lng: s.lng });
    }

    let minLat = 35.61;
    let maxLat = 35.76;
    let minLng = 139.65;
    let maxLng = 139.85;
    for (const p of points) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }

    const latPad = Math.max(0.03, (maxLat - minLat) * 0.14);
    const lngPad = Math.max(0.04, (maxLng - minLng) * 0.14);
    minLat -= latPad;
    maxLat += latPad;
    minLng -= lngPad;
    maxLng += lngPad;

    const W = 640;
    const H = 480;
    const project = (lat, lng) => ({
      x: ((lng - minLng) / (maxLng - minLng)) * W,
      y: ((maxLat - lat) / (maxLat - minLat)) * H,
    });
    const unproject = (x, y) => ({
      lat: Number((maxLat - (y / H) * (maxLat - minLat)).toFixed(6)),
      lng: Number((minLng + (x / W) * (maxLng - minLng)).toFixed(6)),
    });

    const polylinesSvg = visibleDays
      .map((day) => {
        const pts = [day.originCoord, ...day.stops, day.destinationCoord]
          .filter(Boolean)
          .map((p) => {
            const xy = project(p.lat, p.lng);
            return `${xy.x.toFixed(1)},${xy.y.toFixed(1)}`;
          })
          .join(' ');
        if (!pts) return '';
        return `<polyline points="${pts}" fill="none" stroke="${day.color}" stroke-width="3" stroke-opacity="0.82" ${
          day.stops.length === 0 ? 'stroke-dasharray="6 6"' : ''
        } />`;
      })
      .join('');

    const stopsSvg = visibleDays
      .flatMap((day) =>
        day.stops.map((s) => {
          const xy = project(s.lat, s.lng);
          return `
            <g class="svg-stop" data-place-id="${escapeHtml(s.id)}" style="cursor:pointer">
              <circle cx="${xy.x}" cy="${xy.y}" r="13" fill="${day.color}" stroke="#fff" stroke-width="2" />
              <text x="${xy.x}" y="${xy.y + 4}" text-anchor="middle" fill="#fff" font-size="11" font-weight="700">${s.orderInDay}</text>
              <text x="${xy.x + 17}" y="${xy.y + 4}" fill="#1C1917" stroke="#fff" stroke-width="3" paint-order="stroke" font-size="11" font-weight="700">${escapeHtml(s.name)}</text>
              <title>${escapeHtml(s.name)}</title>
            </g>
          `;
        })
      )
      .join('');

    const hXY = project(hotel.lat, hotel.lng);
    const nXY = project(NARITA_AIRPORT.lat, NARITA_AIRPORT.lng);
    const hotelLabel = hotel.isPlaceholder ? '飯店（未設定）' : hotel.name;

    containerEl.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:100%;background:#EEF2F6;display:block;">
        <rect width="${W}" height="${H}" fill="#EFF3F8" />
        <text x="14" y="24" fill="#57534E" font-size="12" font-weight="600">離線向量東京地圖（可點擊景點或點選位置）</text>
        ${polylinesSvg}
        <g>
          <circle cx="${nXY.x}" cy="${nXY.y}" r="14" fill="#fff" stroke="#1C1917" stroke-width="2" />
          <text x="${nXY.x}" y="${nXY.y + 5}" text-anchor="middle" font-size="14">✈️</text>
          <text x="${nXY.x + 18}" y="${nXY.y + 4}" fill="#1C1917" stroke="#fff" stroke-width="3" paint-order="stroke" font-size="11" font-weight="700">成田機場 NRT</text>
          <title>${escapeHtml(NARITA_AIRPORT.name)}</title>
        </g>
        <g>
          <circle cx="${hXY.x}" cy="${hXY.y}" r="14" fill="#fff" stroke="#1C1917" stroke-width="2" />
          <text x="${hXY.x}" y="${hXY.y + 5}" text-anchor="middle" font-size="14">🏨</text>
          <text x="${hXY.x + 18}" y="${hXY.y + 4}" fill="#9F1239" stroke="#fff" stroke-width="3" paint-order="stroke" font-size="11" font-weight="700">${escapeHtml(hotelLabel)}</text>
          <title>${escapeHtml(hotel.name)}</title>
        </g>
        ${stopsSvg}
      </svg>
    `;

    const svgEl = containerEl.querySelector('svg');
    svgEl?.addEventListener('click', (ev) => {
      const stopGroup = ev.target.closest('.svg-stop');
      if (stopGroup && !pickMode) {
        const id = stopGroup.getAttribute('data-place-id');
        if (id && typeof onSelectPlace === 'function') onSelectPlace(id);
        return;
      }
      if (pickMode) {
        const rect = svgEl.getBoundingClientRect();
        const x = ((ev.clientX - rect.left) / rect.width) * W;
        const y = ((ev.clientY - rect.top) / rect.height) * H;
        const coords = unproject(x, y);
        const mode = pickMode;
        setPickMode(null);
        if (typeof onPickLocation === 'function') {
          onPickLocation({ ...coords, mode });
        }
      }
    });
  }

  function update(itinerary, hotel, selectedDay = 'all', { shouldFit = false } = {}) {
    lastData = { itinerary, hotel };
    lastSelectedDay = selectedDay;
    const token = ++renderToken;

    if (!hasLeaflet || !map || !overlayLayer) {
      renderSvgFallback(itinerary, hotel, selectedDay);
      return;
    }

    const L = window.L;
    overlayLayer.clearLayers();
    markerById = new Map();

    // Narita Airport marker
    const nrtMarker = L.marker([NARITA_AIRPORT.lat, NARITA_AIRPORT.lng], {
      icon: L.divIcon({
        className: 'custom-pin-icon',
        html: '<div class="pin-anchor">✈️</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      }),
    })
      .bindTooltip('成田機場 NRT', {
        permanent: true,
        direction: 'right',
        offset: [16, 0],
        className: 'map-pin-label map-pin-label-airport',
      })
      .bindPopup(
        `<strong>${escapeHtml(NARITA_AIRPORT.name)}</strong><br/>2/26 16:20 抵達 · 3/2 12:10 起飛`
      );
    nrtMarker.addTo(overlayLayer);

    // Hotel marker
    const hotelLabel = hotel.isPlaceholder ? '飯店（未設定）' : hotel.name;
    const hotelMarker = L.marker([hotel.lat, hotel.lng], {
      icon: L.divIcon({
        className: 'custom-pin-icon',
        html: '<div class="pin-anchor">🏨</div>',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      }),
      zIndexOffset: 500,
    })
      .bindTooltip(escapeHtml(hotelLabel), {
        permanent: true,
        direction: 'right',
        offset: [16, 0],
        className: 'map-pin-label map-pin-label-hotel',
      })
      .bindPopup(
        `<strong>🏨 Check-in 飯店</strong><br/>${escapeHtml(hotel.name)}<br/><a href="${escapeHtml(
          safeHttpUrl(hotel.googleMapsUrl)
        )}" target="_blank" rel="noopener noreferrer">在 Google Maps 查看</a>`
      );
    hotelMarker.addTo(overlayLayer);

    const visibleDays = (itinerary?.days || []).filter(
      (d) => selectedDay === 'all' || d.day === Number(selectedDay)
    );

    const cityFitPoints = [[hotel.lat, hotel.lng]];

    for (const day of visibleDays) {
      if (day.stops.length > 0) {
        const waypoints = [day.originCoord, ...day.stops, day.destinationCoord].filter(Boolean);
        const straightPts = waypoints.map((p) => [p.lat, p.lng]);
        const dayRouteLayer = L.layerGroup().addTo(overlayLayer);

        if (waypoints.length >= 2) {
          const cacheKey = waypoints
            .slice(0, 15)
            .map((p) => `${Number(p.lng).toFixed(5)},${Number(p.lat).toFixed(5)}`)
            .join(';');

          const cached = routeCache.get(cacheKey);
          if (cached?.coordinates?.length >= 2) {
            drawDayRoutePolyline(dayRouteLayer, cached.coordinates, day);
          } else {
            // Instant dashed preview while OSRM road geometry loads
            L.polyline(straightPts, {
              color: day.color,
              weight: 3.5,
              opacity: 0.55,
              dashArray: '6 6',
            }).addTo(dayRouteLayer);

            fetch(`/api/route?coords=${encodeURIComponent(cacheKey)}`)
              .then((res) => (res.ok ? res.json() : null))
              .then((routeData) => {
                if (!routeData || token !== renderToken) return;
                if (Array.isArray(routeData.coordinates) && routeData.coordinates.length >= 2) {
                  routeCache.set(cacheKey, routeData);
                  dayRouteLayer.clearLayers();
                  drawDayRoutePolyline(dayRouteLayer, routeData.coordinates, day);
                }
              })
              .catch(() => {
                // Keep straight preview polyline cleanly on offline/error
              });
          }
        }
      }

      for (const stop of day.stops) {
        cityFitPoints.push([stop.lat, stop.lng]);

        const marker = L.marker([stop.lat, stop.lng], {
          icon: L.divIcon({
            className: 'custom-pin-icon',
            html: `<div class="pin-bubble" style="background:${day.color};">${stop.orderInDay}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
          zIndexOffset: 200,
        });

        const popupHtml = `
          <div style="min-width:170px;">
            <div style="font-size:11px;font-weight:700;color:${day.color};">Day ${day.day} (${escapeHtml(
              day.date
            )}) · 第 ${stop.orderInDay} 站</div>
            <div style="font-size:14px;font-weight:700;margin:2px 0;">${escapeHtml(stop.name)}</div>
            <div style="font-size:12px;color:#57534E;">加入者：${escapeHtml(stop.addedBy || '旅伴')}</div>
            <div style="margin-top:6px;">
              <a href="${escapeHtml(
                safeHttpUrl(stop.googleMapsUrl)
              )}" target="_blank" rel="noopener noreferrer">在 Google Maps 開啟 ↗</a>
            </div>
          </div>
        `;
        marker.bindTooltip(escapeHtml(stop.name), {
          permanent: true,
          direction: 'right',
          offset: [14, 0],
          className: 'map-pin-label',
        });
        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          if (typeof onSelectPlace === 'function') {
            onSelectPlace(stop.id);
          }
        });
        marker.addTo(overlayLayer);
        markerById.set(stop.id, marker);
      }
    }

    if (shouldFit) {
      fitBounds({ includeAirport: cityFitPoints.length <= 1 });
    }
  }

  function fitBounds({ includeAirport = false } = {}) {
    if (!hasLeaflet || !map || !lastData) return;
    const L = window.L;
    const pts = [[lastData.hotel.lat, lastData.hotel.lng]];
    const visibleDays = (lastData.itinerary?.days || []).filter(
      (d) => lastSelectedDay === 'all' || d.day === Number(lastSelectedDay)
    );
    for (const d of visibleDays) {
      for (const s of d.stops) pts.push([s.lat, s.lng]);
    }
    if (includeAirport || pts.length <= 1) {
      pts.push([NARITA_AIRPORT.lat, NARITA_AIRPORT.lng]);
    }

    const bounds = L.latLngBounds(pts);
    map.fitBounds(bounds.pad(0.18), { maxZoom: 14, animate: true });
  }

  function focusPlace(placeId) {
    if (!hasLeaflet || !map) return;
    const marker = markerById.get(placeId);
    if (!marker) return;
    const latLng = marker.getLatLng();
    map.panTo(latLng, { animate: true });
    marker.openPopup();
  }

  function invalidateSize() {
    if (hasLeaflet && map) {
      setTimeout(() => map.invalidateSize(), 60);
    }
  }

  return {
    update,
    fitBounds,
    focusPlace,
    setPickMode,
    setTileStyle,
    invalidateSize,
  };
}
