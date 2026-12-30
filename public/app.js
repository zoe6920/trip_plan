import {
  DAY_META,
  formatMinutes,
} from '/optimizer.js';
import { createMapController } from '/map.js';

const AVATAR_EMOJIS = ['🧳', '🦊', '🐻', '🐱', '🐼', '🗼', '🍣', '🌸'];
const AVATAR_COLORS = ['#E11D48', '#2563EB', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DB2777', '#4F46E5'];

const QUICK_POPULAR_SPOTS = [
  { name: '淺草寺 (Senso-ji)', lat: 35.714765, lng: 139.796655, category: '文化體驗', durationMin: 90 },
  { name: '東京晴空塔 (Tokyo Skytree)', lat: 35.710063, lng: 139.8107, category: '景點', durationMin: 120 },
  { name: '明治神宮', lat: 35.676398, lng: 139.699326, category: '文化體驗', durationMin: 75 },
  { name: 'SHIBUYA SKY (澀谷展望台)', lat: 35.658483, lng: 139.702218, category: '景點', durationMin: 90 },
  { name: '築地場外市場', lat: 35.665486, lng: 139.770667, category: '美食', durationMin: 90 },
  { name: 'teamLab Planets TOKYO (豐洲)', lat: 35.649123, lng: 139.789763, category: '景點', durationMin: 120 },
  { name: '新宿御苑', lat: 35.685176, lng: 139.710052, category: '自然風景', durationMin: 90 },
  { name: '秋葉原電器街', lat: 35.698383, lng: 139.773072, category: '購物', durationMin: 120 },
  { name: '東京鐵塔 (Tokyo Tower)', lat: 35.65858, lng: 139.745433, category: '景點', durationMin: 90 },
  { name: '銀座中央通・GINZA SIX', lat: 35.669571, lng: 139.764071, category: '購物', durationMin: 120 },
  { name: '東京迪士尼樂園 (Disneyland)', lat: 35.632896, lng: 139.880394, category: '主題樂園', durationMin: 480 },
  { name: '橫濱紅磚倉庫・港未來', lat: 35.452619, lng: 139.642848, category: '郊區一日', durationMin: 240 },
];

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

function getRoomId() {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('room') || 'tokyo-0226').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return raw || 'tokyo-0226';
}

const roomId = getRoomId();
const STORAGE_MEMBER_KEY = `tokyo_trip_member_${roomId}`;
const STORAGE_GMAP_KEY = 'tokyo_trip_gmap_api_key';
const STORAGE_MAP_STYLE_KEY = 'tokyo_trip_map_style';

const state = {
  room: null,
  itinerary: null,
  onlineMembers: [],
  selectedDay: 'all',
  activePlaceId: null,
  highlightPlaceId: null,
  stagedPlace: null,
  quickExpanded: true,
  pickMode: null,
  isReordering: false,
  isAiLoading: false,
  pendingAiResult: null,
  realtimeMode: 'sse',
  eventSource: null,
  ws: null,
  wsPingTimer: null,
  wsReconnectTimer: null,
  searchTimer: null,
  currentUser: loadSavedMember(),
  joinFormEmoji: AVATAR_EMOJIS[0],
  joinFormColor: AVATAR_COLORS[0],
};

function loadSavedMember() {
  try {
    const raw = localStorage.getItem(STORAGE_MEMBER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.name ? parsed : null;
  } catch {
    return null;
  }
}

function saveMember(member) {
  state.currentUser = member;
  localStorage.setItem(STORAGE_MEMBER_KEY, JSON.stringify(member));
}

// DOM Elements
const el = {
  tripTitle: document.getElementById('trip-title'),
  roomBadge: document.getElementById('room-badge'),
  sseStatus: document.getElementById('sse-status'),
  companionsBar: document.getElementById('companions-bar'),
  currentUserLabel: document.getElementById('current-user-label'),
  hotelName: document.getElementById('hotel-name'),
  hotelWarning: document.getElementById('hotel-warning-badge'),
  hotelGmapLink: document.getElementById('hotel-gmap-link'),
  placeInput: document.getElementById('place-input'),
  btnClearInput: document.getElementById('btn-clear-input'),
  searchDropdown: document.getElementById('search-dropdown'),
  btnResolveInput: document.getElementById('btn-resolve-input'),
  btnPickOnMap: document.getElementById('btn-pick-on-map'),
  stagedBox: document.getElementById('staged-place-box'),
  stagedName: document.getElementById('staged-name'),
  stagedCoords: document.getElementById('staged-coords'),
  stagedDuration: document.getElementById('staged-duration'),
  stagedTimePref: document.getElementById('staged-timepref'),
  stagedPinnedDay: document.getElementById('staged-pinned-day'),
  stagedNotes: document.getElementById('staged-notes'),
  btnCancelStaged: document.getElementById('btn-cancel-staged'),
  btnConfirmAdd: document.getElementById('btn-confirm-add'),
  btnToggleQuick: document.getElementById('btn-toggle-quick'),
  quickToggleArrow: document.getElementById('quick-toggle-arrow'),
  quickChipsList: document.getElementById('quick-chips-list'),
  summaryStrip: document.getElementById('summary-strip'),
  dayTabs: document.getElementById('day-tabs'),
  emptyState: document.getElementById('empty-state'),
  timelineContainer: document.getElementById('timeline-container'),
  unscheduledContainer: document.getElementById('unscheduled-container'),
  mapCanvas: document.getElementById('map-canvas'),
  mapModeHint: document.getElementById('map-mode-hint'),
  mapLegend: document.getElementById('map-legend'),
  mapStyleSelect: document.getElementById('map-style-select'),
  btnCancelMapPick: document.getElementById('btn-cancel-map-pick'),
  btnFitMap: document.getElementById('btn-fit-map'),
  itineraryPane: document.getElementById('itinerary-pane'),
  mapPane: document.getElementById('map-pane'),
  tabMobileList: document.getElementById('tab-mobile-list'),
  tabMobileMap: document.getElementById('tab-mobile-map'),
  joinModal: document.getElementById('join-modal'),
  btnCloseJoin: document.getElementById('btn-close-join'),
  joinChoiceStep: document.getElementById('join-choice-step'),
  joinExistingStep: document.getElementById('join-existing-step'),
  joinNewStep: document.getElementById('join-new-step'),
  btnModeNew: document.getElementById('btn-mode-new'),
  btnModeExisting: document.getElementById('btn-mode-existing'),
  existingMemberCount: document.getElementById('existing-member-count'),
  existingMembersList: document.getElementById('existing-members-list'),
  btnBackFromExisting: document.getElementById('btn-back-from-existing'),
  btnBackFromNew: document.getElementById('btn-back-from-new'),
  joinForm: document.getElementById('join-form'),
  joinNameInput: document.getElementById('join-name-input'),
  joinNameWarning: document.getElementById('join-name-warning'),
  emojiPicker: document.getElementById('emoji-picker'),
  colorPicker: document.getElementById('color-picker'),
  hotelModal: document.getElementById('hotel-modal'),
  hotelSearchInput: document.getElementById('hotel-search-input'),
  btnResolveHotel: document.getElementById('btn-resolve-hotel'),
  btnPickHotelMap: document.getElementById('btn-pick-hotel-map'),
  hotelSuggestions: document.getElementById('hotel-suggestions'),
  inviteModal: document.getElementById('invite-modal'),
  inviteCurrentUrl: document.getElementById('invite-current-url'),
  inviteLanBlock: document.getElementById('invite-lan-block'),
  inviteLanList: document.getElementById('invite-lan-list'),
  settingsModal: document.getElementById('settings-modal'),
  settingsForm: document.getElementById('settings-form'),
  btnResetLocks: document.getElementById('btn-reset-locks'),
  btnAiOptimize: document.getElementById('btn-ai-optimize'),
  aiModal: document.getElementById('ai-optimize-modal'),
  btnCloseAi: document.getElementById('btn-close-ai'),
  aiMetaBadge: document.getElementById('ai-meta-badge'),
  aiWarningsList: document.getElementById('ai-warnings-list'),
  aiSchedulePreview: document.getElementById('ai-schedule-preview'),
  btnAiCancel: document.getElementById('btn-ai-cancel'),
  btnAiApply: document.getElementById('btn-ai-apply'),
  toastContainer: document.getElementById('toast-container'),
};

function showToast(message, variant = 'default') {
  const toast = document.createElement('div');
  toast.className = `toast ${variant}`;
  toast.textContent = message;
  el.toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.remove();
  }, 4200);
}

async function apiJson(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `請求失敗 (${res.status})`);
  }
  return data;
}

const mapCtrl = createMapController({
  containerEl: el.mapCanvas,
  onSelectPlace: (placeId) => {
    state.activePlaceId = placeId;
    renderTimeline();
    const card = document.querySelector(`[data-place-id="${CSS.escape(placeId)}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  },
  onPickLocation: async ({ lat, lng, mode }) => {
    clearMapPickMode();
    let suggestedName = mode === 'hotel'
      ? `自選飯店位置 (${lat.toFixed(4)}, ${lng.toFixed(4)})`
      : `地圖自選地點 (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

    // Best-effort reverse geocode via free Photon / Nominatim API endpoint
    try {
      const revRes = await fetch(`/api/reverse?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`);
      if (revRes.ok) {
        const rev = await revRes.json();
        if (rev?.place?.name) {
          suggestedName = rev.place.name;
        }
      }
    } catch {
      // keep fallback name
    }

    const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
    if (mode === 'hotel') {
      await updateHotel({ name: suggestedName, lat, lng, googleMapsUrl });
      return;
    }

    stagePlace({
      name: suggestedName,
      lat,
      lng,
      googleMapsUrl,
      category: '景點',
      durationMin: 90,
    });
    switchMobileView('list');
  },
});

function setMapPickMode(mode) {
  state.pickMode = mode;
  mapCtrl.setPickMode(mode);
  el.btnPickOnMap.classList.toggle('active', mode === 'place');
  el.mapModeHint.classList.toggle('hidden', !mode);
  if (mode) {
    switchMobileView('map');
    showToast(mode === 'hotel' ? '請在地圖上點選飯店位置' : '請在地圖上點選想去的地點');
  }
}

function clearMapPickMode() {
  state.pickMode = null;
  mapCtrl.setPickMode(null);
  el.btnPickOnMap.classList.remove('active');
  el.mapModeHint.classList.add('hidden');
}

function switchMobileView(view) {
  const isMap = view === 'map';
  el.tabMobileList.classList.toggle('active', !isMap);
  el.tabMobileMap.classList.toggle('active', isMap);
  el.itineraryPane.classList.toggle('mobile-hidden', isMap);
  el.mapPane.classList.toggle('mobile-hidden', !isMap);
  if (isMap) {
    mapCtrl.invalidateSize();
  }
}

function renderLegend() {
  el.mapLegend.innerHTML = [
    '<span class="legend-item">✈️ 成田機場</span>',
    '<span class="legend-item">🏨 Check-in 飯店</span>',
    ...DAY_META.map(
      (d) =>
        `<span class="legend-item"><span class="legend-dot" style="background:${d.color}"></span>Day ${d.day} (${d.date})</span>`
    ),
  ].join('');
}

function renderQuickChips() {
  el.quickChipsList.classList.toggle('hidden', !state.quickExpanded);
  el.quickToggleArrow.textContent = state.quickExpanded ? '▾' : '▸';
  el.quickChipsList.innerHTML = QUICK_POPULAR_SPOTS.map(
    (spot, idx) =>
      `<button class="quick-chip" type="button" data-quick-idx="${idx}">+ ${escapeHtml(
        spot.name.split(' (')[0]
      )}</button>`
  ).join('');
}

function renderTopBar() {
  if (!state.room) return;
  el.tripTitle.textContent = state.room.title;
  el.roomBadge.textContent = `房間：${state.room.id}`;

  if (state.currentUser) {
    el.currentUserLabel.textContent = `${state.currentUser.emoji || '🧳'} ${state.currentUser.name}`;
  } else {
    el.currentUserLabel.textContent = '加入名字';
  }

  const counts = new Map();
  for (const p of state.room.places || []) {
    counts.set(p.addedBy, (counts.get(p.addedBy) || 0) + 1);
  }
  const onlineSet = new Set(state.onlineMembers || []);
  const members = state.room.members || [];

  if (members.length === 0) {
    el.companionsBar.innerHTML = '<span class="room-badge">尚無同伴加入</span>';
  } else {
    el.companionsBar.innerHTML = members
      .map((m) => {
        const isOnline = onlineSet.has(m.name);
        const cnt = counts.get(m.name) || 0;
        return `
          <span class="companion-chip" title="${isOnline ? '目前線上' : '離線'}">
            <span class="companion-dot ${isOnline ? 'online' : ''}"></span>
            <span>${escapeHtml(m.emoji || '🧳')}</span>
            <span style="color:${escapeHtml(m.color || '#1C1917')}">${escapeHtml(m.name)}</span>
            <span class="companion-count">${cnt}點</span>
          </span>
        `;
      })
      .join('');
  }

  const hotel = state.room.hotel;
  el.hotelName.textContent = hotel.name;
  el.hotelWarning.classList.toggle('hidden', !hotel.isPlaceholder);
  el.hotelGmapLink.href = safeHttpUrl(
    hotel.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${hotel.lat},${hotel.lng}`
  );
}

function renderSummary() {
  const summary = state.itinerary?.summary;
  if (!summary || !state.room) return;
  const travelHours = Math.floor(summary.totalTravelMin / 60);
  const travelMins = summary.totalTravelMin % 60;
  const travelStr = travelHours > 0 ? `${travelHours}時${travelMins}分` : `${travelMins} 分鐘`;

  el.summaryStrip.innerHTML = `
    <div class="metric-card">
      <div class="metric-label">已排入景點</div>
      <div class="metric-value">${summary.scheduledCount} / ${summary.totalPlaces}</div>
    </div>
    <div class="metric-card">
      <div class="metric-label">5 天預估交通時間</div>
      <div class="metric-value">${travelStr}</div>
    </div>
    <div class="metric-card">
      <div class="metric-label">預估總移動距離</div>
      <div class="metric-value">${summary.totalDistanceKm} km</div>
    </div>
    <div class="metric-card">
      <div class="metric-label">參與旅伴</div>
      <div class="metric-value">${(state.room.members || []).length} 人</div>
    </div>
  `;
}

function renderDayTabs() {
  const days = state.itinerary?.days || [];
  const totalStops = days.reduce((sum, d) => sum + d.stops.length, 0);

  const tabsHtml = [
    `<button class="day-tab ${state.selectedDay === 'all' ? 'active' : ''}" data-day="all" type="button">
       全部 5 天 <span class="day-tab-count">(${totalStops})</span>
     </button>`,
    ...days.map(
      (d) => `
      <button class="day-tab ${Number(state.selectedDay) === d.day ? 'active' : ''}" data-day="${d.day}" type="button">
        <span class="day-tab-dot" style="background:${d.color}"></span>
        Day ${d.day} · ${escapeHtml(d.date)} (${escapeHtml(d.weekday)})
        <span class="day-tab-count">(${d.stops.length})</span>
      </button>`
    ),
  ];

  el.dayTabs.innerHTML = tabsHtml.join('');

  if (el.btnResetLocks) {
    const hasLocks =
      (state.room?.places || []).some((p) => p.pinnedDay >= 1 && p.pinnedDay <= 5) ||
      (state.itinerary?.days || []).some((d) => d.isManualOrder);
    el.btnResetLocks.classList.toggle('hidden', !hasLocks);
  }
}

function getMemberMeta(name) {
  return (state.room?.members || []).find((m) => m.name === name) || { emoji: '🧳', color: '#57534E' };
}

function renderPlaceCard(item, dayColor, { dayNum = null, stopIndex = -1, totalStops = 0 } = {}) {
  const memberMeta = getMemberMeta(item.addedBy);
  const votes = Array.isArray(item.votes) ? item.votes : [];
  const myName = state.currentUser?.name;
  const hasVoted = Boolean(myName && votes.includes(myName));
  const isActive = state.activePlaceId === item.id;
  const isHighlight = state.highlightPlaceId === item.id;
  const canReorder = dayNum !== null && totalStops > 1;

  const durationOptions = [30, 45, 60, 75, 90, 120, 150, 180, 240, 360, 480]
    .map(
      (min) =>
        `<option value="${min}" ${item.durationMin === min ? 'selected' : ''}>停留 ${
          min >= 60 ? `${min / 60}小時` : `${min}分`
        }</option>`
    )
    .join('');

  const timePrefOptions = [
    ['any', '不限時段'],
    ['morning', '上午優先'],
    ['afternoon', '下午優先'],
    ['evening', '晚上/夜景'],
  ]
    .map(
      ([val, label]) =>
        `<option value="${val}" ${item.timePref === val ? 'selected' : ''}>${label}</option>`
    )
    .join('');

  const pinOptions = [
    ['', '自動最佳分配'],
    ['1', '鎖定 Day 1'],
    ['2', '鎖定 Day 2'],
    ['3', '鎖定 Day 3'],
    ['4', '鎖定 Day 4'],
    ['5', '鎖定 Day 5'],
  ]
    .map(
      ([val, label]) =>
        `<option value="${val}" ${String(item.pinnedDay || '') === val ? 'selected' : ''}>${label}</option>`
    )
    .join('');

  return `
    <div
      class="place-card ${canReorder ? 'is-draggable' : ''} ${isActive ? 'active' : ''} ${isHighlight ? 'highlight' : ''}"
      data-place-id="${escapeHtml(item.id)}"
      ${canReorder ? `draggable="true" data-day="${dayNum}" data-stop-index="${stopIndex}"` : ''}
    >
      <div class="place-card-top">
        <div class="place-card-main">
          ${canReorder ? '<span class="drag-handle" title="按住拖曳調整順序" aria-label="拖曳調整順序">⋮⋮</span>' : ''}
          <span class="order-badge" style="background:${dayColor}">${item.orderInDay || '•'}</span>
          <div class="place-title-block">
            <div class="place-name">${escapeHtml(item.name)}</div>
            <div class="place-meta-row">
              ${
                item.startMin !== undefined
                  ? `<span class="place-time-chip">${formatMinutes(item.startMin)} – ${formatMinutes(
                      item.endMin
                    )}</span>`
                  : ''
              }
              <span class="category-badge">${escapeHtml(item.category || '景點')}</span>
              <span class="author-badge" style="color:${escapeHtml(memberMeta.color)}">
                ${escapeHtml(memberMeta.emoji)} ${escapeHtml(item.addedBy || '旅伴')} 加入
              </span>
            </div>
          </div>
        </div>
        <div class="place-card-actions">
          <button
            class="vote-btn ${hasVoted ? 'voted' : ''}"
            type="button"
            data-action="vote"
            data-place-id="${escapeHtml(item.id)}"
            title="${votes.length ? `想去的人：${escapeHtml(votes.join('、'))}` : '按讚投票'}"
          >
            👍 ${votes.length}
          </button>
          <a
            class="btn btn-ghost btn-xs"
            href="${escapeHtml(safeHttpUrl(item.googleMapsUrl))}"
            target="_blank"
            rel="noopener noreferrer"
            onclick="event.stopPropagation()"
          >
            地圖 ↗
          </a>
          <button
            class="delete-btn"
            type="button"
            data-action="delete"
            data-place-id="${escapeHtml(item.id)}"
            title="移除此地點"
          >
            🗑️
          </button>
        </div>
      </div>

      ${item.notes ? `<div class="place-notes">📝 ${escapeHtml(item.notes)}</div>` : ''}

      <div class="place-card-controls">
        <div class="place-inline-selects">
          <select class="inline-select" data-field="durationMin" data-place-id="${escapeHtml(item.id)}">
            ${durationOptions}
          </select>
          <select class="inline-select" data-field="timePref" data-place-id="${escapeHtml(item.id)}">
            ${timePrefOptions}
          </select>
          <select class="inline-select" data-field="pinnedDay" data-place-id="${escapeHtml(item.id)}">
            ${pinOptions}
          </select>
        </div>
        ${
          canReorder
            ? `<div class="place-reorder-controls">
                <button
                  class="reorder-btn"
                  type="button"
                  data-action="move-up"
                  data-day="${dayNum}"
                  data-place-id="${escapeHtml(item.id)}"
                  title="往前移一站"
                  ${stopIndex <= 0 ? 'disabled' : ''}
                >↑ 上移</button>
                <button
                  class="reorder-btn"
                  type="button"
                  data-action="move-down"
                  data-day="${dayNum}"
                  data-place-id="${escapeHtml(item.id)}"
                  title="往後移一站"
                  ${stopIndex >= totalStops - 1 ? 'disabled' : ''}
                >↓ 下移</button>
              </div>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderTimeline() {
  if (!state.itinerary || !state.room) return;
  const totalPlaces = (state.room.places || []).length;
  el.emptyState.classList.toggle('hidden', totalPlaces > 0);

  const visibleDays = state.itinerary.days.filter(
    (d) => state.selectedDay === 'all' || d.day === Number(state.selectedDay)
  );

  el.timelineContainer.innerHTML = visibleDays
    .map((day) => {
      const warningsHtml = (day.warnings || [])
        .map((w) => `<div class="day-warning">⚠️ ${escapeHtml(w)}</div>`)
        .join('');

      const timelineHtml = day.timeline
        .map((item) => {
          if (item.type === 'fixed') {
            const timeLabel =
              item.startMin === item.endMin
                ? formatMinutes(item.startMin)
                : `${formatMinutes(item.startMin)} – ${formatMinutes(item.endMin)}`;
            return `
              <div class="fixed-node">
                <span class="node-time">${timeLabel}</span>
                <span class="fixed-node-icon">${escapeHtml(item.icon || '📍')}</span>
                <div>
                  <div class="fixed-node-title">${escapeHtml(item.title)}</div>
                  <div class="fixed-node-sub">${escapeHtml(item.subtitle)}</div>
                </div>
              </div>
            `;
          }

          if (item.type === 'transit') {
            return `
              <div class="transit-leg">
                <span class="transit-line"></span>
                <span>
                  ${escapeHtml(item.label)} · 約 <strong>${item.minutes} 分鐘</strong> (${item.distanceKm} km)
                </span>
              </div>
            `;
          }

          return renderPlaceCard(item, day.color, {
            dayNum: day.day,
            stopIndex: item.orderInDay - 1,
            totalStops: day.stops.length,
          });
        })
        .join('');

      return `
        <article class="day-card" data-day="${day.day}">
          <header class="day-card-header">
            <div class="day-header-left">
              <span class="day-pill" style="background:${day.color}">Day ${day.day}</span>
              <div>
                <div class="day-title">${escapeHtml(day.date)} (${escapeHtml(day.weekday)}) · ${escapeHtml(
        day.label
      )}</div>
                <div class="day-subtitle">
                  ${day.stops.length} 個景點 · 預估移動 ${day.totalTravelMin} 分鐘 (${day.totalDistanceKm} km)
                </div>
              </div>
            </div>
            <div class="day-header-actions">
              ${
                day.isManualOrder
                  ? `<span class="manual-order-badge">✋ 手動順序</span>
                     <button class="btn btn-ghost btn-xs" type="button" data-action="reset-day-order" data-day="${day.day}">
                       ✨ 恢復自動排序
                     </button>`
                  : ''
              }
              <a
                class="btn btn-ghost btn-xs"
                href="${escapeHtml(safeHttpUrl(day.googleMapsRouteUrl))}"
                target="_blank"
                rel="noopener noreferrer"
              >
                🗺️ 在 Google Maps 開啟本日路線
              </a>
            </div>
          </header>
          ${warningsHtml}
          <div class="day-timeline-list" data-day="${day.day}">
            ${timelineHtml}
          </div>
        </article>
      `;
    })
    .join('');

  // Unscheduled overflow
  const unscheduled = state.itinerary.unscheduled || [];
  if (unscheduled.length > 0 && state.selectedDay === 'all') {
    el.unscheduledContainer.classList.remove('hidden');
    el.unscheduledContainer.innerHTML = `
      <div class="unscheduled-header">⚠️ 備選 / 暫時排不進 5 天時段 (${unscheduled.length} 個地點)</div>
      <div class="day-timeline-list" style="padding:0;">
        ${unscheduled.map((u) => renderPlaceCard(u, '#78716C')).join('')}
      </div>
    `;
  } else {
    el.unscheduledContainer.classList.add('hidden');
  }
}

function renderAll({ fitMap = false } = {}) {
  renderTopBar();
  renderSummary();
  renderDayTabs();
  renderTimeline();
  if (state.itinerary && state.room) {
    mapCtrl.update(state.itinerary, state.room.hotel, state.selectedDay, { shouldFit: fitMap });
  }
}

function stagePlace(place) {
  state.stagedPlace = {
    name: place.name || '未命名地點',
    lat: Number(place.lat),
    lng: Number(place.lng),
    category: place.category || '景點',
    durationMin: Number(place.durationMin || place.defaultDurationMin || 90),
    googleMapsUrl:
      place.googleMapsUrl ||
      `https://www.google.com/maps/search/?api=1&query=${place.lat},${place.lng}`,
  };

  el.stagedName.value = state.stagedPlace.name;
  el.stagedCoords.textContent = `${state.stagedPlace.lat.toFixed(4)}, ${state.stagedPlace.lng.toFixed(4)}`;
  el.stagedDuration.value = String(
    [30, 60, 90, 120, 180, 240, 480].includes(state.stagedPlace.durationMin)
      ? state.stagedPlace.durationMin
      : 90
  );
  el.stagedTimePref.value = 'any';
  el.stagedPinnedDay.value = '';
  el.stagedNotes.value = '';
  el.stagedBox.classList.remove('hidden');
  el.searchDropdown.classList.add('hidden');
  el.btnConfirmAdd.focus();
}

function clearStagedPlace() {
  state.stagedPlace = null;
  el.stagedBox.classList.add('hidden');
}

async function ensureJoinedBeforeAction() {
  if (state.currentUser?.name) return true;
  openJoinModal(false);
  showToast('請先輸入你的名字再新增地點！', 'error');
  return false;
}

async function addPlaceToTrip(placePayload) {
  if (!(await ensureJoinedBeforeAction())) return;

  const data = await apiJson(`/api/rooms/${encodeURIComponent(roomId)}/places`, {
    method: 'POST',
    body: JSON.stringify({
      ...placePayload,
      addedBy: state.currentUser.name,
    }),
  });

  state.room = data.room;
  state.itinerary = data.itinerary;
  state.onlineMembers = data.onlineMembers || state.onlineMembers;
  state.highlightPlaceId = data.place?.id || null;

  clearStagedPlace();
  el.placeInput.value = '';
  el.btnClearInput.classList.add('hidden');

  renderAll({ fitMap: true });
  showToast(`已加入「${data.place.name}」並自動重算最佳順序！`, 'success');
}

async function updateHotel({ name, lat, lng, googleMapsUrl }) {
  const data = await apiJson(`/api/rooms/${encodeURIComponent(roomId)}/hotel`, {
    method: 'PUT',
    body: JSON.stringify({
      name,
      lat,
      lng,
      googleMapsUrl,
      updatedBy: state.currentUser?.name || '旅伴',
    }),
  });

  state.room = data.room;
  state.itinerary = data.itinerary;
  el.hotelModal.classList.add('hidden');
  renderAll({ fitMap: true });
  showToast(`已將 Check-in 飯店設為「${name}」，交通時間已重新最佳化！`, 'success');
}

function arraysEqual(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}

function computeReorderedIds(currentIds, dragId, targetId, position) {
  if (!dragId || !targetId || dragId === targetId) return [...currentIds];
  const next = currentIds.filter((id) => id !== dragId);
  const targetIdx = next.indexOf(targetId);
  if (targetIdx < 0) return [...currentIds];
  const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
  next.splice(insertIdx, 0, dragId);
  return next;
}

function resolveDropPosition(listEl, clientY, dragPlaceId) {
  const candidates = [...listEl.querySelectorAll('.place-card.is-draggable')].filter(
    (card) => card.dataset.placeId !== dragPlaceId
  );
  if (candidates.length === 0) return null;

  let chosen = null;
  let bestDist = Infinity;
  for (const card of candidates) {
    const rect = card.getBoundingClientRect();
    const dist =
      clientY < rect.top ? rect.top - clientY : clientY > rect.bottom ? clientY - rect.bottom : 0;
    if (dist < bestDist) {
      bestDist = dist;
      chosen = { card, rect };
    }
  }
  if (!chosen) return null;
  return {
    card: chosen.card,
    placeId: chosen.card.dataset.placeId,
    position: clientY < chosen.rect.top + chosen.rect.height / 2 ? 'before' : 'after',
  };
}

async function reorderDayStops(dayNum, orderedIds, highlightPlaceId = null) {
  if (state.isReordering) return;
  state.isReordering = true;
  try {
    const data = await apiJson(
      `/api/rooms/${encodeURIComponent(roomId)}/days/${encodeURIComponent(dayNum)}/order`,
      {
        method: 'PUT',
        body: JSON.stringify({
          orderedIds,
          highlightPlaceId,
          updatedBy: state.currentUser?.name || '旅伴',
        }),
      }
    );
    state.room = data.room;
    state.itinerary = data.itinerary;
    state.highlightPlaceId = highlightPlaceId || null;
    renderAll({ fitMap: false });
    showToast(`已調整 Day ${dayNum} 順序，已重新計算時間與交通`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.isReordering = false;
  }
}

async function resetDayOrder(dayNum) {
  if (state.isReordering) return;
  state.isReordering = true;
  try {
    const data = await apiJson(
      `/api/rooms/${encodeURIComponent(roomId)}/days/${encodeURIComponent(dayNum)}/order`,
      {
        method: 'PUT',
        body: JSON.stringify({
          reset: true,
          updatedBy: state.currentUser?.name || '旅伴',
        }),
      }
    );
    state.room = data.room;
    state.itinerary = data.itinerary;
    state.highlightPlaceId = null;
    renderAll({ fitMap: false });
    showToast(`Day ${dayNum} 已恢復自動最佳排序`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.isReordering = false;
  }
}

async function resolveInputAndStage(rawText) {
  const input = String(rawText || '').trim();
  if (!input) {
    showToast('請輸入 Google Maps 連結、景點名稱或經緯度', 'error');
    return;
  }

  el.btnResolveInput.disabled = true;
  el.btnResolveInput.textContent = '解析中…';
  try {
    const data = await apiJson('/api/resolve-gmap', {
      method: 'POST',
      body: JSON.stringify({ input }),
    });
    stagePlace(data.place);
    showToast(`已成功解析「${data.place.name}」，確認後即可加入排程`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    el.btnResolveInput.disabled = false;
    el.btnResolveInput.textContent = '解析 / 加入地點';
  }
}

async function searchPlacesForAutocomplete(query) {
  const q = query.trim();
  if (!q || /https?:\/\//i.test(q) || /^\s*-?\d+(?:\.\d+)?\s*[,，\s]\s*-?\d+(?:\.\d+)?\s*$/.test(q)) {
    el.searchDropdown.classList.add('hidden');
    return;
  }

  try {
    const data = await apiJson(`/api/search?q=${encodeURIComponent(q)}`);
    let results = data.results || [];

    // Optional Google Places API enhancement if user configured their own browser API key
    const gmapKey = localStorage.getItem(STORAGE_GMAP_KEY);
    if (gmapKey && q.length >= 2) {
      try {
        const gpRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': gmapKey,
            'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.googleMapsUri',
          },
          body: JSON.stringify({ textQuery: `${q} Tokyo`, languageCode: 'zh-TW', maxResultCount: 4 }),
        });
        if (gpRes.ok) {
          const gpData = await gpRes.json();
          const gpPlaces = (gpData.places || []).map((p) => ({
            name: p.displayName?.text || q,
            area: p.formattedAddress || 'Google Places',
            lat: p.location?.latitude,
            lng: p.location?.longitude,
            category: '景點',
            defaultDurationMin: 90,
            source: 'google-places',
            googleMapsUrl: p.googleMapsUri,
          }));
          results = [...gpPlaces.filter((x) => Number.isFinite(x.lat)), ...results].slice(0, 12);
        }
      } catch {
        // Ignore Google Places error and keep server results
      }
    }

    if (results.length === 0) {
      el.searchDropdown.innerHTML = `
        <div class="search-item" style="cursor:default;">
          <div>
            <div class="search-item-title">找不到「${escapeHtml(q)}」</div>
            <div class="search-item-sub">建議直接貼上 Google Maps 分享連結或按「點地圖加地點」</div>
          </div>
        </div>
      `;
      el.searchDropdown.classList.remove('hidden');
      return;
    }

    el.searchDropdown.innerHTML = results
      .map(
        (r, i) => `
        <button class="search-item" type="button" data-result-idx="${i}">
          <div>
            <div class="search-item-title">${escapeHtml(r.name)}</div>
            <div class="search-item-sub">${escapeHtml(r.area || '')} · ${r.lat.toFixed(4)}, ${r.lng.toFixed(
          4
        )}</div>
          </div>
          <span class="search-item-badge">${escapeHtml(r.category || '地點')}</span>
        </button>
      `
      )
      .join('');
    el.searchDropdown._results = results;
    el.searchDropdown.classList.remove('hidden');
  } catch {
    el.searchDropdown.classList.add('hidden');
  }
}

function handleRealtimeConnected(data) {
  if (!data) return;
  state.onlineMembers = data.onlineMembers || [];
  renderTopBar();
}

function handlePresenceUpdated(data) {
  if (!data) return;
  state.onlineMembers = data.onlineMembers || [];
  renderTopBar();
  if (data.joinedMember && data.joinedMember !== state.currentUser?.name) {
    showToast(`👋 ${data.joinedMember} 上線同步中`);
  }
}

function handleTripUpdated(data) {
  if (!data) return;
  state.room = data.room;
  state.itinerary = data.itinerary;
  state.onlineMembers = data.onlineMembers || state.onlineMembers;
  if (data.highlightPlaceId) {
    state.highlightPlaceId = data.highlightPlaceId;
  }

  const isSelf = data.actor && data.actor === state.currentUser?.name;
  if (!isSelf && data.actor) {
    if (data.action === 'place_added') {
      showToast(`✨ ${data.actor} 加入了「${data.placeName}」，已自動重算最佳路線！`);
    } else if (data.action === 'place_removed') {
      showToast(`🗑️ ${data.actor} 移除了「${data.placeName}」，行程已重新排序`);
    } else if (data.action === 'hotel_updated') {
      showToast(`🏨 ${data.actor} 更新飯店為「${data.placeName}」，已重算路線`);
    } else if (data.action === 'member_joined') {
      showToast(`👋 ${data.actor} 加入了行程規劃！`);
    } else if (data.action === 'day_reordered') {
      showToast(`🔀 ${data.actor} 調整了 Day ${data.day} 的行程順序`);
    } else if (data.action === 'day_order_reset') {
      showToast(`✨ ${data.actor} 將 Day ${data.day} 恢復為自動最佳排序`);
    } else if (data.action === 'ai_applied') {
      showToast(`✨ ${data.actor} 套用了 AI 智慧重排建議！`);
    } else if (data.action === 'locks_reset') {
      showToast(`🔓 ${data.actor} 已解除所有鎖定並恢復自動最佳排序`);
    } else if (data.action === 'place_updated' || data.action === 'settings_updated') {
      showToast(`🔄 ${data.actor} 更新了行程，已重新最佳化順序`);
    }
  }

  renderAll();
}

function connectSse() {
  if (state.eventSource) {
    state.eventSource.close();
  }

  const memberParam = state.currentUser?.name
    ? `?member=${encodeURIComponent(state.currentUser.name)}`
    : '';
  const es = new EventSource(`/api/rooms/${encodeURIComponent(roomId)}/events${memberParam}`);
  state.eventSource = es;

  es.addEventListener('open', () => {
    el.sseStatus.textContent = '即時同步中';
    el.sseStatus.className = 'sse-pill sse-online';
  });

  es.addEventListener('connected', (ev) => {
    try {
      handleRealtimeConnected(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('presence_updated', (ev) => {
    try {
      handlePresenceUpdated(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('trip_updated', (ev) => {
    try {
      handleTripUpdated(JSON.parse(ev.data));
    } catch {
      // ignore
    }
  });

  es.addEventListener('error', () => {
    el.sseStatus.textContent = '重新連線中…';
    el.sseStatus.className = 'sse-pill sse-connecting';
  });
}

function connectWebSocket() {
  clearTimeout(state.wsReconnectTimer);
  clearInterval(state.wsPingTimer);
  if (state.ws) {
    const prev = state.ws;
    state.ws = null;
    try {
      prev.close();
    } catch {
      // ignore
    }
  }

  const memberParam = state.currentUser?.name
    ? `?member=${encodeURIComponent(state.currentUser.name)}`
    : '';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${proto}//${window.location.host}/api/rooms/${encodeURIComponent(roomId)}/ws${memberParam}`;
  const ws = new WebSocket(wsUrl);
  state.ws = ws;

  ws.addEventListener('open', () => {
    if (state.ws !== ws) return;
    el.sseStatus.textContent = '即時同步中';
    el.sseStatus.className = 'sse-pill sse-online';
    clearInterval(state.wsPingTimer);
    state.wsPingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send('ping');
      }
    }, 25000);
  });

  ws.addEventListener('message', (ev) => {
    if (ev.data === 'pong') return;
    try {
      const msg = JSON.parse(ev.data);
      if (msg.event === 'connected') handleRealtimeConnected(msg.data);
      else if (msg.event === 'presence_updated') handlePresenceUpdated(msg.data);
      else if (msg.event === 'trip_updated') handleTripUpdated(msg.data);
    } catch {
      // ignore
    }
  });

  ws.addEventListener('close', () => {
    clearInterval(state.wsPingTimer);
    if (state.ws !== ws) return;
    el.sseStatus.textContent = '重新連線中…';
    el.sseStatus.className = 'sse-pill sse-connecting';
    state.wsReconnectTimer = setTimeout(() => {
      if (state.ws === ws) {
        connectWebSocket();
      }
    }, 2500);
  });

  ws.addEventListener('error', () => {
    if (state.ws !== ws) return;
    el.sseStatus.textContent = '重新連線中…';
    el.sseStatus.className = 'sse-pill sse-connecting';
  });
}

function connectRealtime() {
  if (state.realtimeMode === 'ws') {
    connectWebSocket();
  } else {
    connectSse();
  }
}

function renderJoinPickers() {
  el.emojiPicker.innerHTML = AVATAR_EMOJIS.map(
    (e) =>
      `<button type="button" class="emoji-choice ${
        state.joinFormEmoji === e ? 'selected' : ''
      }" data-emoji="${e}">${e}</button>`
  ).join('');

  el.colorPicker.innerHTML = AVATAR_COLORS.map(
    (c) =>
      `<button type="button" class="color-choice ${
        state.joinFormColor === c ? 'selected' : ''
      }" data-color="${c}" style="background:${c}"></button>`
  ).join('');
}

function renderExistingMembersList() {
  const members = state.room?.members || [];
  if (members.length === 0) {
    el.existingMembersList.innerHTML = `
      <div class="empty-state" style="padding:18px;margin-bottom:0;">
        <p style="margin-bottom:10px;">目前這個行程房間還沒有成員。</p>
        <button id="btn-empty-create-new" class="btn btn-primary btn-sm" type="button">
          🆕 立即建立新成員
        </button>
      </div>
    `;
    return;
  }

  const counts = new Map();
  for (const p of state.room?.places || []) {
    counts.set(p.addedBy, (counts.get(p.addedBy) || 0) + 1);
  }
  const onlineSet = new Set(state.onlineMembers || []);

  el.existingMembersList.innerHTML = members
    .map((m, idx) => {
      const isLastUsed = Boolean(state.currentUser?.name && state.currentUser.name === m.name);
      const isOnline = onlineSet.has(m.name);
      const spotCount = counts.get(m.name) || 0;
      return `
        <button class="existing-member-btn" type="button" data-member-idx="${idx}">
          <span class="existing-member-left">
            <span class="companion-dot ${isOnline ? 'online' : ''}"></span>
            <span>${escapeHtml(m.emoji || '🧳')}</span>
            <span style="color:${escapeHtml(m.color || '#1C1917')}">${escapeHtml(m.name)}</span>
          </span>
          <span class="existing-member-right">
            ${isLastUsed ? '<span class="last-used-pill">上次使用</span>' : ''}
            <span>${spotCount} 個景點</span>
          </span>
        </button>
      `;
    })
    .join('');
}

function setJoinStep(step) {
  el.joinChoiceStep.classList.toggle('hidden', step !== 'choice');
  el.joinExistingStep.classList.toggle('hidden', step !== 'existing');
  el.joinNewStep.classList.toggle('hidden', step !== 'new');

  if (step === 'existing') {
    renderExistingMembersList();
  } else if (step === 'new') {
    const memberCount = (state.room?.members || []).length;
    state.joinFormEmoji = AVATAR_EMOJIS[memberCount % AVATAR_EMOJIS.length];
    state.joinFormColor = AVATAR_COLORS[memberCount % AVATAR_COLORS.length];
    el.joinNameInput.value = '';
    el.joinNameWarning.textContent = '';
    el.joinNameWarning.classList.add('hidden');
    renderJoinPickers();
    el.joinNameInput.focus();
  }
}

function openJoinModal(allowClose = true) {
  el.btnCloseJoin.classList.toggle('hidden', !allowClose);
  const memberCount = (state.room?.members || []).length;
  el.existingMemberCount.textContent =
    memberCount > 0 ? `目前已有 ${memberCount} 位成員` : '尚無舊成員';
  setJoinStep('choice');
  el.joinModal.classList.remove('hidden');
}

async function completeMemberLogin(member, { isReturning = false } = {}) {
  const data = await apiJson(`/api/rooms/${encodeURIComponent(roomId)}/members`, {
    method: 'POST',
    body: JSON.stringify(member),
  });
  saveMember(data.member);
  state.room = data.room;
  state.itinerary = data.itinerary;
  state.onlineMembers = data.onlineMembers || [];
  el.joinModal.classList.add('hidden');
  connectRealtime();
  renderAll();
  showToast(
    isReturning
      ? `歡迎回來，${data.member.name}！已切換為你的身份`
      : `歡迎加入，${data.member.name}！現在可以開始貼上 Google Maps 地點了`,
    'success'
  );
}

async function openHotelModal() {
  el.hotelSearchInput.value = '';
  el.hotelModal.classList.remove('hidden');
  try {
    const data = await apiJson('/api/search?category=飯店住宿');
    const hubs = data.results || [];
    el.hotelSuggestions.innerHTML = hubs
      .map(
        (h, idx) => `
        <button class="hotel-suggestion-btn" type="button" data-hub-idx="${idx}">
          <span>🏨 ${escapeHtml(h.name)}</span>
          <span class="search-item-badge">${escapeHtml(h.area || '')}</span>
        </button>
      `
      )
      .join('');
    el.hotelSuggestions._hubs = hubs;
  } catch {
    el.hotelSuggestions.innerHTML = '';
  }
}

async function openInviteModal() {
  const shareUrl = new URL(window.location.href);
  shareUrl.searchParams.set('room', roomId);
  el.inviteCurrentUrl.value = shareUrl.toString();
  el.inviteModal.classList.remove('hidden');

  try {
    const info = await apiJson('/api/info');
    if (Array.isArray(info.lanUrls) && info.lanUrls.length > 0) {
      el.inviteLanBlock.classList.remove('hidden');
      el.inviteLanList.innerHTML = info.lanUrls
        .map((base) => {
          const full = `${base}/?room=${encodeURIComponent(roomId)}`;
          return `
            <div class="copy-row">
              <input type="text" readonly value="${escapeHtml(full)}" />
              <button class="btn btn-secondary btn-sm copy-lan-btn" type="button" data-copy-val="${escapeHtml(
                full
              )}">複製</button>
            </div>
          `;
        })
        .join('');
    }
  } catch {
    el.inviteLanBlock.classList.add('hidden');
  }
}

function openSettingsModal() {
  if (!state.room) return;
  const s = state.room.schedule;
  document.getElementById('setting-title').value = state.room.title;
  document.getElementById('setting-arrival-time').value = formatMinutes(s.arrivalTimeMin);
  document.getElementById('setting-immigration-min').value = s.immigrationBufferMin;
  document.getElementById('setting-checkin-min').value = s.checkInDurationMin;
  document.getElementById('setting-departure-time').value = formatMinutes(s.departureTimeMin);
  document.getElementById('setting-airport-buffer').value = s.airportBufferMin;
  document.getElementById('setting-day-start').value = formatMinutes(s.dayStartMin);
  document.getElementById('setting-day-end').value = formatMinutes(s.dayEndMin);
  document.getElementById('setting-gmap-key').value = localStorage.getItem(STORAGE_GMAP_KEY) || '';
  el.settingsModal.classList.remove('hidden');
}

function parseTimeToMin(hhmm) {
  const [h, m] = String(hhmm || '09:00').split(':').map(Number);
  return h * 60 + m;
}

function closeAiModal() {
  state.pendingAiResult = null;
  el.aiModal.classList.add('hidden');
}

function openAiOptimizeModal(result) {
  state.pendingAiResult = result;

  const modelLabel = result?.model || 'gemini-3.5-flash-lite';
  const totalTokens = Number(result?.usage?.totalTokenCount || 0);
  el.aiMetaBadge.textContent =
    totalTokens > 0
      ? `${modelLabel} · ${totalTokens.toLocaleString()} tokens`
      : modelLabel;
  el.aiMetaBadge.classList.remove('hidden');

  const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
  if (warnings.length === 0) {
    el.aiWarningsList.innerHTML =
      '<li class="ai-warning-item ai-warning-ok">✅ 目前行程整體相當順暢，沒有發現明顯衝突或折返跑。</li>';
  } else {
    el.aiWarningsList.innerHTML = warnings
      .map((w) => {
        const cleaned = String(w || '').replace(/^[•\-*]\s*/, '').trim();
        return `<li class="ai-warning-item">${escapeHtml(cleaned)}</li>`;
      })
      .join('');
  }

  const placeById = new Map((state.room?.places || []).map((p) => [String(p.id), p]));
  const schedule = result?.optimized_schedule || {};
  const dayCardsHtml = DAY_META.map((meta) => {
    const ids = Array.isArray(schedule[String(meta.day)]) ? schedule[String(meta.day)] : [];
    const emptyText =
      meta.day === 5 ? '🛫 返程日（前往成田機場，不排景點）' : '無排定景點';
    const stopsHtml =
      ids.length === 0
        ? `<span class="ai-preview-empty">${emptyText}</span>`
        : ids
            .map((id, idx) => {
              const p = placeById.get(String(id));
              if (!p) return '';
              const lockIcon = p.pinnedDay >= 1 && p.pinnedDay <= 5 ? ' 🔒' : '';
              return `<span class="ai-preview-stop"><strong>${idx + 1}.</strong> ${escapeHtml(
                p.name
              )}${lockIcon}</span>`;
            })
            .join('');

    return `
      <div class="ai-preview-day">
        <div class="ai-preview-day-header">
          <span class="day-tab-dot" style="background:${meta.color}"></span>
          <span>Day ${meta.day} · ${escapeHtml(meta.date)} (${escapeHtml(meta.weekday)})</span>
          <span class="ai-preview-count">${ids.length} 點</span>
        </div>
        <div class="ai-preview-stops">${stopsHtml}</div>
      </div>
    `;
  }).join('');

  const unscheduledIds = Array.isArray(result?.unscheduled) ? result.unscheduled : [];
  const unscheduledHtml =
    unscheduledIds.length > 0
      ? `<div class="ai-preview-day ai-preview-unscheduled">
           <div class="ai-preview-day-header">
             <span>⚠️ 備選清單（本趟時間較滿／重複景點，將保留於備選不刪除）</span>
             <span class="ai-preview-count">${unscheduledIds.length} 點</span>
           </div>
           <div class="ai-preview-stops">
             ${unscheduledIds
               .map((id) => {
                 const p = placeById.get(String(id));
                 if (!p) return '';
                 return `<span class="ai-preview-stop">${escapeHtml(p.name)}</span>`;
               })
               .join('')}
           </div>
         </div>`
      : '';

  el.aiSchedulePreview.innerHTML = dayCardsHtml + unscheduledHtml;

  el.aiModal.classList.remove('hidden');
}

async function triggerAiOptimize() {
  if (state.isAiLoading) return;
  if ((state.room?.places || []).length === 0) {
    showToast('請先加入至少 1 個景點再進行 AI 行程健檢', 'error');
    return;
  }

  state.isAiLoading = true;
  el.btnAiOptimize.disabled = true;
  el.btnAiOptimize.textContent = '⏳ AI 分析行程中…';
  try {
    const data = await apiJson('/api/ai-optimize', {
      method: 'POST',
      body: JSON.stringify({ roomId }),
    });
    openAiOptimizeModal(data);
  } catch (err) {
    showToast(err.message || 'AI 行程健檢失敗，請稍後再試', 'error');
  } finally {
    state.isAiLoading = false;
    el.btnAiOptimize.disabled = false;
    el.btnAiOptimize.textContent = '✨ AI 行程健檢 / 智慧重排';
  }
}

async function applyPendingAiSchedule() {
  if (!state.pendingAiResult?.optimized_schedule) return;
  el.btnAiApply.disabled = true;
  el.btnAiApply.textContent = '套用中…';
  try {
    const data = await apiJson(
      `/api/rooms/${encodeURIComponent(roomId)}/apply-ai-schedule`,
      {
        method: 'POST',
        body: JSON.stringify({
          optimized_schedule: state.pendingAiResult.optimized_schedule,
          unscheduled: state.pendingAiResult.unscheduled || [],
          updatedBy: state.currentUser?.name || '旅伴',
        }),
      }
    );
    state.room = data.room;
    state.itinerary = data.itinerary;
    closeAiModal();
    renderAll({ fitMap: true });
    showToast('✨ 已套用 AI 建議排序，距離與車程已重新計算！', 'success');
  } catch (err) {
    showToast(err.message || '套用 AI 建議排序失敗', 'error');
  } finally {
    el.btnAiApply.disabled = false;
    el.btnAiApply.textContent = '✅ 套用 AI 建議排序';
  }
}

async function resetAllLocks() {
  if (!el.btnResetLocks || state.isReordering) return;
  if (!window.confirm('確定要解除所有景點的「鎖定天數」與「手動順序」，交回系統自動最佳分配嗎？\n（不會刪除任何景點，Day 5 返程日將自動清空。）')) {
    return;
  }
  state.isReordering = true;
  el.btnResetLocks.disabled = true;
  try {
    const data = await apiJson(
      `/api/rooms/${encodeURIComponent(roomId)}/reset-locks`,
      {
        method: 'POST',
        body: JSON.stringify({
          updatedBy: state.currentUser?.name || '旅伴',
        }),
      }
    );
    state.room = data.room;
    state.itinerary = data.itinerary;
    state.highlightPlaceId = null;
    renderAll({ fitMap: true });
    showToast('🔓 已解除所有鎖定並恢復自動最佳排序！', 'success');
  } catch (err) {
    showToast(err.message || '解除鎖定失敗', 'error');
  } finally {
    state.isReordering = false;
    el.btnResetLocks.disabled = false;
  }
}

function bindEvents() {
  // Topbar buttons
  document.getElementById('btn-switch-user').addEventListener('click', () => openJoinModal(true));
  document.getElementById('btn-invite').addEventListener('click', openInviteModal);
  document.getElementById('btn-settings').addEventListener('click', openSettingsModal);
  document.getElementById('btn-edit-hotel').addEventListener('click', openHotelModal);

  // Reset locks & AI optimize button & modal
  el.btnResetLocks?.addEventListener('click', resetAllLocks);
  el.btnAiOptimize.addEventListener('click', triggerAiOptimize);
  el.btnCloseAi.addEventListener('click', closeAiModal);
  el.btnAiCancel.addEventListener('click', closeAiModal);
  el.btnAiApply.addEventListener('click', applyPendingAiSchedule);
  el.aiModal.addEventListener('click', (e) => {
    if (e.target === el.aiModal) closeAiModal();
  });

  // Join modal
  el.btnCloseJoin.addEventListener('click', () => el.joinModal.classList.add('hidden'));
  el.btnModeNew.addEventListener('click', () => setJoinStep('new'));
  el.btnModeExisting.addEventListener('click', () => setJoinStep('existing'));
  el.btnBackFromExisting.addEventListener('click', () => setJoinStep('choice'));
  el.btnBackFromNew.addEventListener('click', () => setJoinStep('choice'));
  el.existingMembersList.addEventListener('click', async (e) => {
    if (e.target.closest('#btn-empty-create-new')) {
      setJoinStep('new');
      return;
    }
    const btn = e.target.closest('.existing-member-btn');
    if (!btn) return;
    const member = (state.room?.members || [])[Number(btn.dataset.memberIdx)];
    if (!member) return;
    try {
      await completeMemberLogin(
        { name: member.name, emoji: member.emoji, color: member.color },
        { isReturning: true }
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  el.joinNameInput.addEventListener('input', () => {
    el.joinNameWarning.classList.add('hidden');
  });
  el.emojiPicker.addEventListener('click', (e) => {
    const btn = e.target.closest('.emoji-choice');
    if (!btn) return;
    state.joinFormEmoji = btn.dataset.emoji;
    el.emojiPicker.querySelectorAll('.emoji-choice').forEach((b) => b.classList.toggle('selected', b === btn));
  });
  el.colorPicker.addEventListener('click', (e) => {
    const btn = e.target.closest('.color-choice');
    if (!btn) return;
    state.joinFormColor = btn.dataset.color;
    el.colorPicker.querySelectorAll('.color-choice').forEach((b) => b.classList.toggle('selected', b === btn));
  });
  el.joinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = el.joinNameInput.value.trim();
    if (!name) return;

    const existing = (state.room?.members || []).find(
      (m) => m.name.trim().toLowerCase() === name.toLowerCase()
    );
    if (existing) {
      el.joinNameWarning.textContent = `「${existing.name}」已經是舊成員囉！請點上方「返回選擇身分 → 我是舊成員」直接登入，或輸入不同的名字。`;
      el.joinNameWarning.classList.remove('hidden');
      return;
    }

    const member = { name, emoji: state.joinFormEmoji, color: state.joinFormColor };
    try {
      await completeMemberLogin(member, { isReturning: false });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Hotel modal
  document.getElementById('btn-close-hotel').addEventListener('click', () => el.hotelModal.classList.add('hidden'));
  el.btnPickHotelMap.addEventListener('click', () => {
    el.hotelModal.classList.add('hidden');
    setMapPickMode('hotel');
  });
  el.btnResolveHotel.addEventListener('click', async () => {
    const text = el.hotelSearchInput.value.trim();
    if (!text) return;
    el.btnResolveHotel.disabled = true;
    try {
      const resolved = await apiJson('/api/resolve-gmap', {
        method: 'POST',
        body: JSON.stringify({ input: text }),
      });
      await updateHotel(resolved.place);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      el.btnResolveHotel.disabled = false;
    }
  });
  el.hotelSuggestions.addEventListener('click', async (e) => {
    const btn = e.target.closest('.hotel-suggestion-btn');
    if (!btn) return;
    const hub = el.hotelSuggestions._hubs?.[Number(btn.dataset.hubIdx)];
    if (!hub) return;
    await updateHotel(hub);
  });

  // Invite modal
  document.getElementById('btn-close-invite').addEventListener('click', () => el.inviteModal.classList.add('hidden'));
  document.getElementById('btn-copy-current').addEventListener('click', async () => {
    await navigator.clipboard?.writeText(el.inviteCurrentUrl.value).catch(() => {});
    showToast('已複製房間分享連結！', 'success');
  });
  el.inviteLanList.addEventListener('click', async (e) => {
    const btn = e.target.closest('.copy-lan-btn');
    if (!btn) return;
    await navigator.clipboard?.writeText(btn.dataset.copyVal).catch(() => {});
    showToast('已複製同 Wi-Fi 分享網址！', 'success');
  });

  // Settings modal
  document.getElementById('btn-close-settings').addEventListener('click', () => el.settingsModal.classList.add('hidden'));
  el.settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const gmapKey = document.getElementById('setting-gmap-key').value.trim();
    if (gmapKey) {
      localStorage.setItem(STORAGE_GMAP_KEY, gmapKey);
    } else {
      localStorage.removeItem(STORAGE_GMAP_KEY);
    }

    try {
      const data = await apiJson(`/api/rooms/${encodeURIComponent(roomId)}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: document.getElementById('setting-title').value.trim(),
          updatedBy: state.currentUser?.name || '旅伴',
          schedule: {
            arrivalTimeMin: parseTimeToMin(document.getElementById('setting-arrival-time').value),
            immigrationBufferMin: Number(document.getElementById('setting-immigration-min').value),
            checkInDurationMin: Number(document.getElementById('setting-checkin-min').value),
            departureTimeMin: parseTimeToMin(document.getElementById('setting-departure-time').value),
            airportBufferMin: Number(document.getElementById('setting-airport-buffer').value),
            dayStartMin: parseTimeToMin(document.getElementById('setting-day-start').value),
            dayEndMin: parseTimeToMin(document.getElementById('setting-day-end').value),
          },
        }),
      });
      state.room = data.room;
      state.itinerary = data.itinerary;
      el.settingsModal.classList.add('hidden');
      renderAll();
      showToast('已更新行程設定並重新計算最佳順序！', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Place search & Google Maps URL input
  el.placeInput.addEventListener('input', () => {
    const val = el.placeInput.value;
    el.btnClearInput.classList.toggle('hidden', !val);
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => searchPlacesForAutocomplete(val), 240);
  });

  el.placeInput.addEventListener('paste', (e) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (/https?:\/\//i.test(pasted)) {
      setTimeout(() => resolveInputAndStage(el.placeInput.value), 50);
    }
  });

  el.placeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el.searchDropdown.classList.add('hidden');
      resolveInputAndStage(el.placeInput.value);
    }
  });

  el.btnClearInput.addEventListener('click', () => {
    el.placeInput.value = '';
    el.btnClearInput.classList.add('hidden');
    el.searchDropdown.classList.add('hidden');
  });

  el.searchDropdown.addEventListener('click', (e) => {
    const item = e.target.closest('.search-item');
    if (!item || item.dataset.resultIdx === undefined) return;
    const hit = el.searchDropdown._results?.[Number(item.dataset.resultIdx)];
    if (hit) stagePlace(hit);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-input-wrap')) {
      el.searchDropdown.classList.add('hidden');
    }
  });

  el.btnResolveInput.addEventListener('click', () => resolveInputAndStage(el.placeInput.value));

  el.btnPickOnMap.addEventListener('click', () => {
    if (state.pickMode === 'place') {
      clearMapPickMode();
    } else {
      setMapPickMode('place');
    }
  });
  el.btnCancelMapPick.addEventListener('click', clearMapPickMode);
  el.btnFitMap.addEventListener('click', () => mapCtrl.fitBounds({ includeAirport: false }));
  if (el.mapStyleSelect) {
    const validStyles = ['osm', 'gsi_pale', 'gsi', 'gsi_photo'];
    const rawSaved = localStorage.getItem(STORAGE_MAP_STYLE_KEY);
    const savedStyle = validStyles.includes(rawSaved) ? rawSaved : 'osm';
    localStorage.setItem(STORAGE_MAP_STYLE_KEY, savedStyle);
    el.mapStyleSelect.value = savedStyle;
    mapCtrl.setTileStyle(savedStyle);
    el.mapStyleSelect.addEventListener('change', (e) => {
      const style = e.target.value;
      localStorage.setItem(STORAGE_MAP_STYLE_KEY, style);
      mapCtrl.setTileStyle(style);
    });
  }

  el.btnCancelStaged.addEventListener('click', clearStagedPlace);
  el.btnConfirmAdd.addEventListener('click', async () => {
    if (!state.stagedPlace) return;
    el.btnConfirmAdd.disabled = true;
    try {
      await addPlaceToTrip({
        ...state.stagedPlace,
        name: el.stagedName.value.trim() || state.stagedPlace.name,
        durationMin: Number(el.stagedDuration.value),
        timePref: el.stagedTimePref.value,
        pinnedDay: el.stagedPinnedDay.value ? Number(el.stagedPinnedDay.value) : null,
        notes: el.stagedNotes.value.trim(),
      });
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      el.btnConfirmAdd.disabled = false;
    }
  });

  // Quick chips
  el.btnToggleQuick.addEventListener('click', () => {
    state.quickExpanded = !state.quickExpanded;
    renderQuickChips();
  });
  el.quickChipsList.addEventListener('click', async (e) => {
    const chip = e.target.closest('.quick-chip');
    if (!chip) return;
    const spot = QUICK_POPULAR_SPOTS[Number(chip.dataset.quickIdx)];
    if (!spot) return;
    try {
      await addPlaceToTrip(spot);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Day tabs
  el.dayTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.day-tab');
    if (!tab) return;
    state.selectedDay = tab.dataset.day === 'all' ? 'all' : Number(tab.dataset.day);
    renderDayTabs();
    renderTimeline();
    mapCtrl.update(state.itinerary, state.room.hotel, state.selectedDay, { shouldFit: true });
  });

  // Timeline & Unscheduled delegation
  const handleTimelineClick = async (e) => {
    const voteBtn = e.target.closest('[data-action="vote"]');
    if (voteBtn) {
      e.stopPropagation();
      if (!(await ensureJoinedBeforeAction())) return;
      const placeId = voteBtn.dataset.placeId;
      try {
        const data = await apiJson(
          `/api/rooms/${encodeURIComponent(roomId)}/places/${encodeURIComponent(placeId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ toggleVoteBy: state.currentUser.name }),
          }
        );
        state.room = data.room;
        state.itinerary = data.itinerary;
        renderAll();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const delBtn = e.target.closest('[data-action="delete"]');
    if (delBtn) {
      e.stopPropagation();
      const placeId = delBtn.dataset.placeId;
      try {
        const actor = encodeURIComponent(state.currentUser?.name || '旅伴');
        const data = await apiJson(
          `/api/rooms/${encodeURIComponent(roomId)}/places/${encodeURIComponent(placeId)}?actor=${actor}`,
          { method: 'DELETE' }
        );
        state.room = data.room;
        state.itinerary = data.itinerary;
        renderAll({ fitMap: true });
        showToast('已移除景點並重新計算最佳順序');
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const moveBtn = e.target.closest('[data-action="move-up"], [data-action="move-down"]');
    if (moveBtn) {
      e.stopPropagation();
      const dayNum = Number(moveBtn.dataset.day);
      const placeId = moveBtn.dataset.placeId;
      const dayObj = state.itinerary?.days?.find((d) => d.day === dayNum);
      if (!dayObj) return;
      const ids = dayObj.stops.map((s) => s.id);
      const idx = ids.indexOf(placeId);
      const targetIdx = moveBtn.dataset.action === 'move-up' ? idx - 1 : idx + 1;
      if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
      const nextIds = [...ids];
      [nextIds[idx], nextIds[targetIdx]] = [nextIds[targetIdx], nextIds[idx]];
      await reorderDayStops(dayNum, nextIds, placeId);
      return;
    }

    const resetOrderBtn = e.target.closest('[data-action="reset-day-order"]');
    if (resetOrderBtn) {
      e.stopPropagation();
      await resetDayOrder(Number(resetOrderBtn.dataset.day));
      return;
    }

    const card = e.target.closest('.place-card');
    if (card && !e.target.closest('select, button, a, .drag-handle, .place-card-controls')) {
      const placeId = card.dataset.placeId;
      state.activePlaceId = placeId;
      renderTimeline();
      mapCtrl.focusPlace(placeId);
      if (window.innerWidth <= 980) {
        switchMobileView('map');
      }
    }
  };

  const handleTimelineChange = async (e) => {
    const select = e.target.closest('.inline-select');
    if (!select) return;
    const placeId = select.dataset.placeId;
    const field = select.dataset.field;
    let value = select.value;
    if (field === 'durationMin') value = Number(value);
    if (field === 'pinnedDay') value = value ? Number(value) : null;

    try {
      const data = await apiJson(
        `/api/rooms/${encodeURIComponent(roomId)}/places/${encodeURIComponent(placeId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            [field]: value,
            updatedBy: state.currentUser?.name || '旅伴',
          }),
        }
      );
      state.room = data.room;
      state.itinerary = data.itinerary;
      state.highlightPlaceId = placeId;
      renderAll({ fitMap: true });
      showToast('已更新並重新最佳化行程順序！', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  el.timelineContainer.addEventListener('click', handleTimelineClick);
  el.timelineContainer.addEventListener('change', handleTimelineChange);
  el.unscheduledContainer.addEventListener('click', handleTimelineClick);
  el.unscheduledContainer.addEventListener('change', handleTimelineChange);

  // Desktop HTML5 drag-and-drop & mobile touch-handle drag for intra-day reordering
  let dragState = null;
  let dropTarget = null;
  let lastMouseDownTarget = null;
  let touchDrag = null;

  const clearDragIndicators = () => {
    el.timelineContainer
      .querySelectorAll('.place-card.drag-over-before, .place-card.drag-over-after, .place-card.dragging')
      .forEach((node) => {
        node.classList.remove('drag-over-before', 'drag-over-after', 'dragging');
      });
  };

  const clearDropTargetIndicators = () => {
    el.timelineContainer
      .querySelectorAll('.place-card.drag-over-before, .place-card.drag-over-after')
      .forEach((node) => {
        node.classList.remove('drag-over-before', 'drag-over-after');
      });
  };

  const cleanupDragState = () => {
    dragState = null;
    dropTarget = null;
    lastMouseDownTarget = null;
    clearDragIndicators();
  };

  el.timelineContainer.addEventListener('mousedown', (e) => {
    lastMouseDownTarget = e.target;
  });

  document.addEventListener('mouseup', () => {
    lastMouseDownTarget = null;
  });

  el.timelineContainer.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.place-card.is-draggable');
    if (!card) return;
    if (lastMouseDownTarget && lastMouseDownTarget.closest('select, button, a, input, textarea')) {
      e.preventDefault();
      return;
    }
    const listEl = card.closest('.day-timeline-list');
    if (!listEl) return;
    dragState = {
      placeId: card.dataset.placeId,
      dayNum: Number(card.dataset.day),
      listEl,
    };
    dropTarget = null;
    card.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragState.placeId);
    }
  });

  el.timelineContainer.addEventListener('dragover', (e) => {
    if (!dragState) return;
    const listEl = e.target.closest('.day-timeline-list');
    if (!listEl || Number(listEl.dataset.day) !== dragState.dayNum) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const resolved = resolveDropPosition(listEl, e.clientY, dragState.placeId);
    clearDropTargetIndicators();
    if (resolved) {
      resolved.card.classList.add(resolved.position === 'before' ? 'drag-over-before' : 'drag-over-after');
      dropTarget = resolved;
    } else {
      dropTarget = null;
    }
  });

  el.timelineContainer.addEventListener('drop', async (e) => {
    if (!dragState) return;
    const activeDrag = dragState;
    const listEl = e.target.closest('.day-timeline-list') || activeDrag.listEl;
    if (!listEl || Number(listEl.dataset.day) !== activeDrag.dayNum) {
      cleanupDragState();
      return;
    }
    e.preventDefault();
    const resolved =
      (e.clientY > 0 ? resolveDropPosition(listEl, e.clientY, activeDrag.placeId) : null) ||
      dropTarget ||
      resolveDropPosition(listEl, e.clientY, activeDrag.placeId);
    cleanupDragState();
    if (!resolved) return;

    const dayObj = state.itinerary?.days?.find((d) => d.day === activeDrag.dayNum);
    if (!dayObj) return;
    const currentIds = dayObj.stops.map((s) => s.id);
    const nextIds = computeReorderedIds(currentIds, activeDrag.placeId, resolved.placeId, resolved.position);
    if (!arraysEqual(currentIds, nextIds)) {
      await reorderDayStops(activeDrag.dayNum, nextIds, activeDrag.placeId);
    }
  });

  el.timelineContainer.addEventListener('dragend', cleanupDragState);

  el.timelineContainer.addEventListener(
    'touchstart',
    (e) => {
      const handle = e.target.closest('.drag-handle');
      if (!handle || e.touches.length !== 1) return;
      const card = handle.closest('.place-card.is-draggable');
      const listEl = card?.closest('.day-timeline-list');
      if (!card || !listEl) return;
      touchDrag = {
        placeId: card.dataset.placeId,
        dayNum: Number(card.dataset.day),
        listEl,
        card,
        target: null,
      };
      card.classList.add('dragging');
    },
    { passive: true }
  );

  el.timelineContainer.addEventListener(
    'touchmove',
    (e) => {
      if (!touchDrag || e.touches.length !== 1) return;
      e.preventDefault();
      const touch = e.touches[0];
      const resolved = resolveDropPosition(touchDrag.listEl, touch.clientY, touchDrag.placeId);
      clearDropTargetIndicators();
      if (resolved) {
        resolved.card.classList.add(resolved.position === 'before' ? 'drag-over-before' : 'drag-over-after');
        touchDrag.target = resolved;
      } else {
        touchDrag.target = null;
      }
    },
    { passive: false }
  );

  const handleTouchFinish = async (e) => {
    if (!touchDrag) return;
    const activeTouch = touchDrag;
    touchDrag = null;
    clearDropTargetIndicators();
    activeTouch.card.classList.remove('dragging');
    if (e.type === 'touchcancel' || !activeTouch.target) return;

    const dayObj = state.itinerary?.days?.find((d) => d.day === activeTouch.dayNum);
    if (!dayObj) return;
    const currentIds = dayObj.stops.map((s) => s.id);
    const nextIds = computeReorderedIds(
      currentIds,
      activeTouch.placeId,
      activeTouch.target.placeId,
      activeTouch.target.position
    );
    if (!arraysEqual(currentIds, nextIds)) {
      await reorderDayStops(activeTouch.dayNum, nextIds, activeTouch.placeId);
    }
  };

  el.timelineContainer.addEventListener('touchend', handleTouchFinish);
  el.timelineContainer.addEventListener('touchcancel', handleTouchFinish);

  // Mobile tabs
  el.tabMobileList.addEventListener('click', () => switchMobileView('list'));
  el.tabMobileMap.addEventListener('click', () => switchMobileView('map'));
}

async function init() {
  renderLegend();
  renderQuickChips();
  bindEvents();

  try {
    const info = await apiJson('/api/info').catch(() => null);
    if (info?.realtime === 'ws') {
      state.realtimeMode = 'ws';
    }

    const data = await apiJson(`/api/rooms/${encodeURIComponent(roomId)}`);
    state.room = data.room;
    state.itinerary = data.itinerary;
    state.onlineMembers = data.onlineMembers || [];
    renderAll({ fitMap: true });

    connectRealtime();
    openJoinModal(false);
  } catch (err) {
    showToast(`無法載入行程資料：${err.message}`, 'error');
  }
}

init();
