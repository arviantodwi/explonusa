/**
 * Persistent raw Terrarium tile store. IndexedDB is the primary backend with a
 * bounded in-memory fallback; every operation catches and degrades silently so
 * storage failures can never reject or break terrain loading. Framework-free and
 * worker-safe.
 */
export const DEFAULT_TILE_STORE_BUDGET_BYTES = 500 * 1024 * 1024;

const DB_NAME = 'explonusa-tiles';
const DB_VERSION = 1;
const STORE_NAME = 'tiles';
const KEY_PREFIX = 'terrarium/';
const PROBE_KEY = '__explonusa_probe__';
const MAX_STORED_ENTRIES = 20_000;

export interface TileStoreConfig {
	enabled: boolean;
	budgetBytes: number;
}

export interface TileStoreStats {
	enabled: boolean;
	backend: 'indexeddb' | 'memory';
	entries: number;
	bytes: number;
	budgetBytes: number;
}

interface TileRecord {
	key: string;
	bytes: ArrayBuffer;
	size: number;
	lastAccess: number;
}

interface MetaEntry {
	size: number;
	lastAccess: number;
}

export function clampTileStoreBudgetBytes(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_TILE_STORE_BUDGET_BYTES;
	return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.floor(value)));
}

const indexedDbAvailable = typeof indexedDB !== 'undefined';

let enabled = true;
let budgetBytes = DEFAULT_TILE_STORE_BUDGET_BYTES;
let backend: 'indexeddb' | 'memory' = indexedDbAvailable ? 'indexeddb' : 'memory';
let persistenceDisabled = !indexedDbAvailable;
let db: IDBDatabase | null = null;
let openPromise: Promise<IDBDatabase | null> | null = null;
let persistRequested = false;
// Keys are prefixed store keys (`terrarium/z/x/y`). Map insertion order is the
// LRU order: oldest first, touched/written entries move to the end.
const meta = new Map<string, MetaEntry>();
const memoryTiles = new Map<string, TileRecord>();
let totalBytes = 0;
let queueTail: Promise<void> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = queueTail.then(task, task);
	queueTail = run.then(
		() => undefined,
		() => undefined,
	);
	return run;
}

function toStoreKey(tileKey: string): string {
	return tileKey.startsWith(KEY_PREFIX) ? tileKey : `${KEY_PREFIX}${tileKey}`;
}

function normalizeSize(size: unknown, fallback: number): number {
	if (typeof size === 'number' && Number.isFinite(size) && size >= 0) {
		return Math.floor(size);
	}
	return Number.isFinite(fallback) && fallback >= 0 ? Math.floor(fallback) : 0;
}

function isQuotaExceededError(error: unknown): boolean {
	if (typeof error !== 'object' || error === null) return false;
	const named = error as { name?: string; code?: number };
	return named.name === 'QuotaExceededError' || named.code === 22;
}

function requestPersistOnce(): void {
	if (persistRequested) return;
	persistRequested = true;
	try {
		if (typeof navigator === 'undefined') return;
		const storage = (navigator as Navigator & { storage?: StorageManager }).storage;
		const result = storage?.persist?.();
		if (result && typeof result.catch === 'function') void result.catch(() => undefined);
	} catch {
		// Persistence is best-effort.
	}
}

function transactionDone(tx: IDBTransaction): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error('Tile store transaction failed'));
		tx.onabort = () => reject(tx.error ?? new Error('Tile store transaction aborted'));
	});
}

function fallbackToMemory(): void {
	persistenceDisabled = true;
	backend = 'memory';
	db = null;
	openPromise = null;
	meta.clear();
	memoryTiles.clear();
	totalBytes = 0;
}

function openDatabaseRequest(): Promise<IDBDatabase> {
	return new Promise<IDBDatabase>((resolve, reject) => {
		if (typeof indexedDB === 'undefined') {
			reject(new Error('IndexedDB is unavailable'));
			return;
		}
		let request: IDBOpenDBRequest;
		try {
			request = indexedDB.open(DB_NAME, DB_VERSION);
		} catch (error) {
			reject(error);
			return;
		}
		let settled = false;
		request.onupgradeneeded = () => {
			try {
				const database = request.result;
				let store: IDBObjectStore;
				if (!database.objectStoreNames.contains(STORE_NAME)) {
					store = database.createObjectStore(STORE_NAME, { keyPath: 'key' });
				} else {
					store = request.transaction!.objectStore(STORE_NAME);
				}
				if (!store.indexNames.contains('lastAccess')) {
					store.createIndex('lastAccess', 'lastAccess', { unique: false });
				}
			} catch {
				// Let the open request fail if schema creation fails.
			}
		};
		request.onsuccess = () => {
			if (settled) {
				try {
					request.result.close();
				} catch {
					// Ignore close errors on a late connection.
				}
				return;
			}
			settled = true;
			resolve(request.result);
		};
		request.onerror = () => {
			if (settled) return;
			settled = true;
			reject(request.error ?? new Error('Tile store open failed'));
		};
		request.onblocked = () => {
			if (settled) return;
			settled = true;
			reject(new Error('Tile store open blocked'));
		};
	});
}

async function probeDatabase(database: IDBDatabase): Promise<boolean> {
	try {
		const tx = database.transaction(STORE_NAME, 'readwrite');
		const done = transactionDone(tx);
		const store = tx.objectStore(STORE_NAME);
		const probe: TileRecord = {
			key: PROBE_KEY,
			bytes: new ArrayBuffer(1),
			size: 1,
			lastAccess: Date.now(),
		};
		store.put(probe);
		const valid = await new Promise<boolean>((resolve, reject) => {
			const request = store.get(PROBE_KEY) as IDBRequest<TileRecord | undefined>;
			request.onsuccess = () => {
				const read = request.result;
				try {
					store.delete(PROBE_KEY);
				} catch (error) {
					reject(error);
					return;
				}
				resolve(
					Boolean(
						read &&
						read.bytes instanceof ArrayBuffer &&
						read.bytes.byteLength === 1 &&
						read.size === 1,
					),
				);
			};
			request.onerror = () => reject(request.error ?? new Error('Tile store probe failed'));
		});
		await done;
		return valid;
	} catch {
		return false;
	}
}

async function loadMeta(database: IDBDatabase): Promise<boolean> {
	meta.clear();
	totalBytes = 0;
	const records: Array<{ key: string; size: number; lastAccess: number }> = [];
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = database.transaction(STORE_NAME, 'readonly');
			const store = tx.objectStore(STORE_NAME);
			const request = store.openCursor();
			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return;
				const value = cursor.value as Partial<TileRecord> | null;
				const key = typeof value?.key === 'string' ? value.key : '';
				if (key && key !== PROBE_KEY && key.startsWith(KEY_PREFIX)) {
					const bytes = value?.bytes;
					const byteLength = bytes instanceof ArrayBuffer ? bytes.byteLength : 0;
					const size = normalizeSize(value?.size, byteLength);
					const lastAccess =
						typeof value?.lastAccess === 'number' && Number.isFinite(value.lastAccess)
							? value.lastAccess
							: 0;
					records.push({ key, size, lastAccess });
				}
				cursor.continue();
			};
			request.onerror = () => reject(request.error ?? new Error('Tile store scan failed'));
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(tx.error ?? new Error('Tile store scan failed'));
			tx.onabort = () => reject(tx.error ?? new Error('Tile store scan aborted'));
		});
	} catch {
		return false;
	}
	records.sort((a, b) => a.lastAccess - b.lastAccess);
	for (const record of records) {
		const prev = meta.get(record.key);
		if (prev) {
			totalBytes -= prev.size;
			meta.delete(record.key);
		}
		meta.set(record.key, { size: record.size, lastAccess: record.lastAccess });
		totalBytes += record.size;
	}
	return true;
}

async function openAndInitialize(): Promise<IDBDatabase | null> {
	if (backend === 'memory' || persistenceDisabled || typeof indexedDB === 'undefined') {
		backend = 'memory';
		persistenceDisabled = true;
		return null;
	}
	if (!openPromise) {
		openPromise = (async () => {
			requestPersistOnce();
			let database: IDBDatabase;
			try {
				database = await openDatabaseRequest();
			} catch {
				fallbackToMemory();
				return null;
			}
			const probeOk = await probeDatabase(database);
			if (!probeOk) {
				try {
					database.close();
				} catch {
					// Ignore close errors.
				}
				fallbackToMemory();
				return null;
			}
			const loaded = await loadMeta(database);
			if (!loaded) {
				try {
					database.close();
				} catch {
					// Ignore close errors.
				}
				fallbackToMemory();
				return null;
			}
			db = database;
			backend = 'indexeddb';
			openPromise = null;
			database.onversionchange = () => {
				try {
					database.close();
				} catch {
					// Ignore close errors.
				}
				if (db === database) db = null;
			};
			try {
				await evictLocked(database);
			} catch {
				// Leave over-budget entries for the next write/eviction pass.
			}
			return database;
		})();
	}
	try {
		return await openPromise;
	} catch {
		fallbackToMemory();
		return null;
	}
}

async function ensureDatabase(): Promise<IDBDatabase | null> {
	if (backend === 'memory' || persistenceDisabled) return null;
	if (db) return db;
	return openAndInitialize();
}

function readMemoryLocked(key: string): ArrayBuffer | null {
	const record = memoryTiles.get(key);
	if (!record) return null;
	memoryTiles.delete(key);
	record.lastAccess = Date.now();
	memoryTiles.set(key, record);
	return record.bytes;
}

function evictMemoryLocked(): void {
	while ((totalBytes > budgetBytes || memoryTiles.size > MAX_STORED_ENTRIES) && memoryTiles.size) {
		const oldest = memoryTiles.keys().next().value;
		if (oldest === undefined) break;
		const record = memoryTiles.get(oldest);
		memoryTiles.delete(oldest);
		if (record) totalBytes -= record.size;
	}
}

function writeMemoryLocked(key: string, bytes: ArrayBuffer, size: number): void {
	const prev = memoryTiles.get(key);
	if (prev) {
		totalBytes -= prev.size;
		memoryTiles.delete(key);
	}
	memoryTiles.set(key, {
		key,
		bytes: bytes.slice(0),
		size,
		lastAccess: Date.now(),
	});
	totalBytes += size;
	evictMemoryLocked();
}

async function readIdbLocked(database: IDBDatabase, key: string): Promise<ArrayBuffer | null> {
	const tx = database.transaction(STORE_NAME, 'readwrite');
	const done = transactionDone(tx);
	const store = tx.objectStore(STORE_NAME);
	const now = Date.now();
	const loaded = await new Promise<{ bytes: ArrayBuffer; size: number } | null>(
		(resolve, reject) => {
			const request = store.get(key) as IDBRequest<Partial<TileRecord> | undefined>;
			request.onsuccess = () => {
				const record = request.result;
				if (!record || !(record.bytes instanceof ArrayBuffer)) {
					resolve(null);
					return;
				}
				const size = normalizeSize(record.size, record.bytes.byteLength);
				try {
					store.put({
						key,
						bytes: record.bytes,
						size,
						lastAccess: now,
					} satisfies TileRecord);
					resolve({ bytes: record.bytes, size });
				} catch (error) {
					reject(error);
				}
			};
			request.onerror = () => reject(request.error ?? new Error('Tile store read failed'));
		},
	);
	await done;
	if (!loaded) return null;
	const prev = meta.get(key);
	if (prev) totalBytes -= prev.size;
	meta.delete(key);
	meta.set(key, { size: loaded.size, lastAccess: now });
	totalBytes += loaded.size;
	return loaded.bytes;
}

async function readLocked(tileKey: string): Promise<ArrayBuffer | null> {
	const key = toStoreKey(tileKey);
	if (backend === 'memory' || persistenceDisabled) return readMemoryLocked(key);
	const database = await ensureDatabase();
	if (!database || backend !== 'indexeddb') return readMemoryLocked(key);
	try {
		const bytes = await readIdbLocked(database, key);
		if (!enabled) return null;
		return bytes;
	} catch {
		return null;
	}
}

async function putIdbRecord(
	database: IDBDatabase,
	key: string,
	bytes: ArrayBuffer,
	size: number,
	lastAccess: number,
): Promise<void> {
	const tx = database.transaction(STORE_NAME, 'readwrite');
	const done = transactionDone(tx);
	tx.objectStore(STORE_NAME).put({ key, bytes, size, lastAccess } satisfies TileRecord);
	await done;
}

async function deleteKeysLocked(database: IDBDatabase, keys: string[]): Promise<void> {
	if (!keys.length) return;
	const tx = database.transaction(STORE_NAME, 'readwrite');
	const done = transactionDone(tx);
	const store = tx.objectStore(STORE_NAME);
	for (const key of keys) store.delete(key);
	await done;
	for (const key of keys) {
		const entry = meta.get(key);
		if (entry) {
			totalBytes -= entry.size;
			meta.delete(key);
		}
	}
}

async function evictOldestLocked(database: IDBDatabase, bytesNeeded: number): Promise<void> {
	const target = Math.max(0, Math.floor(bytesNeeded));
	const keys: string[] = [];
	let freed = 0;
	for (const [key, entry] of meta) {
		keys.push(key);
		freed += entry.size;
		if (keys.length >= 1 && freed >= target) break;
	}
	await deleteKeysLocked(database, keys);
}

async function evictLocked(database: IDBDatabase | null): Promise<void> {
	if (backend === 'memory') {
		evictMemoryLocked();
		return;
	}
	if (!database) return;
	if (totalBytes <= budgetBytes && meta.size <= MAX_STORED_ENTRIES) return;
	let over = totalBytes - budgetBytes;
	let extraEntries = Math.max(0, meta.size - MAX_STORED_ENTRIES);
	const keys: string[] = [];
	for (const [key, entry] of meta) {
		if (over <= 0 && extraEntries <= 0) break;
		keys.push(key);
		over -= entry.size;
		if (extraEntries > 0) extraEntries--;
	}
	await deleteKeysLocked(database, keys);
}

async function writeLocked(tileKey: string, bytes: ArrayBuffer, size: number): Promise<void> {
	if (!enabled) return;
	const key = toStoreKey(tileKey);
	if (backend === 'memory' || persistenceDisabled) {
		writeMemoryLocked(key, bytes, size);
		return;
	}
	const database = await ensureDatabase();
	if (!database || backend !== 'indexeddb') {
		if (enabled) writeMemoryLocked(key, bytes, size);
		return;
	}
	const now = Date.now();
	let stored = false;
	try {
		await putIdbRecord(database, key, bytes, size, now);
		stored = true;
	} catch (error) {
		if (isQuotaExceededError(error) && enabled) {
			try {
				await evictOldestLocked(database, size);
				if (!enabled) return;
				await putIdbRecord(database, key, bytes, size, Date.now());
				stored = true;
			} catch {
				if (enabled) {
					fallbackToMemory();
					writeMemoryLocked(key, bytes, size);
				}
				return;
			}
		} else {
			if (enabled) {
				fallbackToMemory();
				writeMemoryLocked(key, bytes, size);
			}
			return;
		}
	}
	if (!stored) return;
	const prev = meta.get(key);
	if (prev) totalBytes -= prev.size;
	meta.delete(key);
	meta.set(key, { size, lastAccess: now });
	totalBytes += size;
	try {
		await evictLocked(database);
	} catch {
		if (enabled) {
			fallbackToMemory();
			writeMemoryLocked(key, bytes, size);
		}
	}
}

export function configureTileStore(config: { enabled?: boolean; budgetBytes?: number }): void {
	if (typeof config.enabled === 'boolean') enabled = config.enabled;
	if (config.budgetBytes !== undefined) {
		budgetBytes = clampTileStoreBudgetBytes(config.budgetBytes);
	}
	if (enabled && backend === 'indexeddb' && !persistenceDisabled && !db && !openPromise) {
		void enqueue(async () => {
			try {
				await ensureDatabase();
			} catch {
				// Degrade silently to memory.
			}
		});
	}
	if (config.budgetBytes !== undefined) void evictTileStoreToBudget();
}

export function isTileStoreEnabled(): boolean {
	return enabled;
}

export function getTileStoreConfig(): TileStoreConfig {
	return { enabled, budgetBytes };
}

export function readTileFromStore(tileKey: string): Promise<ArrayBuffer | null> {
	if (!enabled) return Promise.resolve(null);
	return enqueue(async () => {
		if (!enabled) return null;
		try {
			return await readLocked(tileKey);
		} catch {
			return null;
		}
	}).catch(() => null);
}

export function writeTileToStore(
	tileKey: string,
	bytes: ArrayBuffer,
	size?: number,
): Promise<void> {
	if (!enabled) return Promise.resolve();
	const normalizedSize = normalizeSize(size, bytes.byteLength);
	return enqueue(async () => {
		if (!enabled) return;
		try {
			await writeLocked(tileKey, bytes, normalizedSize);
		} catch {
			// Storage failures never reject the fetch path.
		}
	}).catch(() => undefined);
}

export function evictTileStoreToBudget(): Promise<void> {
	return enqueue(async () => {
		if (backend === 'memory') {
			evictMemoryLocked();
			return;
		}
		const database = db ?? (enabled ? await ensureDatabase() : null);
		if (!database) {
			evictMemoryLocked();
			return;
		}
		try {
			await evictLocked(database);
		} catch {
			if (enabled) fallbackToMemory();
		}
	}).catch(() => undefined);
}

export function tileStoreStats(): Promise<TileStoreStats> {
	return enqueue(async () => {
		if (enabled && backend === 'indexeddb' && !persistenceDisabled && !db) {
			await ensureDatabase();
		}
		const isMemory = backend === 'memory';
		return {
			enabled,
			backend: isMemory ? 'memory' : 'indexeddb',
			entries: isMemory ? memoryTiles.size : meta.size,
			bytes: totalBytes,
			budgetBytes,
		} satisfies TileStoreStats;
	}).catch(() => ({
		enabled,
		backend: backend === 'memory' ? 'memory' : 'indexeddb',
		entries: 0,
		bytes: 0,
		budgetBytes,
	}));
}

export function disableTileStore(): void {
	enabled = false;
}
