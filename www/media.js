'use strict';

/* IndexedDB media layer. Plant metadata stays in localStorage; photos live here. */
(() => {
  const DB_NAME = 'plant_tracker_media';
  const DB_VERSION = 1;
  const STORE = 'photos';

  let dbPromise = null;
  const objectUrls = new Map();

  function openDb() {
    if (!window.indexedDB) {
      return Promise.reject(new Error('IndexedDB недоступен в этом браузере'));
    }
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Не удалось открыть IndexedDB'));
      request.onblocked = () => reject(new Error('IndexedDB заблокирована'));
    });

    return dbPromise;
  }

  function requestToPromise(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Ошибка IndexedDB'));
    });
  }

  async function withStore(mode, callback) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      let result;

      try {
        result = callback(store);
      } catch (error) {
        reject(error);
        return;
      }

      Promise.resolve(result).then(
        (value) => {
          // Keep transaction alive until all async callbacks inside it are done.
          transaction.oncomplete = () => resolve(value);
          transaction.onerror = () => reject(transaction.error || new Error('Ошибка транзакции IndexedDB'));
          transaction.onabort = () => reject(transaction.error || new Error('Транзакция IndexedDB отменена'));
        },
        (error) => reject(error)
      );
    });
  }

  async function getPhoto(id) {
    if (!id) return null;
    const db = await openDb();
    const transaction = db.transaction(STORE, 'readonly');
    const store = transaction.objectStore(STORE);
    return requestToPromise(store.get(id));
  }

  async function savePhoto(photo) {
    if (!photo || !photo.id) throw new Error('photoId обязателен');
    if (!photo.blob) throw new Error('Blob фото обязателен');

    const record = {
      id: photo.id,
      blob: photo.blob,
      type: photo.blob.type || 'image/jpeg',
      width: Number(photo.width) || null,
      height: Number(photo.height) || null,
      createdAt: photo.createdAt || new Date().toISOString(),
    };

    await withStore('readwrite', (store) => {
      store.put(record);
    });
    return record;
  }

  async function deletePhoto(id) {
    if (!id) return;
    revokePhoto(id);
    await withStore('readwrite', (store) => {
      store.delete(id);
    });
  }

  async function deletePhotos(ids) {
    const unique = [...new Set((ids || []).filter(Boolean))];
    if (!unique.length) return;
    unique.forEach((id) => revokePhoto(id));
    await withStore('readwrite', (store) => {
      unique.forEach((id) => store.delete(id));
    });
  }

  async function getObjectUrl(id) {
    if (!id) return null;
    if (objectUrls.has(id)) return objectUrls.get(id);

    const photo = await getPhoto(id);
    if (!photo) return null;

    let url = null;
    if (photo.blob) {
      url = URL.createObjectURL(photo.blob);
    } else if (typeof photo.dataUrl === 'string') {
      url = photo.dataUrl;
    }

    if (url) objectUrls.set(id, url);
    return url;
  }

  function revokePhoto(id) {
    const url = objectUrls.get(id);
    if (url && url.startsWith('blob:')) URL.revokeObjectURL(url);
    objectUrls.delete(id);
  }

  function revokeAll() {
    for (const id of [...objectUrls.keys()]) revokePhoto(id);
  }

  function dataURLToBlob(dataUrl) {
    const match = /^data:([^;,]+);base64,(.*)$/i.exec(String(dataUrl));
    if (!match) return null;

    const mime = match[1] || 'application/octet-stream';
    const binary = window.atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  async function saveDataUrl(id, dataUrl, createdAt) {
    const blob = dataURLToBlob(dataUrl);
    if (!blob) return null;
    return savePhoto({ id, blob, createdAt });
  }

  window.PlantMedia = {
    DB_NAME,
    STORE,
    openDb,
    getPhoto,
    savePhoto,
    deletePhoto,
    deletePhotos,
    getObjectUrl,
    revokePhoto,
    revokeAll,
    dataURLToBlob,
    saveDataUrl,
  };
})();
