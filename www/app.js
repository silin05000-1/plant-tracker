'use strict';

(() => {
  const STORAGE_KEY = 'plantTrackerData.v1';
  const FREE_LIMIT = 4;
  const MAX_HISTORY = 50;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const AD_DURATION_MS = 2000;

  const state = {
    plants: [],
    extraSlots: 0,
  };

  let editingId = null;
  let pendingPhoto = null;
  let pendingPhotoCreated = false;
  let detailPlantId = null;
  let pendingGrowthPhotoBlob = null;
  let pendingGrowthPhotoUrl = null;
  let toastTimer = null;
  let adWatching = false;
  let adIntervalId = null;
  let adStartedAt = 0;

  const els = {
    plantList: document.getElementById('plantList'),
    emptyState: document.getElementById('emptyState'),
    emptyAddBtn: document.getElementById('emptyAddBtn'),
    addPlantBtn: document.getElementById('addPlantBtn'),
    slotCounter: document.getElementById('slotCounter'),
    plantCountLabel: document.getElementById('plantCountLabel'),
    dueSummary: document.getElementById('dueSummary'),
    dueSummaryTitle: document.getElementById('dueSummaryTitle'),
    dueSummaryText: document.getElementById('dueSummaryText'),

    plantModal: document.getElementById('plantModal'),
    plantDetailModal: document.getElementById('plantDetailModal'),
    plantDetailTitle: document.getElementById('plantDetailTitle'),
    plantDetailStatus: document.getElementById('plantDetailStatus'),
    plantDetailInfo: document.getElementById('plantDetailInfo'),
    plantDetailPhoto: document.getElementById('plantDetailPhoto'),
    plantDetailGrowthList: document.getElementById('plantDetailGrowthList'),
    plantDetailGrowthEmpty: document.getElementById('plantDetailGrowthEmpty'),
    growthAddBtn: document.getElementById('growthAddBtn'),
    growthCompareBtn: document.getElementById('growthCompareBtn'),
    plantDetailEditBtn: document.getElementById('plantDetailEditBtn'),
    plantDetailWaterBtn: document.getElementById('plantDetailWaterBtn'),
    plantDetailDeleteBtn: document.getElementById('plantDetailDeleteBtn'),
    plantDetailCover: document.getElementById('plantDetailCover'),
    growthPhotoModal: document.getElementById('growthPhotoModal'),
    growthPhotoInput: document.getElementById('growthPhotoInput'),
    growthCaption: document.getElementById('growthCaption'),
    growthPhotoPreview: document.getElementById('growthPhotoPreview'),
    growthPhotoError: document.getElementById('growthPhotoError'),
    saveGrowthPhotoBtn: document.getElementById('saveGrowthPhotoBtn'),
    compareModal: document.getElementById('compareModal'),
    compareDays: document.getElementById('compareDays'),
    compareBeforeImage: document.getElementById('compareBeforeImage'),
    compareAfterImage: document.getElementById('compareAfterImage'),
    compareBeforeDate: document.getElementById('compareBeforeDate'),
    compareAfterDate: document.getElementById('compareAfterDate'),
    compareBeforeCaption: document.getElementById('compareBeforeCaption'),
    compareAfterCaption: document.getElementById('compareAfterCaption'),
    formTitle: document.getElementById('formTitle'),
    plantForm: document.getElementById('plantForm'),
    plantName: document.getElementById('plantName'),
    waterInterval: document.getElementById('waterInterval'),
    fertInterval: document.getElementById('fertInterval'),
    plantNote: document.getElementById('plantNote'),
    photoInput: document.getElementById('photoInput'),
    photoPreview: document.getElementById('photoPreview'),
    removePhotoBtn: document.getElementById('removePhotoBtn'),
    formError: document.getElementById('formError'),
    historyBlock: document.getElementById('historyBlock'),
    historyList: document.getElementById('historyList'),
    savePlantBtn: document.getElementById('savePlantBtn'),
    deletePlantBtn: document.getElementById('deletePlantBtn'),

    adModal: document.getElementById('adModal'),
    adSlotInfo: document.getElementById('adSlotInfo'),
    watchAdBtn: document.getElementById('watchAdBtn'),
    adLaterBtn: document.getElementById('adLaterBtn'),
    adProgress: document.getElementById('adProgress'),
    adProgressBar: document.getElementById('adProgressBar'),
    adHint: document.getElementById('adHint'),

    toast: document.getElementById('toast'),
  };

  /* ------------------------------------------------------------------ */
  /* Date helpers                                                        */
  /* ------------------------------------------------------------------ */

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function toISODate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function todayISO() {
    return toISODate(new Date());
  }

  function isoDaysAgo(days) {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - days);
    return toISODate(date);
  }

  function parseISODate(value) {
    if (typeof value !== 'string') return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  function isValidISODate(value) {
    return parseISODate(value) !== null;
  }

  function daysBetweenISO(fromISO, toISO) {
    const from = parseISODate(fromISO);
    const to = parseISODate(toISO);
    if (!from || !to) return 0;

    const fromUTC = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const toUTC = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((toUTC - fromUTC) / DAY_MS);
  }

  function formatDate(iso) {
    const date = parseISODate(iso);
    if (!date) return iso;

    const options = { day: 'numeric', month: 'long' };
    if (date.getFullYear() !== new Date().getFullYear()) {
      options.year = 'numeric';
    }

    try {
      return new Intl.DateTimeFormat('ru-RU', options).format(date);
    } catch (error) {
      return toISODate(date);
    }
  }

  function relativeDay(iso) {
    const diff = daysBetweenISO(iso, todayISO());
    if (diff === 0) return 'сегодня';
    if (diff === 1) return 'вчера';
    if (diff > 1) return `${diff} ${daysWord(diff)} назад`;
    return 'позже';
  }

  function parseAnyDate(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
    if (typeof value !== 'string') return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function toGrowthISO(value) {
    const date = parseAnyDate(value);
    if (!date) return new Date().toISOString();
    // Existing YYYY-MM-DD values are interpreted at local noon to avoid timezone shifts.
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const local = parseISODate(value);
      if (local) {
        local.setHours(12, 0, 0, 0);
        return local.toISOString();
      }
    }
    return date.toISOString();
  }

  function formatGrowthDate(value) {
    const date = parseAnyDate(value);
    if (!date) return String(value || '');
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(date);
    } catch (error) {
      return date.toISOString().slice(0, 10);
    }
  }

  function daysBetweenDates(fromValue, toValue) {
    const from = parseAnyDate(fromValue);
    const to = parseAnyDate(toValue);
    if (!from || !to) return 0;
    const fromUTC = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const toUTC = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((toUTC - fromUTC) / DAY_MS);
  }

  /* ------------------------------------------------------------------ */
  /* Russian plurals                                                     */
  /* ------------------------------------------------------------------ */

  function plural(count, one, few, many) {
    const abs = Math.abs(count) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  }

  function daysWord(count) {
    return plural(count, 'день', 'дня', 'дней');
  }

  function plantsWord(count) {
    return plural(count, 'растение', 'растения', 'растений');
  }

  /* ------------------------------------------------------------------ */
  /* Plant logic                                                         */
  /* ------------------------------------------------------------------ */

  function clampInt(value, min, max, fallback) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function getLimit() {
    return FREE_LIMIT + Math.max(0, Number(state.extraSlots) || 0);
  }

  function getWaterStatus(plant) {
    const interval = Math.max(1, Number(plant.waterInterval) || 1);
    const since = plant.lastWatered
      ? Math.max(0, daysBetweenISO(plant.lastWatered, todayISO()))
      : interval;
    const left = interval - since;

    if (left <= 0) {
      const overdue = Math.abs(left);
      return {
        key: overdue === 0 ? 'today' : 'overdue',
        left,
        overdue,
        group: 0,
        label:
          overdue === 0
            ? 'Полить сегодня'
            : `Просрочено на ${overdue} ${daysWord(overdue)}`,
      };
    }

    return {
      key: 'ok',
      left,
      overdue: 0,
      group: 1,
      label: `Через ${left} ${daysWord(left)}`,
    };
  }

  function getFeedInfo(plant) {
    const interval = Math.max(0, Number(plant.fertInterval) || 0);
    if (!interval) return null;

    const since = plant.lastFertilized
      ? Math.max(0, daysBetweenISO(plant.lastFertilized, todayISO()))
      : interval;

    return {
      interval,
      left: interval - since,
      due: since >= interval,
    };
  }

  function comparePlants(a, b) {
    const statusA = getWaterStatus(a);
    const statusB = getWaterStatus(b);

    if (statusA.group !== statusB.group) return statusA.group - statusB.group;
    if (statusA.left !== statusB.left) return statusA.left - statusB.left;

    return a.name.localeCompare(b.name, 'ru');
  }

  /* ------------------------------------------------------------------ */
  /* Local notifications (Capacitor)                                     */
  /* ------------------------------------------------------------------ */

  function isNativePlatform() {
    return Boolean(
      window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform()
    );
  }

  function getLocalNotifications() {
    if (!isNativePlatform()) return null;
    const plugins = window.Capacitor.Plugins;
    return plugins && plugins.LocalNotifications
      ? plugins.LocalNotifications
      : null;
  }

  /**
   * Стабильный 32-битный ID уведомления для растения.
   * Хэш от id не меняется между запусками, поэтому старое уведомление
   * всегда можно отменить, даже если приложение было перезапущено.
   */
  function notificationIdForPlant(plant) {
    const source = String(plant.id || plant.name || 'plant');
    let hash = 2166136261;

    for (let index = 0; index < source.length; index += 1) {
      hash ^= source.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }

    return (Math.abs(hash) % 2147483646) + 1;
  }

  /**
   * Ближайшая дата полива в 10:00.
   * Для просроченного растения планируем ближайшие 10:00,
   * чтобы напоминание не оказалось в прошлом и не потерялось.
   */
  function getNextWateringDate(plant) {
    const interval = Math.max(1, Number(plant.waterInterval) || 1);
    const lastWatered = parseISODate(plant.lastWatered) || new Date();
    const target = new Date(
      lastWatered.getFullYear(),
      lastWatered.getMonth(),
      lastWatered.getDate() + interval,
      10,
      0,
      0,
      0
    );
    const now = new Date();

    if (target.getTime() > now.getTime()) return target;

    const next = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      10,
      0,
      0,
      0
    );

    if (next.getTime() <= now.getTime()) {
      next.setDate(next.getDate() + 1);
    }

    return next;
  }

  async function ensureNotificationPermission() {
    const localNotifications = getLocalNotifications();
    if (!localNotifications) return false;

    try {
      let permission = await localNotifications.checkPermissions();

      if (permission.display !== 'granted') {
        permission = await localNotifications.requestPermissions();
      }

      return permission.display === 'granted';
    } catch (error) {
      console.warn('Не удалось запросить разрешение на уведомления:', error);
      return false;
    }
  }

  async function cancelPlantNotification(plant) {
    const localNotifications = getLocalNotifications();
    if (!localNotifications) return;

    try {
      await localNotifications.cancel({
        notifications: [{ id: notificationIdForPlant(plant) }],
      });
    } catch (error) {
      // Уведомления могло не быть — это не ошибка для пользователя.
      console.warn('Не удалось отменить уведомление растения:', error);
    }
  }

  async function schedulePlantNotification(plant, permissionAlreadyGranted = false) {
    const localNotifications = getLocalNotifications();
    if (!localNotifications) return false;

    const id = notificationIdForPlant(plant);

    try {
      await localNotifications.cancel({ notifications: [{ id }] });
    } catch (error) {
      console.warn('Не удалось отменить старое уведомление:', error);
    }

    const granted =
      permissionAlreadyGranted || (await ensureNotificationPermission());
    if (!granted) return false;

    try {
      await localNotifications.schedule({
        notifications: [
          {
            id,
            title: 'Трекер полива',
            body: `Пора полить: ${plant.name}`,
            schedule: {
              at: getNextWateringDate(plant),
              allowWhileIdle: true,
            },
            extra: { plantId: plant.id },
          },
        ],
      });
      return true;
    } catch (error) {
      console.warn('Не удалось запланировать уведомление:', error);
      return false;
    }
  }

  async function syncNotificationsOnStartup() {
    const localNotifications = getLocalNotifications();
    if (!localNotifications) return;

    const granted = await ensureNotificationPermission();
    if (!granted) return;

    for (const plant of state.plants) {
      await schedulePlantNotification(plant, true);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Storage                                                             */
  /* ------------------------------------------------------------------ */

  function makeId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return `plant-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function normalizeGrowthEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const photoId = typeof raw.photoId === 'string' && raw.photoId ? raw.photoId : null;
    if (!photoId) return null;

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
      photoId,
      date: toGrowthISO(raw.date || raw.createdAt || new Date().toISOString()),
      caption: String(raw.caption || '').slice(0, 80),
    };
  }

  function sortGrowthLog(log) {
    return [...log].sort((a, b) => {
      const dateA = parseAnyDate(a.date)?.getTime() || 0;
      const dateB = parseAnyDate(b.date)?.getTime() || 0;
      if (dateA !== dateB) return dateA - dateB;
      return String(a.id || '').localeCompare(String(b.id || ''), 'ru');
    });
  }

  function isLegacyImageData(value) {
    return typeof value === 'string' && /^data:image\//i.test(value);
  }

  async function normalizePlantAsync(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const name = String(raw.name || '').trim().slice(0, 40);
    if (!name) return null;

    const waterInterval = clampInt(raw.waterInterval, 1, 365, 7);
    const fertInterval = raw.fertInterval
      ? clampInt(raw.fertInterval, 1, 365, 0)
      : 0;

    const lastWatered = isValidISODate(raw.lastWatered)
      ? raw.lastWatered
      : todayISO();
    const lastFertilized = fertInterval
      ? isValidISODate(raw.lastFertilized)
        ? raw.lastFertilized
        : todayISO()
      : null;

    let history = Array.isArray(raw.history)
      ? raw.history.filter(isValidISODate).slice(0, MAX_HISTORY)
      : [];

    if (!history.includes(lastWatered)) {
      history.unshift(lastWatered);
    }
    history = history.slice(0, MAX_HISTORY);

    let growthLog = Array.isArray(raw.growthLog)
      ? raw.growthLog.map(normalizeGrowthEntry).filter(Boolean)
      : [];

    const rawPhotoId = typeof raw.photoId === 'string' && raw.photoId ? raw.photoId : null;
    const rawCoverPhotoId = typeof raw.coverPhotoId === 'string' && raw.coverPhotoId ? raw.coverPhotoId : null;
    const rawLegacyPhoto = isLegacyImageData(raw.image)
      ? raw.image
      : isLegacyImageData(raw.photo)
        ? raw.photo
        : null;

    let photoId = rawPhotoId || rawCoverPhotoId || null;
    let coverPhotoId = rawCoverPhotoId || rawPhotoId || null;

    // Soft migration: old base64 `image` / `photo` becomes first diary photo in IndexedDB.
    if (rawLegacyPhoto && window.PlantMedia) {
      const migratedPhotoId = makeId();
      const migrationDate = toGrowthISO(
        raw.createdAt || (isValidISODate(lastWatered) ? lastWatered : new Date().toISOString())
      );

      try {
        await window.PlantMedia.saveDataUrl(migratedPhotoId, rawLegacyPhoto, migrationDate);
        growthLog = sortGrowthLog([
          {
            id: makeId(),
            photoId: migratedPhotoId,
            date: migrationDate,
            caption: 'Первое фото',
          },
          ...growthLog,
        ]);
        photoId = migratedPhotoId;
        coverPhotoId = migratedPhotoId;
      } catch (error) {
        console.warn('Не удалось мигрировать старое фото в IndexedDB:', error);
      }
    }

    growthLog = sortGrowthLog(growthLog);
    const growthPhotoIds = new Set(growthLog.map((item) => item.photoId));

    if (growthPhotoIds.size && (!coverPhotoId || !growthPhotoIds.has(coverPhotoId))) {
      coverPhotoId = growthLog[growthLog.length - 1].photoId;
    }
    if (!coverPhotoId && photoId) coverPhotoId = photoId;
    photoId = coverPhotoId;

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
      name,
      // Media bytes are never stored in localStorage. `photo` / `image` are intentionally dropped.
      photoId,
      coverPhotoId,
      growthLog,
      waterInterval,
      fertInterval: fertInterval || null,
      lastWatered,
      lastFertilized,
      note: String(raw.note || '').slice(0, 240),
      history,
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    };
  }

  function persist() {
    try {
      // Strip any accidental media fields before writing localStorage.
      const plants = state.plants.map((plant) => ({
        id: plant.id,
        name: plant.name,
        photoId: plant.coverPhotoId || plant.photoId || null,
        coverPhotoId: plant.coverPhotoId || plant.photoId || null,
        growthLog: sortGrowthLog(plant.growthLog || []),
        waterInterval: plant.waterInterval,
        fertInterval: plant.fertInterval || null,
        lastWatered: plant.lastWatered,
        lastFertilized: plant.lastFertilized,
        note: plant.note || '',
        history: plant.history || [],
        createdAt: plant.createdAt || new Date().toISOString(),
      }));

      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 2,
          plants,
          extraSlots: state.extraSlots,
        })
      );
      return true;
    } catch (error) {
      console.error('Не удалось сохранить данные:', error);
      showToast('Не удалось сохранить: хранилище заполнено');
      return false;
    }
  }

  function seedDemo() {
    const watered = isoDaysAgo(7);

    state.plants = [
      {
        id: makeId(),
        name: 'Монстера',
        photoId: null,
        coverPhotoId: null,
        growthLog: [],
        waterInterval: 7,
        fertInterval: 30,
        lastWatered: watered,
        lastFertilized: isoDaysAgo(12),
        note:
          'Тропическое растение. Яркий рассеянный свет, полив после просыхания верхнего слоя грунта.',
        history: [watered],
        createdAt: new Date().toISOString(),
      },
    ];
    state.extraSlots = 0;
    persist();
  }

  async function loadState() {
    let raw = null;

    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      console.warn('localStorage недоступен:', error);
    }

    if (!raw) {
      seedDemo();
      return;
    }

    try {
      const data = JSON.parse(raw);
      const rawPlants = Array.isArray(data.plants) ? data.plants : [];
      const plants = await Promise.all(rawPlants.map(normalizePlantAsync));
      state.plants = plants.filter(Boolean);
      state.extraSlots = clampInt(data.extraSlots, 0, 100, 0);

      // Rewrite after migration so no base64 remains in localStorage.
      persist();
    } catch (error) {
      console.warn('Повреждённые данные, создаём демо-растение:', error);
      state.plants = [];
      state.extraSlots = 0;
      seedDemo();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCoverPhotoId(plant) {
    if (plant.coverPhotoId) return plant.coverPhotoId;
    if (plant.photoId) return plant.photoId;
    const log = sortGrowthLog(plant.growthLog || []);
    return log.length ? log[log.length - 1].photoId : null;
  }

  async function setImageFromPhoto(image, photoId, alt = '') {
    if (!image || !photoId || !window.PlantMedia) return false;
    try {
      const url = await window.PlantMedia.getObjectUrl(photoId);
      if (!url) return false;
      // Avoid overwriting a newer photo if async image loading races.
      if (image.dataset.photoId && image.dataset.photoId !== photoId) return false;
      image.src = url;
      image.alt = alt;
      return true;
    } catch (error) {
      console.warn('Не удалось загрузить фото:', error);
      return false;
    }
  }

  async function hydratePhotos(root) {
    if (!root) return;
    const images = [...root.querySelectorAll('img[data-photo-id]')];
    await Promise.all(images.map(async (image) => {
      const photoId = image.dataset.photoId;
      if (!photoId) return;
      await setImageFromPhoto(image, photoId, image.dataset.alt || '');
    }));
  }

  function createCard(plant) {
    const status = getWaterStatus(plant);
    const feed = getFeedInfo(plant);
    const coverPhotoId = getCoverPhotoId(plant);
    const growthCount = (plant.growthLog || []).length;

    const card = document.createElement('article');
    card.className = `plant-card${
      status.key === 'overdue'
        ? ' is-overdue'
        : status.key === 'today'
          ? ' is-due'
          : ''
    }`;
    card.dataset.id = plant.id;

    const photoMarkup = coverPhotoId
      ? `<img data-photo-id="${escapeHtml(coverPhotoId)}" data-alt="${escapeHtml(plant.name)}" alt="" loading="lazy">`
      : '🌿';

    const feedMarkup = feed
      ? `<p class="card-meta">🌱 Подкормка раз в ${feed.interval} ${daysWord(
          feed.interval
        )}${feed.due ? ' · <span class="feed-due">пора</span>' : ''}</p>`
      : '';

    const noteMarkup = plant.note
      ? `<p class="card-note">${escapeHtml(plant.note)}</p>`
      : '';

    card.innerHTML = `
      <div class="card-head">
        <button class="plant-photo plant-photo-btn" type="button" data-action="detail" data-id="${escapeHtml(
          plant.id
        )}" aria-label="Открыть карточку и дневник роста: ${escapeHtml(plant.name)}">
          ${photoMarkup}
        </button>
        <div class="card-info">
          <div class="name-row">
            <h3 class="plant-name">
              <button class="plant-name-btn" type="button" data-action="detail" data-id="${escapeHtml(
                plant.id
              )}">${escapeHtml(plant.name)}</button>
            </h3>
            <button class="icon-btn" type="button" data-action="edit" data-id="${escapeHtml(
              plant.id
            )}" aria-label="Редактировать: ${escapeHtml(plant.name)}">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4.2L19.3 8.9a2.1 2.1 0 0 0 0-3L18.1 4.7a2.1 2.1 0 0 0-3 0L4 15.8V20z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M13.8 6l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>
            </button>
          </div>
          <span class="status-pill status-${status.key}">${status.label}</span>
          <p class="card-meta">💧 Полив раз в ${plant.waterInterval} ${daysWord(
            plant.waterInterval
          )}</p>
          ${feedMarkup}
          ${growthCount ? `<p class="card-meta">📷 Дневник роста: ${growthCount} ${plural(growthCount, 'фото', 'фото', 'фото')}</p>` : ''}
        </div>
      </div>
      ${noteMarkup}
      <div class="card-foot">
        <span class="last-watered">Последний полив: ${
          plant.lastWatered ? relativeDay(plant.lastWatered) : 'не было'
        }</span>
        <button class="water-btn" type="button" data-action="water" data-id="${escapeHtml(
          plant.id
        )}" aria-label="Отметить полив: ${escapeHtml(plant.name)}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2s6 6.4 6 10.4a6 6 0 1 1-12 0c0-4 6-10.4 6-10.4z" fill="currentColor"/></svg>
          Полил
        </button>
      </div>
    `;

    return card;
  }

  async function render() {
    const sorted = [...state.plants].sort(comparePlants);
    const fragment = document.createDocumentFragment();

    sorted.forEach((plant) => fragment.appendChild(createCard(plant)));
    els.plantList.replaceChildren(fragment);
    await hydratePhotos(els.plantList);

    const total = state.plants.length;
    const limit = getLimit();
    const dueCount = state.plants.filter(
      (plant) => getWaterStatus(plant).left <= 0
    ).length;
    const overdueCount = state.plants.filter(
      (plant) => getWaterStatus(plant).key === 'overdue'
    ).length;

    els.slotCounter.textContent = `${total} / ${limit}`;
    els.slotCounter.classList.toggle('is-full', total >= limit);
    els.slotCounter.title = state.extraSlots
      ? `Дополнительных слотов открыто: ${state.extraSlots}`
      : 'Бесплатных слотов: 4';

    els.plantCountLabel.textContent = `${total} ${plantsWord(total)}`;
    els.emptyState.hidden = total !== 0;
    els.plantList.hidden = total === 0;

    els.dueSummary.hidden = dueCount === 0;
    if (dueCount > 0) {
      els.dueSummaryTitle.textContent = `Пора полить: ${dueCount} ${plantsWord(
        dueCount
      )}`;
      els.dueSummaryText.textContent =
        overdueCount > 0
          ? 'Есть просроченные растения — начните с них.'
          : 'Отметьте полив, чтобы сбросить таймер.';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Plant form                                                          */
  /* ------------------------------------------------------------------ */

  async function updatePhotoPreview() {
    els.photoPreview.classList.remove('has-photo', 'is-loading');
    els.photoPreview.replaceChildren();

    if (pendingPhoto) {
      const image = document.createElement('img');
      image.dataset.photoId = pendingPhoto;
      image.alt = '';
      els.photoPreview.appendChild(image);
      els.photoPreview.classList.add('has-photo');
      els.removePhotoBtn.hidden = false;
      await setImageFromPhoto(image, pendingPhoto, 'Фото растения');
    } else {
      els.photoPreview.textContent = '🌿';
      els.removePhotoBtn.hidden = true;
    }
  }

  function renderHistory(plant) {
    els.historyList.replaceChildren();
    els.historyBlock.hidden = false;

    const history = (plant.history || []).slice(0, 6);

    if (history.length === 0) {
      const item = document.createElement('li');
      item.className = 'history-empty';
      item.textContent = 'Поливов пока нет';
      els.historyList.appendChild(item);
      return;
    }

    history.forEach((iso) => {
      const item = document.createElement('li');
      const date = document.createElement('strong');
      const relative = document.createElement('span');

      date.textContent = formatDate(iso);
      relative.textContent = relativeDay(iso);

      item.append(date, relative);
      els.historyList.appendChild(item);
    });
  }

  async function openForm(plantId) {
    editingId = plantId || null;
    const plant = editingId
      ? state.plants.find((item) => item.id === editingId)
      : null;

    if (editingId && !plant) {
      editingId = null;
    }

    els.plantForm.reset();
    els.formError.hidden = true;
    els.plantName.classList.remove('invalid');
    els.waterInterval.classList.remove('invalid');
    els.fertInterval.classList.remove('invalid');

    pendingPhotoCreated = false;

    if (plant) {
      els.formTitle.textContent = 'Редактировать растение';
      els.savePlantBtn.textContent = 'Сохранить изменения';
      els.deletePlantBtn.hidden = false;

      els.plantName.value = plant.name;
      els.waterInterval.value = plant.waterInterval;
      els.fertInterval.value = plant.fertInterval || '';
      els.plantNote.value = plant.note || '';

      pendingPhoto = getCoverPhotoId(plant);
      renderHistory(plant);
    } else {
      els.formTitle.textContent = 'Новое растение';
      els.savePlantBtn.textContent = 'Добавить растение';
      els.deletePlantBtn.hidden = true;
      els.historyBlock.hidden = true;

      els.waterInterval.value = '7';
      els.fertInterval.value = '';
      pendingPhoto = null;
    }

    els.photoInput.value = '';
    await updatePhotoPreview();

    els.plantModal.hidden = false;
    updateScrollLock();

    window.setTimeout(() => {
      els.plantName.focus({ preventScroll: true });
    }, 60);
  }

  async function closeForm() {
    els.plantModal.hidden = true;
    editingId = null;

    const pending = pendingPhoto;
    const created = pendingPhotoCreated;
    pendingPhoto = null;
    pendingPhotoCreated = false;

    if (created && pending && window.PlantMedia) {
      try {
        await window.PlantMedia.deletePhoto(pending);
      } catch (error) {
        console.warn('Не удалось удалить несохранённое фото:', error);
      }
    }
    updateScrollLock();
  }

  function showFormError(message, field) {
    els.formError.textContent = message;
    els.formError.hidden = false;
    if (field) {
      field.classList.add('invalid');
      field.focus({ preventScroll: true });
    }
  }

  function addGrowthEntryForPhoto(plant, photoId) {
    if (!photoId) return;
    if (!Array.isArray(plant.growthLog)) plant.growthLog = [];
    if (plant.growthLog.some((item) => item.photoId === photoId)) return;

    plant.growthLog.push({
      id: makeId(),
      photoId,
      date: new Date().toISOString(),
      caption: '',
    });
    plant.growthLog = sortGrowthLog(plant.growthLog);
  }

  async function savePlant(event) {
    event.preventDefault();

    const isEditing = Boolean(editingId);
    const name = els.plantName.value.trim();
    const waterValue = Number.parseInt(els.waterInterval.value, 10);
    const fertRaw = els.fertInterval.value.trim();
    const fertValue = fertRaw ? Number.parseInt(fertRaw, 10) : null;
    const note = els.plantNote.value.trim();

    els.formError.hidden = true;
    els.plantName.classList.remove('invalid');
    els.waterInterval.classList.remove('invalid');
    els.fertInterval.classList.remove('invalid');

    if (!name) {
      showFormError('Введите название растения.', els.plantName);
      return;
    }

    if (!Number.isFinite(waterValue) || waterValue < 1 || waterValue > 365) {
      showFormError('Интервал полива — целое число от 1 до 365 дней.', els.waterInterval);
      return;
    }

    if (
      fertRaw &&
      (!Number.isFinite(fertValue) || fertValue < 1 || fertValue > 365)
    ) {
      showFormError(
        'Интервал подкормки — целое число от 1 до 365 дней или пустое поле.',
        els.fertInterval
      );
      return;
    }

    if (!isEditing && state.plants.length >= getLimit()) {
      closeForm();
      openAdModal();
      return;
    }

    const today = todayISO();
    const selectedPhotoId = pendingPhoto || null;

    if (isEditing) {
      const plant = state.plants.find((item) => item.id === editingId);
      if (!plant) {
        closeForm();
        return;
      }

      plant.name = name;
      plant.waterInterval = waterValue;
      plant.fertInterval = fertValue;
      plant.note = note;

      if (selectedPhotoId) addGrowthEntryForPhoto(plant, selectedPhotoId);
      plant.photoId = selectedPhotoId;
      plant.coverPhotoId = selectedPhotoId;

      if (fertValue) {
        if (!plant.lastFertilized) plant.lastFertilized = today;
      } else {
        plant.lastFertilized = null;
      }

      persist();
      pendingPhotoCreated = false;
      await render();
      closeForm();
      showToast('Изменения сохранены');
      void schedulePlantNotification(plant);
      return;
    }

    const newPlant = {
      id: makeId(),
      name,
      photoId: selectedPhotoId,
      coverPhotoId: selectedPhotoId,
      growthLog: [],
      waterInterval: waterValue,
      fertInterval: fertValue,
      lastWatered: today,
      lastFertilized: fertValue ? today : null,
      note,
      history: [today],
      createdAt: new Date().toISOString(),
    };

    if (selectedPhotoId) addGrowthEntryForPhoto(newPlant, selectedPhotoId);

    state.plants.unshift(newPlant);

    persist();
    pendingPhotoCreated = false;
    await render();
    closeForm();
    showToast(`«${name}» добавлено`);
    void schedulePlantNotification(newPlant);
  }

  function getPlantPhotoIds(plant) {
    const ids = new Set();
    if (plant.photoId) ids.add(plant.photoId);
    if (plant.coverPhotoId) ids.add(plant.coverPhotoId);
    for (const item of plant.growthLog || []) {
      if (item.photoId) ids.add(item.photoId);
    }
    return [...ids];
  }

  async function deletePlantMedia(photoIds, remainingPlants) {
    if (!window.PlantMedia || !photoIds.length) return;
    const referenced = new Set();
    for (const plant of remainingPlants) {
      for (const id of getPlantPhotoIds(plant)) referenced.add(id);
    }
    const orphaned = photoIds.filter((id) => !referenced.has(id));
    try {
      await window.PlantMedia.deletePhotos(orphaned);
    } catch (error) {
      console.warn('Не удалось удалить фото растения из IndexedDB:', error);
    }
  }

  async function deletePlant() {
    const plantId = editingId || detailPlantId;
    if (!plantId) return;

    const plant = state.plants.find((item) => item.id === plantId);
    if (!plant) return;

    const confirmed = window.confirm(
      `Удалить «${plant.name}», дневник роста и все фотографии?`
    );
    if (!confirmed) return;

    const photoIds = getPlantPhotoIds(plant);
    state.plants = state.plants.filter((item) => item.id !== plant.id);
    persist();
    closeForm();
    closePlantDetail();
    await deletePlantMedia(photoIds, state.plants);
    await render();
    showToast('Растение и фото удалены');
    void cancelPlantNotification(plant);
  }

  /* ------------------------------------------------------------------ */
  /* Actions                                                             */
  /* ------------------------------------------------------------------ */

  function waterPlant(plantId) {
    const plant = state.plants.find((item) => item.id === plantId);
    if (!plant) return;

    const today = todayISO();

    if (plant.lastWatered === today) {
      showToast(`«${plant.name}» уже полит сегодня`);
      return;
    }

    const history = Array.isArray(plant.history) ? plant.history : [];

    plant.lastWatered = today;
    plant.history = [today, ...history.filter((date) => date !== today)].slice(
      0,
      MAX_HISTORY
    );

    persist();
    void render();
    if (!els.plantDetailModal.hidden) void renderPlantDetail();
    showToast(`«${plant.name}» полит`);
    void schedulePlantNotification(plant);
  }

  function requestAddPlant() {
    if (state.plants.length >= getLimit()) {
      openAdModal();
      return;
    }
    void openForm(null);
  }

  /* ------------------------------------------------------------------ */
  /* Plant detail + growth diary                                         */
  /* ------------------------------------------------------------------ */

  function closePlantDetail() {
    els.plantDetailModal.hidden = true;
    detailPlantId = null;
    updateScrollLock();
  }

  async function openPlantDetail(plantId) {
    const plant = state.plants.find((item) => item.id === plantId);
    if (!plant) return;
    detailPlantId = plant.id;
    els.plantDetailModal.hidden = false;
    await renderPlantDetail();
    updateScrollLock();
  }

  async function renderPlantDetail() {
    const plant = state.plants.find((item) => item.id === detailPlantId);
    if (!plant) {
      closePlantDetail();
      return;
    }

    const status = getWaterStatus(plant);
    const sortedGrowth = sortGrowthLog(plant.growthLog || []);
    const coverPhotoId = getCoverPhotoId(plant);

    els.plantDetailTitle.textContent = `Карточка растения и дневник роста`;
    els.plantDetailStatus.textContent = `${plant.name} · ${status.label}`;
    els.plantDetailInfo.textContent =
      `💧 Полив раз в ${plant.waterInterval} ${daysWord(plant.waterInterval)}` +
      (plant.note ? ` · ${plant.note}` : '');

    els.plantDetailPhoto.replaceChildren();
    if (coverPhotoId) {
      const image = document.createElement('img');
      image.dataset.photoId = coverPhotoId;
      image.dataset.alt = plant.name;
      image.alt = plant.name;
      els.plantDetailPhoto.appendChild(image);
      await setImageFromPhoto(image, coverPhotoId, plant.name);
    } else {
      const emoji = document.createElement('span');
      emoji.setAttribute('aria-hidden', 'true');
      emoji.textContent = '🌿';
      els.plantDetailPhoto.appendChild(emoji);
    }

    els.growthCompareBtn.hidden = sortedGrowth.length < 2;
    els.plantDetailCover.textContent = coverPhotoId
      ? 'Обложка задана. Можно выбрать другое фото кнопкой «Сделать обложкой».'
      : 'Обложка пока не задана.';
    renderGrowthLog(plant, sortedGrowth);
  }

  function renderGrowthLog(plant, sortedGrowth) {
    const container = els.plantDetailGrowthList;
    container.replaceChildren();

    if (!sortedGrowth.length) {
      els.plantDetailGrowthEmpty.hidden = false;
      return;
    }

    els.plantDetailGrowthEmpty.hidden = true;

    for (const entry of sortedGrowth) {
      const card = document.createElement('article');
      card.className = 'growth-card';
      card.dataset.entryId = entry.id;

      const image = document.createElement('img');
      image.dataset.photoId = entry.photoId;
      image.dataset.alt = `${plant.name}: ${formatGrowthDate(entry.date)}`;
      image.alt = `${plant.name}: ${formatGrowthDate(entry.date)}`;
      image.loading = 'lazy';

      const meta = document.createElement('div');
      meta.className = 'growth-meta';

      const date = document.createElement('time');
      date.dateTime = entry.date;
      date.textContent = formatGrowthDate(entry.date);

      const caption = document.createElement('p');
      caption.className = 'growth-caption';
      caption.textContent = entry.caption || 'Без подписи';

      const actions = document.createElement('div');
      actions.className = 'growth-actions';

      const coverBtn = document.createElement('button');
      coverBtn.type = 'button';
      coverBtn.className = 'btn btn-ghost btn-small';
      coverBtn.dataset.detailAction = 'set-cover';
      coverBtn.dataset.photoId = entry.photoId;
      coverBtn.textContent = 'Сделать обложкой';

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger-ghost btn-small';
      deleteBtn.dataset.detailAction = 'delete-growth';
      deleteBtn.dataset.entryId = entry.id;
      deleteBtn.textContent = 'Удалить';

      actions.append(coverBtn, deleteBtn);
      meta.append(date, caption, actions);
      card.append(image, meta);
      container.appendChild(card);
    }

    void hydratePhotos(container);
  }

  async function setCoverPhoto(photoId) {
    const plant = state.plants.find((item) => item.id === detailPlantId);
    if (!plant || !photoId) return;
    plant.coverPhotoId = photoId;
    plant.photoId = photoId;
    persist();
    await render();
    await renderPlantDetail();
    showToast('Обложка обновлена');
  }

  async function deleteGrowthPhoto(entryId) {
    const plant = state.plants.find((item) => item.id === detailPlantId);
    if (!plant) return;

    const entry = (plant.growthLog || []).find((item) => item.id === entryId);
    if (!entry) return;

    const confirmed = window.confirm(`Удалить фото от ${formatGrowthDate(entry.date)} из дневника роста?`);
    if (!confirmed) return;

    const photoId = entry.photoId;
    plant.growthLog = sortGrowthLog((plant.growthLog || []).filter((item) => item.id !== entryId));

    if (plant.coverPhotoId === photoId || plant.photoId === photoId) {
      const fallback = plant.growthLog.length ? plant.growthLog[plant.growthLog.length - 1].photoId : null;
      plant.coverPhotoId = fallback;
      plant.photoId = fallback;
    }

    const stillReferenced = isPhotoReferenced(photoId, state.plants);
    persist();
    if (!stillReferenced && window.PlantMedia) {
      try {
        await window.PlantMedia.deletePhoto(photoId);
      } catch (error) {
        console.warn('Не удалось удалить фото из IndexedDB:', error);
      }
    }

    await render();
    await renderPlantDetail();
    showToast('Фото удалено из дневника');
  }

  function isPhotoReferenced(photoId, plants) {
    if (!photoId) return false;
    return plants.some((plant) => {
      if (plant.photoId === photoId || plant.coverPhotoId === photoId) return true;
      return (plant.growthLog || []).some((item) => item.photoId === photoId);
    });
  }

  function openGrowthForm() {
    els.growthPhotoModal.hidden = false;
    els.growthPhotoError.hidden = true;
    els.growthCaption.value = '';
    pendingGrowthPhotoBlob = null;
    revokeGrowthPreview();
    els.growthPhotoInput.value = '';
    els.growthPhotoPreview.replaceChildren();
    const placeholder = document.createElement('span');
    placeholder.setAttribute('aria-hidden', 'true');
    placeholder.textContent = '📷';
    els.growthPhotoPreview.appendChild(placeholder);
    updateScrollLock();
  }

  function revokeGrowthPreview() {
    if (pendingGrowthPhotoUrl) URL.revokeObjectURL(pendingGrowthPhotoUrl);
    pendingGrowthPhotoUrl = null;
  }

  function closeGrowthForm() {
    els.growthPhotoModal.hidden = true;
    pendingGrowthPhotoBlob = null;
    revokeGrowthPreview();
    els.growthPhotoInput.value = '';
    els.growthCaption.value = '';
    updateScrollLock();
  }

  async function handleGrowthPhotoChange(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      showToast('Выберите файл изображения');
      els.growthPhotoInput.value = '';
      return;
    }

    if (file.size > 12 * 1024 * 1024) {
      showToast('Файл слишком большой — до 12 МБ');
      els.growthPhotoInput.value = '';
      return;
    }

    try {
      const compressed = await compressImage(file, 700, 0.8);
      pendingGrowthPhotoBlob = compressed.blob;
      revokeGrowthPreview();
      pendingGrowthPhotoUrl = URL.createObjectURL(compressed.blob);
      els.growthPhotoPreview.replaceChildren();
      const image = document.createElement('img');
      image.src = pendingGrowthPhotoUrl;
      image.alt = 'Предпросмотр фото дневника роста';
      els.growthPhotoPreview.appendChild(image);
      els.growthPhotoError.hidden = true;
    } catch (error) {
      console.error('Не удалось обработать фото дневника:', error);
      els.growthPhotoError.textContent = 'Не удалось обработать фото';
      els.growthPhotoError.hidden = false;
      pendingGrowthPhotoBlob = null;
    } finally {
      els.growthPhotoInput.value = '';
    }
  }

  async function saveGrowthPhoto() {
    const plant = state.plants.find((item) => item.id === detailPlantId);
    if (!plant) return;

    if (!pendingGrowthPhotoBlob) {
      els.growthPhotoError.textContent = 'Выберите фото';
      els.growthPhotoError.hidden = false;
      return;
    }

    const caption = els.growthCaption.value.trim().slice(0, 80);
    const photoId = makeId();

    try {
      if (!window.PlantMedia) throw new Error('IndexedDB недоступна');
      await window.PlantMedia.savePhoto({
        id: photoId,
        blob: pendingGrowthPhotoBlob,
        createdAt: new Date().toISOString(),
      });

      if (!Array.isArray(plant.growthLog)) plant.growthLog = [];
      plant.growthLog.push({
        id: makeId(),
        photoId,
        date: new Date().toISOString(),
        caption,
      });
      plant.growthLog = sortGrowthLog(plant.growthLog);
      if (!plant.coverPhotoId) {
        plant.coverPhotoId = photoId;
        plant.photoId = photoId;
      }

      persist();
      pendingGrowthPhotoBlob = null;
      revokeGrowthPreview();
      closeGrowthForm();
      await render();
      await renderPlantDetail();
      showToast('Фото добавлено в дневник роста');
    } catch (error) {
      console.error('Не удалось сохранить фото дневника:', error);
      els.growthPhotoError.textContent = 'Не удалось сохранить фото';
      els.growthPhotoError.hidden = false;
      if (window.PlantMedia && photoId) {
        try { await window.PlantMedia.deletePhoto(photoId); } catch (_) {}
      }
    }
  }

  async function openCompare() {
    const plant = state.plants.find((item) => item.id === detailPlantId);
    if (!plant) return;

    const sortedGrowth = sortGrowthLog(plant.growthLog || []);
    if (sortedGrowth.length < 2) return;

    const first = sortedGrowth[0];
    const last = sortedGrowth[sortedGrowth.length - 1];
    const days = Math.abs(daysBetweenDates(first.date, last.date));

    els.compareDays.textContent = `Прошло ${days} ${daysWord(days)}`;
    els.compareBeforeDate.textContent = formatGrowthDate(first.date);
    els.compareAfterDate.textContent = formatGrowthDate(last.date);
    els.compareBeforeCaption.textContent = first.caption || 'Без подписи';
    els.compareAfterCaption.textContent = last.caption || 'Без подписи';
    els.compareBeforeImage.alt = `Было: ${plant.name}, ${formatGrowthDate(first.date)}`;
    els.compareAfterImage.alt = `Стало: ${plant.name}, ${formatGrowthDate(last.date)}`;

    els.compareModal.hidden = false;
    await Promise.all([
      setImageFromPhoto(els.compareBeforeImage, first.photoId, els.compareBeforeImage.alt),
      setImageFromPhoto(els.compareAfterImage, last.photoId, els.compareAfterImage.alt),
    ]);
    updateScrollLock();
  }

  function closeCompare() {
    els.compareModal.hidden = true;
    updateScrollLock();
  }

  /* ------------------------------------------------------------------ */
  /* Photo compression + IndexedDB media                                 */
  /* ------------------------------------------------------------------ */

  function compressImage(file, maxWidth = 700, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onerror = () => reject(reader.error || new Error('Ошибка чтения файла'));
      reader.onload = () => {
        const image = new Image();

        image.onerror = () => reject(new Error('Ошибка загрузки изображения'));
        image.onload = () => {
          try {
            const naturalWidth = image.naturalWidth || image.width;
            const naturalHeight = image.naturalHeight || image.height;

            if (!naturalWidth || !naturalHeight) {
              throw new Error('Пустое изображение');
            }

            const scale = Math.min(1, maxWidth / naturalWidth);
            const width = Math.max(1, Math.round(naturalWidth * scale));
            const height = Math.max(1, Math.round(naturalHeight * scale));

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;

            const context = canvas.getContext('2d');
            if (!context) throw new Error('Canvas недоступен');

            context.fillStyle = '#FFFFFF';
            context.fillRect(0, 0, width, height);
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = 'high';
            context.drawImage(image, 0, 0, width, height);

            const done = (blob) => {
              if (blob) resolve({ blob, width, height });
              else reject(new Error('Не удалось создать JPEG'));
            };

            if (typeof canvas.toBlob === 'function') {
              canvas.toBlob(done, 'image/jpeg', quality);
            } else {
              const dataUrl = canvas.toDataURL('image/jpeg', quality);
              const blob = window.PlantMedia?.dataURLToBlob(dataUrl);
              if (blob) done(blob);
              else reject(new Error('Не удалось создать JPEG'));
            }
          } catch (error) {
            reject(error);
          }
        };

        image.src = String(reader.result);
      };

      reader.readAsDataURL(file);
    });
  }

  async function storeCompressedPhoto(file) {
    if (!window.PlantMedia) throw new Error('IndexedDB-хранилище недоступно');
    const compressed = await compressImage(file, 700, 0.8);
    const photoId = makeId();
    await window.PlantMedia.savePhoto({
      id: photoId,
      blob: compressed.blob,
      width: compressed.width,
      height: compressed.height,
      createdAt: new Date().toISOString(),
    });
    return photoId;
  }

  async function handlePhotoChange(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      showToast('Выберите файл изображения');
      els.photoInput.value = '';
      return;
    }

    if (file.size > 12 * 1024 * 1024) {
      showToast('Файл слишком большой — до 12 МБ');
      els.photoInput.value = '';
      return;
    }

    els.photoPreview.classList.remove('has-photo');
    els.photoPreview.classList.add('is-loading');
    els.photoPreview.textContent = 'Сжимаем фото…';
    els.removePhotoBtn.hidden = true;

    const previousPending = pendingPhoto;
    const previousCreated = pendingPhotoCreated;

    try {
      const photoId = await storeCompressedPhoto(file);
      if (previousCreated && previousPending && window.PlantMedia) {
        await window.PlantMedia.deletePhoto(previousPending);
      }
      pendingPhoto = photoId;
      pendingPhotoCreated = true;
      await updatePhotoPreview();
    } catch (error) {
      console.error('Не удалось сжать или сохранить фото:', error);
      showToast('Не удалось обработать фото');
      await updatePhotoPreview();
    } finally {
      els.photoInput.value = '';
    }
  }

  /* ------------------------------------------------------------------ */
  /* Rewarded ad stub                                                    */
  /* ------------------------------------------------------------------ */

  function hasYandexAdsBridge() {
    return Boolean(
      window.YandexAdsBridge &&
        typeof window.YandexAdsBridge.showRewardedAd === 'function'
    );
  }

  function resetAdUi() {
    els.watchAdBtn.disabled = false;
    els.watchAdBtn.textContent = 'Смотреть рекламу';
    els.adLaterBtn.disabled = false;
    els.adProgress.hidden = true;

    els.adProgressBar.style.transition = 'none';
    els.adProgressBar.style.width = '0%';
  }

  function openAdModal() {
    if (adWatching) return;

    resetAdUi();
    els.adHint.textContent = hasYandexAdsBridge()
      ? 'Досмотрите ролик до конца, чтобы открыть слот'
      : 'Демо-режим: ролик длится 2 секунды';
    els.adSlotInfo.textContent = `Занято ${state.plants.length} из ${getLimit()}`;
    els.adModal.hidden = false;
    updateScrollLock();

    window.setTimeout(() => {
      els.watchAdBtn.focus({ preventScroll: true });
    }, 60);
  }

  function closeAdModal() {
    if (adWatching) return;
    els.adModal.hidden = true;
    updateScrollLock();
  }

  function grantAdSlot() {
    if (!adWatching) return;

    window.clearInterval(adIntervalId);
    adIntervalId = null;
    adWatching = false;

    state.extraSlots = Math.max(0, Number(state.extraSlots) || 0) + 1;
    persist();

    resetAdUi();
    els.adModal.hidden = true;
    updateScrollLock();
    void render();
    showToast('Слот открыт — можно добавить растение');

    window.setTimeout(() => void openForm(null), 350);
  }

  function failAd(message) {
    if (!adWatching) return;

    window.clearInterval(adIntervalId);
    adIntervalId = null;
    adWatching = false;

    resetAdUi();
    els.watchAdBtn.textContent = 'Попробовать ещё раз';
    showToast(message || 'Реклама недоступна. Попробуйте позже.');
  }

  function watchAdForSlot() {
    if (adWatching || els.adModal.hidden) return;

    // Native Android bridge: the reward is granted only by the SDK callback.
    if (hasYandexAdsBridge()) {
      adWatching = true;
      els.watchAdBtn.disabled = true;
      els.adLaterBtn.disabled = true;
      els.watchAdBtn.textContent = 'Загружаем рекламу…';
      els.adProgress.hidden = true;

      try {
        window.YandexAdsBridge.showRewardedAd();
      } catch (error) {
        console.error('Не удалось показать рекламу:', error);
        failAd('Реклама недоступна. Попробуйте позже.');
      }
      return;
    }

    // Browser fallback for debugging without the native app.
    adWatching = true;
    els.watchAdBtn.disabled = true;
    els.adLaterBtn.disabled = true;
    els.watchAdBtn.textContent = 'Реклама идёт… 2';
    els.adProgress.hidden = false;

    const bar = els.adProgressBar;
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void bar.offsetWidth;
    bar.style.transition = `width ${AD_DURATION_MS}ms linear`;
    bar.style.width = '100%';

    adStartedAt = Date.now();
    window.clearInterval(adIntervalId);

    adIntervalId = window.setInterval(() => {
      const elapsed = Date.now() - adStartedAt;
      const remaining = Math.max(
        0,
        Math.ceil((AD_DURATION_MS - elapsed) / 1000)
      );

      els.watchAdBtn.textContent = `Реклама идёт… ${remaining}`;

      if (elapsed >= AD_DURATION_MS) {
        grantAdSlot();
      }
    }, 150);
  }

  // Public entry point for the button in index.html.
  window.watchAdForSlot = watchAdForSlot;

  // Native Yandex SDK callbacks. They are global because the bridge calls them.
  window.onYandexRewardedSuccess = function onYandexRewardedSuccess() {
    if (!adWatching) return;
    grantAdSlot();
  };

  window.onYandexRewardedFailed = function onYandexRewardedFailed(reason) {
    console.warn('Yandex rewarded ad failed:', reason);
    failAd('Реклама не загрузилась. Попробуйте ещё раз.');
  };

  /* ------------------------------------------------------------------ */
  /* UI helpers                                                          */
  /* ------------------------------------------------------------------ */

  function updateScrollLock() {
    const hasOpenModal =
      !els.plantModal.hidden ||
      !els.adModal.hidden ||
      !els.plantDetailModal.hidden ||
      !els.growthPhotoModal.hidden ||
      !els.compareModal.hidden;
    document.body.classList.toggle('no-scroll', hasOpenModal);
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');

    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('show');
    }, 2600);
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    els.addPlantBtn.addEventListener('click', requestAddPlant);
    els.emptyAddBtn.addEventListener('click', requestAddPlant);

    els.plantList.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-action]');
      if (!button) return;

      const { action, id } = button.dataset;

      if (action === 'water') waterPlant(id);
      if (action === 'edit') void openForm(id);
      if (action === 'detail') void openPlantDetail(id);
    });

    els.plantForm.addEventListener('submit', savePlant);
    els.deletePlantBtn.addEventListener('click', deletePlant);
    els.photoInput.addEventListener('change', handlePhotoChange);

    els.removePhotoBtn.addEventListener('click', async () => {
      const pending = pendingPhoto;
      const created = pendingPhotoCreated;
      pendingPhoto = null;
      pendingPhotoCreated = false;
      els.photoInput.value = '';
      if (created && pending && window.PlantMedia) {
        try { await window.PlantMedia.deletePhoto(pending); } catch (_) {}
      }
      await updatePhotoPreview();
    });

    [els.plantName, els.waterInterval, els.fertInterval].forEach((input) => {
      input.addEventListener('input', () => {
        input.classList.remove('invalid');
        els.formError.hidden = true;
      });
    });

    document.querySelectorAll('[data-close-form]').forEach((element) => {
      element.addEventListener('click', closeForm);
    });

    document.querySelectorAll('[data-close-ad]').forEach((element) => {
      element.addEventListener('click', closeAdModal);
    });

    // Plant detail sheet
    document.querySelectorAll('[data-close-detail]').forEach((element) => {
      element.addEventListener('click', closePlantDetail);
    });
    els.plantDetailEditBtn.addEventListener('click', () => {
      if (detailPlantId) void openForm(detailPlantId);
    });
    els.plantDetailWaterBtn.addEventListener('click', () => {
      if (detailPlantId) waterPlant(detailPlantId);
    });
    els.plantDetailDeleteBtn.addEventListener('click', deletePlant);
    els.growthAddBtn.addEventListener('click', openGrowthForm);
    els.growthCompareBtn.addEventListener('click', openCompare);

    els.plantDetailGrowthList.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-detail-action]');
      if (!button) return;
      const { detailAction, photoId, entryId } = button.dataset;
      if (detailAction === 'set-cover') void setCoverPhoto(photoId);
      if (detailAction === 'delete-growth') void deleteGrowthPhoto(entryId);
    });

    // Growth photo sheet
    document.querySelectorAll('[data-close-growth]').forEach((element) => {
      element.addEventListener('click', closeGrowthForm);
    });
    els.growthPhotoInput.addEventListener('change', handleGrowthPhotoChange);
    els.growthCaption.addEventListener('input', () => {
      if (els.growthCaption.value.length > 80) {
        els.growthCaption.value = els.growthCaption.value.slice(0, 80);
      }
    });
    els.saveGrowthPhotoBtn.addEventListener('click', saveGrowthPhoto);

    // Before / after compare sheet
    document.querySelectorAll('[data-close-compare]').forEach((element) => {
      element.addEventListener('click', closeCompare);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;

      if (!els.compareModal.hidden) {
        closeCompare();
        return;
      }

      if (!els.growthPhotoModal.hidden) {
        closeGrowthForm();
        return;
      }

      if (!els.adModal.hidden) {
        if (!adWatching) closeAdModal();
        return;
      }

      if (!els.growthPhotoModal.hidden) {
        closeGrowthForm();
        return;
      }

      if (!els.plantDetailModal.hidden) {
        closePlantDetail();
        return;
      }

      if (!els.plantModal.hidden) closeForm();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */

  document.body.classList.toggle('native-ads', hasYandexAdsBridge());

  bindEvents();

  void (async () => {
    await loadState();
    await render();

    if (isNativePlatform()) {
      window.setTimeout(() => {
        void syncNotificationsOnStartup();
      }, 400);
    }
  })().catch((error) => {
    console.error('Не удалось инициализировать приложение:', error);
    showToast('Не удалось загрузить данные');
  });
})();
