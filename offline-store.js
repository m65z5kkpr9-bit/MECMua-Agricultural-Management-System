(function () {
  const DATABASE_NAME = 'mecmua-offline-data';
  const DATABASE_VERSION = 1;
  const QUEUE_STORE = 'queue';
  const CACHE_STORE = 'snapshots';
  let databasePromise;

  function openDatabase() {
    if (!window.indexedDB) {
      return Promise.reject(new Error('IndexedDB is unavailable in this browser.'));
    }
    if (databasePromise) return databasePromise;

    databasePromise = new Promise((resolve, reject) => {
      const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(QUEUE_STORE)) {
          const queue = database.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
          queue.createIndex('byUserCreated', ['userId', 'createdAt'], { unique: false });
        }
        if (!database.objectStoreNames.contains(CACHE_STORE)) {
          database.createObjectStore(CACHE_STORE, { keyPath: 'key' });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => database.close();
        resolve(database);
      };
      request.onerror = () => {
        databasePromise = null;
        reject(request.error || new Error('Could not open offline storage.'));
      };
      request.onblocked = () => {
        databasePromise = null;
        reject(new Error('Offline storage is blocked by another open app window.'));
      };
    });
    return databasePromise;
  }

  function runTransaction(storeName, mode, action) {
    return openDatabase().then(database => new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      let result;
      if (request) {
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => {
          reject(request.error || new Error('Offline storage request failed.'));
        };
      }
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = () => reject(transaction.error || new Error('Offline storage transaction failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('Offline storage transaction was aborted.'));
    }));
  }

  function notifyQueueChanged(userId) {
    window.dispatchEvent(new CustomEvent('mecmua-offline-queue-change', {
      detail: { userId }
    }));
  }

  window.MECMuaOfflineStore = Object.freeze({
    async enqueue(item) {
      if (!item || typeof item.id !== 'string' || !item.id ||
          typeof item.userId !== 'string' || !item.userId ||
          typeof item.kind !== 'string' || !item.kind) {
        throw new TypeError('An offline queue entry requires an id, userId, and kind.');
      }
      const record = {
        ...item,
        createdAt: item.createdAt || new Date().toISOString(),
        queued: true
      };
      await runTransaction(QUEUE_STORE, 'readwrite', store => store.put(record));
      notifyQueueChanged(item.userId);
      return record;
    },
    async listQueue(userId) {
      if (typeof userId !== 'string' || !userId) return [];
      const database = await openDatabase();
      const entries = await new Promise((resolve, reject) => {
        const transaction = database.transaction(QUEUE_STORE, 'readonly');
        const range = window.IDBKeyRange.bound([userId, ''], [userId, '\uffff']);
        const request = transaction.objectStore(QUEUE_STORE)
          .index('byUserCreated')
          .getAll(range);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Could not read the offline queue.'));
      });
      return entries.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    },
    async updateQueueEntry(item) {
      if (!item || typeof item.id !== 'string' || !item.id) {
        throw new TypeError('An offline queue entry id is required.');
      }
      await runTransaction(QUEUE_STORE, 'readwrite', store => store.put(item));
      notifyQueueChanged(item.userId);
      return item;
    },
    async removeQueueEntry(id, userId) {
      if (typeof id !== 'string' || !id) throw new TypeError('An offline queue entry id is required.');
      await runTransaction(QUEUE_STORE, 'readwrite', store => store.delete(id));
      notifyQueueChanged(userId);
    },
    async putSnapshot(key, value) {
      if (typeof key !== 'string' || !key) throw new TypeError('An offline snapshot key is required.');
      await runTransaction(CACHE_STORE, 'readwrite', store => store.put({
        key,
        value,
        updatedAt: new Date().toISOString()
      }));
    },
    async getSnapshot(key) {
      if (typeof key !== 'string' || !key) throw new TypeError('An offline snapshot key is required.');
      const record = await runTransaction(CACHE_STORE, 'readonly', store => store.get(key));
      return record?.value ?? null;
    }
  });
})();
