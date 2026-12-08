import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type TrackPoint = {
  id?: number;
  searchId: string;
  trackId: string;
  userId: string;
  lat: number;
  lng: number;
  accuracy: number;
  speed: number | null;
  recordedAt: string;
};

export type PendingAction = {
  id?: number;
  searchId: string;
  userId: string;
  createdAt: string;
  type: 'comment' | 'finding';
  body?: string;
  coordinates?: [number, number];
  findingKind?: 'item' | 'trace' | 'witness' | 'hazard';
  note?: string;
  photo?: Blob;
};

interface TracklineOfflineDB extends DBSchema {
  trackPoints: { key: number; value: TrackPoint; indexes: { 'by-search': string; 'by-track': string } };
  pendingActions: { key: number; value: PendingAction; indexes: { 'by-search': string; 'by-user': string } };
}

let dbPromise: Promise<IDBPDatabase<TracklineOfflineDB>> | undefined;
function getDB() {
  dbPromise ??= openDB<TracklineOfflineDB>('trackline-offline', 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        const store = db.createObjectStore('trackPoints', { keyPath: 'id', autoIncrement: true });
        store.createIndex('by-search', 'searchId');
        store.createIndex('by-track', 'trackId');
      }
      if (oldVersion < 2) {
        const store = db.createObjectStore('pendingActions', { keyPath: 'id', autoIncrement: true });
        store.createIndex('by-search', 'searchId');
        store.createIndex('by-user', 'userId');
      }
    },
  });
  return dbPromise;
}

export async function enqueueTrackPoint(point: TrackPoint) {
  const db = await getDB();
  return db.add('trackPoints', point);
}

export async function queuedTrackPoints(searchId: string, userId: string) {
  const db = await getDB();
  const points = await db.getAllFromIndex('trackPoints', 'by-search', searchId);
  return points.filter(point => point.userId === userId).sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

export async function removeQueuedTrackPoints(ids: number[]) {
  if (!ids.length) return;
  const db = await getDB();
  const tx = db.transaction('trackPoints', 'readwrite');
  await Promise.all(ids.map(id => tx.store.delete(id)));
  await tx.done;
}

export async function enqueueAction(action: PendingAction) {
  const db = await getDB();
  return db.add('pendingActions', action);
}

export async function queuedActions(searchId: string, userId: string) {
  const db = await getDB();
  const actions = await db.getAllFromIndex('pendingActions', 'by-search', searchId);
  return actions.filter(action => action.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function removeQueuedActions(ids: number[]) {
  if (!ids.length) return;
  const db = await getDB();
  const tx = db.transaction('pendingActions', 'readwrite');
  await Promise.all(ids.map(id => tx.store.delete(id)));
  await tx.done;
}
