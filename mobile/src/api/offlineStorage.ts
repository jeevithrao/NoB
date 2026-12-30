import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from './constants';
import type { DownloadedTour, SessionEventIn } from '../types';

export async function saveDownloadedTour(tourId: string, data: DownloadedTour): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.DOWNLOADED_TOUR_PREFIX + tourId, JSON.stringify(data));
}

export async function getDownloadedTour(tourId: string): Promise<DownloadedTour | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.DOWNLOADED_TOUR_PREFIX + tourId);
  return raw ? JSON.parse(raw) : null;
}

/** Serialize AsyncStorage read/modify/write operations for each session. */
const tails = new Map<string, Promise<unknown>>();
function serialized<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
  const prior = tails.get(sessionId) || Promise.resolve();
  const next = prior.catch(() => {}).then(task);
  tails.set(sessionId, next);
  void next.finally(() => {
    if (tails.get(sessionId) === next) tails.delete(sessionId);
  }).catch(() => {});
  return next;
}
const eventKey = (sessionId: string) => STORAGE_KEYS.PENDING_EVENTS_PREFIX + sessionId;
async function readEvents(sessionId: string): Promise<SessionEventIn[]> {
  const raw = await AsyncStorage.getItem(eventKey(sessionId));
  return raw ? JSON.parse(raw) : [];
}

export function queueSessionEvent(sessionId: string, event: SessionEventIn): Promise<void> {
  return serialized(sessionId, async () => {
    const queue = await readEvents(sessionId);
    queue.push(event);
    await AsyncStorage.setItem(eventKey(sessionId), JSON.stringify(queue));
  });
}
export function getQueuedEvents(sessionId: string): Promise<SessionEventIn[]> {
  return serialized(sessionId, () => readEvents(sessionId));
}
export function acknowledgeQueuedEvents(sessionId: string, ids: string[]): Promise<void> {
  return serialized(sessionId, async () => {
    const acknowledged = new Set(ids);
    const queued = (await readEvents(sessionId)).filter(e => !acknowledged.has(e.client_event_id));
    await AsyncStorage.setItem(eventKey(sessionId), JSON.stringify(queued));
  });
}
