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

  function normalizePlant(raw) {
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

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId(),
      name,
      photo:
        typeof raw.photo === 'string' && raw.photo.startsWith('data:image/')
          ? raw.photo
          : null,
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
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          plants: state.plants,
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
        photo: null,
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

  function loadState() {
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
      const plants = Array.isArray(data.plants)
        ? data.plants.map(normalizePlant).filter(Boolean)
        : [];

      state.plants = plants;
      state.extraSlots = clampInt(data.extraSlots, 0, 100, 0);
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

  function createCard(plant) {
    const status = getWaterStatus(plant);
    const feed = getFeedInfo(plant);

    const card = document.createElement('article');
    card.className = `plant-card${
      status.key === 'overdue'
        ? ' is-overdue'
        : status.key === 'today'
          ? ' is-due'
          : ''
    }`;
    card.dataset.id = plant.id;

    const photoMarkup = plant.photo
      ? `<img src="${escapeHtml(plant.photo)}" alt="" loading="lazy">`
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
        <div class="plant-photo" aria-hidden="true">${photoMarkup}</div>
        <div class="card-info">
          <div class="name-row">
            <h3 class="plant-name">${escapeHtml(plant.name)}</h3>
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

  function render() {
    const sorted = [...state.plants].sort(comparePlants);
    const fragment = document.createDocumentFragment();

    sorted.forEach((plant) => fragment.appendChild(createCard(plant)));
    els.plantList.replaceChildren(fragment);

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

  function updatePhotoPreview() {
    els.photoPreview.classList.remove('has-photo', 'is-loading');
    els.photoPreview.replaceChildren();

    if (pendingPhoto) {
      const image = document.createElement('img');
      image.src = pendingPhoto;
      image.alt = '';
      els.photoPreview.appendChild(image);
      els.photoPreview.classList.add('has-photo');
      els.removePhotoBtn.hidden = false;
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

  function openForm(plantId) {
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

    if (plant) {
      els.formTitle.textContent = 'Редактировать растение';
      els.savePlantBtn.textContent = 'Сохранить изменения';
      els.deletePlantBtn.hidden = false;

      els.plantName.value = plant.name;
      els.waterInterval.value = plant.waterInterval;
      els.fertInterval.value = plant.fertInterval || '';
      els.plantNote.value = plant.note || '';

      pendingPhoto = plant.photo || null;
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
    updatePhotoPreview();

    els.plantModal.hidden = false;
    updateScrollLock();

    window.setTimeout(() => {
      els.plantName.focus({ preventScroll: true });
    }, 60);
  }

  function closeForm() {
    els.plantModal.hidden = true;
    editingId = null;
    pendingPhoto = null;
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

  function savePlant(event) {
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

    if (isEditing) {
      const plant = state.plants.find((item) => item.id === editingId);
      if (!plant) {
        closeForm();
        return;
      }

      plant.name = name;
      plant.photo = pendingPhoto;
      plant.waterInterval = waterValue;
      plant.fertInterval = fertValue;
      plant.note = note;

      if (fertValue) {
        if (!plant.lastFertilized) plant.lastFertilized = today;
      } else {
        plant.lastFertilized = null;
      }

      persist();
      render();
      closeForm();
      showToast('Изменения сохранены');
      void schedulePlantNotification(plant);
      return;
    }

    const newPlant = {
      id: makeId(),
      name,
      photo: pendingPhoto,
      waterInterval: waterValue,
      fertInterval: fertValue,
      lastWatered: today,
      lastFertilized: fertValue ? today : null,
      note,
      history: [today],
      createdAt: new Date().toISOString(),
    };

    state.plants.unshift(newPlant);

    persist();
    render();
    closeForm();
    showToast(`«${name}» добавлено`);
    void schedulePlantNotification(newPlant);
  }

  function deletePlant() {
    if (!editingId) return;

    const plant = state.plants.find((item) => item.id === editingId);
    if (!plant) return;

    const confirmed = window.confirm(
      `Удалить «${plant.name}» и всю историю поливов?`
    );
    if (!confirmed) return;

    state.plants = state.plants.filter((item) => item.id !== plant.id);
    persist();
    closeForm();
    render();
    showToast('Растение удалено');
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
    render();
    showToast(`«${plant.name}» полит`);
    void schedulePlantNotification(plant);
  }

  function requestAddPlant() {
    if (state.plants.length >= getLimit()) {
      openAdModal();
      return;
    }
    openForm(null);
  }

  /* ------------------------------------------------------------------ */
  /* Photo compression                                                   */
  /* ------------------------------------------------------------------ */

  function compressImage(file, maxWidth = 400, quality = 0.8) {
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

            resolve(canvas.toDataURL('image/jpeg', quality));
          } catch (error) {
            reject(error);
          }
        };

        image.src = String(reader.result);
      };

      reader.readAsDataURL(file);
    });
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

    try {
      pendingPhoto = await compressImage(file, 400, 0.8);
      updatePhotoPreview();
    } catch (error) {
      console.error('Не удалось сжать фото:', error);
      showToast('Не удалось обработать фото');
      updatePhotoPreview();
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
    render();
    showToast('Слот открыт — можно добавить растение');

    window.setTimeout(() => openForm(null), 350);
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
    const hasOpenModal = !els.plantModal.hidden || !els.adModal.hidden;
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
      if (action === 'edit') openForm(id);
    });

    els.plantForm.addEventListener('submit', savePlant);
    els.deletePlantBtn.addEventListener('click', deletePlant);
    els.photoInput.addEventListener('change', handlePhotoChange);

    els.removePhotoBtn.addEventListener('click', () => {
      pendingPhoto = null;
      els.photoInput.value = '';
      updatePhotoPreview();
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

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;

      if (!els.adModal.hidden) {
        if (!adWatching) closeAdModal();
        return;
      }

      if (!els.plantModal.hidden) closeForm();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */

  document.body.classList.toggle('native-ads', hasYandexAdsBridge());

  loadState();
  bindEvents();
  render();

  if (isNativePlatform()) {
    window.setTimeout(() => {
      void syncNotificationsOnStartup();
    }, 400);
  }
})();
