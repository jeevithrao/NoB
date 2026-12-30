import React, { useEffect, useRef, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import type { AudioPlayer } from 'expo-audio';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ScreenContainer } from '../components/ScreenContainer';
import { PrimaryButton } from '../components/PrimaryButton';
import {
  getDownloadedTour,
  queueSessionEvent,
  getQueuedEvents,
  acknowledgeQueuedEvents,
} from '../api/offlineStorage';
import { distanceMeters } from '../api/geo';
import { createEventDrainer } from '../../../shared/event-drain';
import { sessionsApi } from '../api/endpoints';
import { uuidv4 } from '../api/uuid';
import { colors, spacing } from '../theme';
import type { AppStackParamList } from '../navigation/types';
import type { DownloadedTour, StopWithAudio } from '../types';

type Props = NativeStackScreenProps<AppStackParamList, 'ActiveWalk'>;

export function ActiveWalkScreen({ route, navigation }: Props) {
  const { tourId, sessionId } = route.params;
  const [tour, setTour] = useState<DownloadedTour | null>(null);
  const [visitedStopIds, setVisitedStopIds] = useState<Set<string>>(new Set());
  const [activeStop, setActiveStop] = useState<StopWithAudio | null>(null);
  const [nearestDistance, setNearestDistance] = useState<number | null>(null);
  const [completing, setCompleting] = useState(false);
  const [narrating, setNarrating] = useState(false);

  const playerRef = useRef<AudioPlayer | null>(null);
  const locationSubscription = useRef<Location.LocationSubscription | null>(null);
  const visitedRef = useRef<Set<string>>(new Set());
  const narratingRef = useRef(false);
  const completingRef = useRef(false);
  const drainer = useRef<ReturnType<typeof createEventDrainer> | null>(null);
  const setNarration = (value: boolean) => { narratingRef.current = value; setNarrating(value); };
  if (!drainer.current) drainer.current = createEventDrainer(
    () => getQueuedEvents(sessionId),
    batch => sessionsApi.submitEventsBatch(sessionId, batch),
    ids => acknowledgeQueuedEvents(sessionId, ids)
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const downloaded = await getDownloadedTour(tourId);
      if (!downloaded || cancelled) return;
      setTour(downloaded);

      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
      });

      const subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 5 },
        (position) => {
          if (cancelled) return;
          void handlePositionUpdate(
            downloaded,
            position.coords.latitude,
            position.coords.longitude
          ).catch(() => Alert.alert('Could not record checkpoint', 'Please try again.'));
        }
      );
      if (cancelled) subscription.remove(); else locationSubscription.current = subscription;
    })().catch(() => { if (!cancelled) Alert.alert('Walk unavailable', 'Check location and audio permissions.'); });

    void flushQueuedEvents();

    return () => {
      cancelled = true;
      locationSubscription.current?.remove();
      playerRef.current?.release();
    };
  }, [tourId]);

  async function handlePositionUpdate(
    downloaded: DownloadedTour,
    lat: number,
    lng: number
  ) {
    const nextStop = downloaded.tourPackage.stops.find(
      (s) => !visitedRef.current.has(s.id)
    );
    if (!nextStop) return;

    const distance = distanceMeters(
      lat,
      lng,
      Number(nextStop.lat),
      Number(nextStop.lng)
    );
    setNearestDistance(Number.isFinite(distance) ? distance : null);

    if (distance <= nextStop.trigger_radius_m) {
      await handleArrivedAtStop(downloaded, nextStop);
    }
  }

  async function handleArrivedAtStop(
    downloaded: DownloadedTour,
    stop: StopWithAudio
  ) {
    if (visitedRef.current.has(stop.id) || narratingRef.current || completingRef.current) return;
    setNarration(true);
    visitedRef.current.add(stop.id);
    setVisitedStopIds(new Set(visitedRef.current));
    setActiveStop(stop);

    try { await queueSessionEvent(sessionId, {
      client_event_id: uuidv4(),
      stop_id: stop.id,
      event_type: 'arrived',
      occurred_at: new Date().toISOString(),
    }); } catch (error) {
      visitedRef.current.delete(stop.id);setVisitedStopIds(new Set(visitedRef.current));setNarration(false);throw error;
    }

    await playStopAudio(downloaded, stop);
    void flushQueuedEvents();
  }

  async function playStopAudio(downloaded: DownloadedTour, stop: StopWithAudio) {
    try {
      playerRef.current?.release();

      const localUri = downloaded.audioLocalPaths[stop.id] || stop.audio_url;
      const player = createAudioPlayer({ uri: localUri });
      playerRef.current = player;
      await queueSessionEvent(sessionId, {
        client_event_id: uuidv4(),
        stop_id: stop.id,
        event_type: 'audio_started',
        occurred_at: new Date().toISOString(),
      });

      let finished = false;
      player.addListener('playbackStatusUpdate', async (status) => {
        if (finished) return;
        if (status.error || status.playbackState === 'failed') {
          finished = true;
          setNarration(false);
          Alert.alert('Audio unavailable', 'The checkpoint was recorded, but narration could not be played.');
          return;
        }
        if (status.didJustFinish) {
          finished = true;
          try {
            await queueSessionEvent(sessionId, {
              client_event_id: uuidv4(),
              stop_id: stop.id,
              event_type: 'audio_finished',
              occurred_at: new Date().toISOString(),
            });
            void flushQueuedEvents();
          } catch { Alert.alert('Could not record audio completion', 'Audio progress could not be saved on this device.'); }
          finally { setNarration(false); }
        }
      });
      player.play();
    } catch {
      setNarration(false);
      Alert.alert('Audio unavailable', 'The checkpoint was recorded, but narration could not be played.');
    }
  }

  async function flushQueuedEvents() {
    try { await drainer.current!(); return true; }
    catch { return false; } // preserved locally for the next attempt
  }

  async function handleCompleteWalk() {
    if (completingRef.current || narratingRef.current) return;
    completingRef.current = true;
    setCompleting(true);
    try {
      if (!await flushQueuedEvents()) throw new Error('Walk events are still waiting to sync. Reconnect and retry.');
      await sessionsApi.complete(sessionId);
      navigation.replace('WalkComplete', { tourId, sessionId });
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not complete walk. Try again.');
      completingRef.current = false;
      setCompleting(false);
    }
  }

  if (!tour) {
    return (
      <ScreenContainer>
        <Text style={styles.muted}>Loading walk…</Text>
      </ScreenContainer>
    );
  }

  const stops = tour.tourPackage.stops;
  const remainingStops = stops.filter((s) => !visitedStopIds.has(s.id));
  const nextStop = remainingStops[0] ?? null;

  return (
    <ScreenContainer>
      {/* Active stop card */}
      {activeStop && (
        <View style={styles.activeCard}>
          <Text style={styles.activeLabel}>{narrating ? 'NOW PLAYING' : 'LAST CHECKPOINT'}</Text>
          <Text style={styles.activeName}>{activeStop.name}</Text>
          {activeStop.narrative_text && (
            <Text style={styles.activeNarrative}>{activeStop.narrative_text}</Text>
          )}
        </View>
      )}

      {/* Distance to next stop */}
      {nextStop && nearestDistance !== null && (
        <View style={styles.distanceRow}>
          <Text style={styles.distanceLabel}>Next stop</Text>
          <Text style={styles.distanceName}>{nextStop.name}</Text>
          <Text style={styles.distanceValue}>
            {nearestDistance < 1000
              ? `${Math.round(nearestDistance)}m away`
              : `${(nearestDistance / 1000).toFixed(1)}km away`}
          </Text>
        </View>
      )}

      {/* Stops list */}
      <FlatList
        data={stops}
        keyExtractor={(s) => s.id}
        style={styles.list}
        renderItem={({ item }) => {
          const visited = visitedStopIds.has(item.id);
          const isActive = activeStop?.id === item.id;
          return (
            <View style={[styles.stopRow, isActive && styles.stopRowActive]}>
              <View
                style={[
                  styles.stopDot,
                  visited && styles.stopDotVisited,
                  isActive && styles.stopDotActive,
                ]}
              />
              <Text style={[styles.stopName, visited && styles.stopNameVisited]}>
                {item.name}
              </Text>
            </View>
          );
        }}
      />

      {/* Complete button — shown after last stop visited */}
      {remainingStops.length === 0 && (
        <PrimaryButton
          title={completing ? 'Saving…' : narrating ? 'Listen to the final narration' : 'Complete walk'}
          onPress={handleCompleteWalk}
          disabled={completing || narrating}
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  muted: { color: colors.textMuted, fontFamily: 'SpaceMono', fontSize: 14 },
  activeCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: spacing.md,
    marginBottom: spacing.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
  },
  activeLabel: {
    color: colors.primary,
    fontSize: 10,
    letterSpacing: 2,
    fontFamily: 'SpaceMono',
    marginBottom: 4,
  },
  activeName: { color: colors.text, fontSize: 18, fontFamily: 'SpaceMono', fontWeight: '600' },
  activeNarrative: { color: colors.textMuted, fontSize: 13, marginTop: 6, lineHeight: 20 },
  distanceRow: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  distanceLabel: { color: colors.textMuted, fontSize: 11, letterSpacing: 1 },
  distanceName: { color: colors.text, fontSize: 15, fontWeight: '600', marginTop: 2 },
  distanceValue: { color: colors.primary, fontSize: 22, fontWeight: '700', marginTop: 4 },
  list: { flex: 1 },
  stopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  stopRowActive: { backgroundColor: colors.surface, borderRadius: 8, paddingHorizontal: 8 },
  stopDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.border,
    marginRight: 12,
  },
  stopDotVisited: { backgroundColor: colors.success },
  stopDotActive: { backgroundColor: colors.primary },
  stopName: { color: colors.textMuted, fontSize: 14 },
  stopNameVisited: { color: colors.text },
});