/**
 * Lightweight browser environment simulator for node:test.
 * Provides isolated localStorage, document.cookie, window events, location,
 * URL.createObjectURL/revokeObjectURL, and an in-memory IndexedDB implementation.
 */

export function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key) {
      return store.has(String(key)) ? store.get(String(key)) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

export function createCookieJar() {
  /** @type {Map<string, { value: string, raw: string }>} */
  const cookies = new Map();
  const history = [];
  return {
    history,
    get cookie() {
      return Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v.value}`)
        .join('; ');
    },
    set cookie(str) {
      history.push(str);
      const parts = String(str).split(';').map((s) => s.trim());
      const eqIdx = parts[0].indexOf('=');
      if (eqIdx === -1) return;
      const name = parts[0].slice(0, eqIdx);
      const val = parts[0].slice(eqIdx + 1);
      const maxAgePart = parts.find((p) => p.toLowerCase().startsWith('max-age='));
      if (maxAgePart && Number(maxAgePart.split('=')[1]) <= 0) {
        cookies.delete(name);
      } else {
        cookies.set(name, { value: val, raw: str });
      }
    },
    clear() {
      cookies.clear();
      history.length = 0;
    },
  };
}

export function createFakeIndexedDB() {
  /** @type {Map<string, Map<string, Map<string, any>>>} */
  const dbs = new Map();
  let openCount = 0;
  let closeCount = 0;
  let activeConnections = 0;

  function makeReq() {
    return {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
    };
  }

  function open(name) {
    const req = makeReq();
    queueMicrotask(() => {
      let isNew = false;
      if (!dbs.has(name)) {
        dbs.set(name, new Map());
        isNew = true;
      }
      const stores = dbs.get(name);
      openCount++;
      activeConnections++;
      let closed = false;

      const db = {
        name,
        objectStoreNames: {
          contains: (storeName) => stores.has(storeName),
        },
        createObjectStore(storeName, opts = {}) {
          const map = new Map();
          map._keyPath = opts.keyPath || 'key';
          stores.set(storeName, map);
          return map;
        },
        close() {
          if (!closed) {
            closed = true;
            closeCount++;
            activeConnections = Math.max(0, activeConnections - 1);
          }
        },
        transaction(storeName) {
          const tx = {
            oncomplete: null,
            onerror: null,
            error: null,
            objectStore(sName) {
              const map = stores.get(sName || storeName);
              const keyPath = map?._keyPath;
              return {
                put(value, explicitKey) {
                  const r = makeReq();
                  queueMicrotask(() => {
                    const k = explicitKey !== undefined ? explicitKey : (keyPath ? value[keyPath] : undefined);
                    map.set(k, value);
                    r.result = k;
                    r.onsuccess?.({ target: r });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  });
                  return r;
                },
                get(key) {
                  const r = makeReq();
                  queueMicrotask(() => {
                    r.result = map.get(key);
                    r.onsuccess?.({ target: r });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  });
                  return r;
                },
                delete(key) {
                  const r = makeReq();
                  queueMicrotask(() => {
                    map.delete(key);
                    r.onsuccess?.({ target: r });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  });
                  return r;
                },
                clear() {
                  const r = makeReq();
                  queueMicrotask(() => {
                    map.clear();
                    r.onsuccess?.({ target: r });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  });
                  return r;
                },
                getAll() {
                  const r = makeReq();
                  queueMicrotask(() => {
                    r.result = Array.from(map.values());
                    r.onsuccess?.({ target: r });
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                  });
                  return r;
                },
                openCursor() {
                  const r = makeReq();
                  const entries = Array.from(map.entries());
                  let idx = 0;
                  const emitNext = () => {
                    queueMicrotask(() => {
                      if (idx < entries.length) {
                        const [k, v] = entries[idx++];
                        r.result = { key: k, value: v, continue: emitNext };
                        r.onsuccess?.({ target: r });
                      } else {
                        r.result = null;
                        r.onsuccess?.({ target: r });
                        queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                      }
                    });
                  };
                  emitNext();
                  return r;
                },
              };
            },
          };
          return tx;
        },
      };

      req.result = db;
      if (isNew && req.onupgradeneeded) {
        req.onupgradeneeded({ target: req });
      }
      req.onsuccess?.({ target: req });
    });
    return req;
  }

  function deleteDatabase(name) {
    const req = makeReq();
    queueMicrotask(() => {
      dbs.delete(name);
      req.onsuccess?.({ target: req });
    });
    return req;
  }

  return {
    open,
    deleteDatabase,
    getStats() {
      return { openCount, closeCount, activeConnections };
    },
    reset() {
      dbs.clear();
      openCount = 0;
      closeCount = 0;
      activeConnections = 0;
    },
  };
}

/**
 * Installs a clean fake browser environment on globalThis and returns a restore() function.
 */
export function installBrowserEnv(options = {}) {
  const {
    origin = 'https://tommy579.github.io',
    pathname = '/marges/',
    protocol = 'https:',
    href = `${origin}${pathname}`,
  } = options;

  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    indexedDB: globalThis.indexedDB,
    navigator: globalThis.navigator,
    Notification: globalThis.Notification,
    CustomEvent: globalThis.CustomEvent,
    fetch: globalThis.fetch,
    setInterval: globalThis.setInterval,
    setTimeout: globalThis.setTimeout,
    BroadcastChannel: globalThis.BroadcastChannel,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  const trackedIntervals = new Set();
  const trackedTimeouts = new Set();
  const trackedChannels = new Set();
  const OriginalBroadcastChannel = saved.BroadcastChannel;
  const TrackedBroadcastChannel = OriginalBroadcastChannel
    ? class TrackedBroadcastChannel extends OriginalBroadcastChannel {
        constructor(name) {
          super(name);
          trackedChannels.add(this);
        }
        close() {
          trackedChannels.delete(this);
          return super.close();
        }
      }
    : undefined;
  const wrappedSetInterval = (fn, delay, ...args) => {
    const id = saved.setInterval(fn, delay, ...args);
    id?.unref?.();
    trackedIntervals.add(id);
    return id;
  };
  const wrappedSetTimeout = (fn, delay, ...args) => {
    const id = saved.setTimeout((...a) => {
      trackedTimeouts.delete(id);
      return fn(...a);
    }, delay, ...args);
    id?.unref?.();
    trackedTimeouts.add(id);
    return id;
  };

  const localStorage = createMemoryStorage();
  const cookieJar = createCookieJar();
  const indexedDB = createFakeIndexedDB();
  const listeners = new Map();
  const dispatchedEvents = [];
  const createdBlobUrls = new Map();
  const revokedBlobUrls = [];
  let blobCounter = 0;

  const location = {
    origin,
    pathname,
    protocol,
    href,
    search: '',
    hash: '',
    assign(u) {
      this.href = u;
    },
    replace(u) {
      this.href = u;
    },
  };

  const win = {
    location,
    localStorage,
    indexedDB,
    isSecureContext: protocol === 'https:',
    matchMedia: () => ({ matches: false }),
    openCalls: [],
    open(url, target, features) {
      this.openCalls.push({ url, target, features });
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      dispatchedEvents.push(event);
      const set = listeners.get(event.type);
      if (set) {
        for (const fn of set) fn(event);
      }
      return !event.defaultPrevented;
    },
    setTimeout: wrappedSetTimeout,
    clearTimeout,
    setInterval: wrappedSetInterval,
    clearInterval,
  };

  const makeElement = (tagName) => {
    const el = {
      tagName: String(tagName || 'div').toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      dataset: {},
      attributes: new Map(),
      children: [],
      parentNode: null,
      classList: {
        _set: new Set(),
        add(...cs) { cs.forEach((c) => this._set.add(c)); },
        remove(...cs) { cs.forEach((c) => this._set.delete(c)); },
        contains(c) { return this._set.has(c); },
      },
      setAttribute(k, v) { this.attributes.set(k, String(v)); },
      getAttribute(k) { return this.attributes.get(k) ?? null; },
      removeAttribute(k) { this.attributes.delete(k); },
      appendChild(child) {
        if (child && typeof child === 'object') {
          child.parentNode = el;
          this.children.push(child);
        }
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        if (child) child.parentNode = null;
        return child;
      },
      remove() {
        if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
          this.parentNode.removeChild(this);
        }
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    return el;
  };

  const docHead = makeElement('head');
  const docBody = makeElement('body');
  const doc = {
    get cookie() {
      return cookieJar.cookie;
    },
    set cookie(v) {
      cookieJar.cookie = v;
    },
    readyState: 'complete',
    documentElement: {
      dataset: {},
      classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
      },
      setAttribute(k, v) { this[k] = v; },
      removeAttribute(k) { delete this[k]; },
    },
    head: docHead,
    body: docBody,
    createElement: makeElement,
    getElementById(id) {
      const findById = (node) => {
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const found = findById(child);
          if (found) return found;
        }
        return null;
      };
      return findById(docBody) || findById(docHead);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorage;
  globalThis.indexedDB = indexedDB;
  globalThis.setInterval = wrappedSetInterval;
  globalThis.setTimeout = wrappedSetTimeout;
  if (TrackedBroadcastChannel) {
    globalThis.BroadcastChannel = TrackedBroadcastChannel;
  }
  globalThis.fetch = async () =>
    new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  if (typeof globalThis.CustomEvent === 'undefined') {
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
        this.cancelable = Boolean(init.cancelable);
        this.defaultPrevented = false;
      }
      preventDefault() {
        if (this.cancelable) this.defaultPrevented = true;
      }
    };
  }

  URL.createObjectURL = (blob) => {
    const id = `blob:${origin}/fake-${++blobCounter}`;
    createdBlobUrls.set(id, blob);
    return id;
  };
  URL.revokeObjectURL = (u) => {
    revokedBlobUrls.push(u);
    createdBlobUrls.delete(u);
  };

  return {
    window: win,
    document: doc,
    localStorage,
    cookieJar,
    indexedDB,
    dispatchedEvents,
    createdBlobUrls,
    revokedBlobUrls,
    restore() {
      for (const ch of trackedChannels) {
        try { ch.close(); } catch {}
      }
      trackedChannels.clear();
      if (saved.BroadcastChannel === undefined) delete globalThis.BroadcastChannel;
      else globalThis.BroadcastChannel = saved.BroadcastChannel;
      for (const id of trackedIntervals) clearInterval(id);
      trackedIntervals.clear();
      for (const id of trackedTimeouts) clearTimeout(id);
      trackedTimeouts.clear();
      globalThis.setInterval = saved.setInterval;
      globalThis.setTimeout = saved.setTimeout;
      if (saved.window === undefined) delete globalThis.window;
      else globalThis.window = saved.window;
      if (saved.document === undefined) delete globalThis.document;
      else globalThis.document = saved.document;
      if (saved.localStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = saved.localStorage;
      if (saved.indexedDB === undefined) delete globalThis.indexedDB;
      else globalThis.indexedDB = saved.indexedDB;
      if (saved.navigator !== undefined) {
        try { globalThis.navigator = saved.navigator; } catch {}
      }
      if (saved.Notification === undefined) delete globalThis.Notification;
      else globalThis.Notification = saved.Notification;
      if (saved.CustomEvent === undefined) delete globalThis.CustomEvent;
      else globalThis.CustomEvent = saved.CustomEvent;
      globalThis.fetch = saved.fetch;
      URL.createObjectURL = saved.createObjectURL;
      URL.revokeObjectURL = saved.revokeObjectURL;
    },
  };
}
