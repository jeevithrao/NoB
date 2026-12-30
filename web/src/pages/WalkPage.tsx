import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '../components/Button';
import { useAuth } from '../context/AuthContext';
import { toursApi, sessionsApi } from '../api/endpoints';
import { distanceMeters } from '../lib/geo';
import { createEventDrainer } from '../../../shared/event-drain.ts';
import { uuidv4 } from '../lib/uuid';
import { queueSessionEvent, getQueuedEvents, acknowledgeQueuedEvents } from '../lib/offlineQueue';
import type { StopWithAudio, TourPackage } from '../api/types';

type Phase = 'loading' | 'route_to_start' | 'walking' | 'finishing' | 'error';

export function WalkPage() {
  const { tourId } = useParams<{ tourId: string }>();
  const navigate = useNavigate();
  const { deviceId } = useAuth();

  const [phase, setPhase] = useState<Phase>('loading');
  const [errorMessage, setErrorMessage] = useState('');
  const [pkg, setPkg] = useState<TourPackage | null>(null);
  const [distanceToNext, setDistanceToNext] = useState<number | null>(null);
  const [visited, setVisited] = useState<Set<string>>(new Set());
  const [activeStop, setActiveStop] = useState<StopWithAudio | null>(null);
  const [narrating, setNarrating] = useState(false);

  const visitedRef = useRef<Set<string>>(new Set());
  const watchId = useRef<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const pkgRef = useRef<TourPackage | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const drainRef = useRef<(() => Promise<void>) | null>(null);
  const narratingRef = useRef(false);
  const completingRef = useRef(false);
  const audioEvents = useRef(new Set<string>());
  const setNarration = (on: boolean) => { narratingRef.current = on; setNarrating(on); };

  useEffect(() => {
    if (!tourId || !deviceId) return;
    (async () => {
      try {
        const detail = await toursApi.get(tourId);
        const session = await sessionsApi.createOrResume(tourId);
        const tourPackage = await toursApi.getPackage(tourId, deviceId);
        setPkg(tourPackage);
        pkgRef.current = tourPackage;
        sessionIdRef.current = session.id;
        drainRef.current = createEventDrainer(
          () => getQueuedEvents(session.id),
          batch => sessionsApi.submitEventsBatch(session.id, batch),
          ids => acknowledgeQueuedEvents(session.id, ids)
        );

        // Mark stops the backend already recorded as visited (e.g. resuming
        // after closing the tab) as already done.
        void detail;
        setPhase('route_to_start');
      } catch (err: any) {
        setErrorMessage(err?.message || 'Could not start this walk.');
        setPhase('error');
      }
    })();

    return () => {
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    };
  }, [tourId, deviceId]);

  const flushQueuedEvents = useCallback(async () => {
    if (!drainRef.current) return false;
    try { await drainRef.current(); return true; } catch { return false; }
  }, []);

  const handleCompleteWalk = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (!sid || !tourId || completingRef.current || narratingRef.current) return;
    completingRef.current = true;
    setPhase('finishing');
    try {
      if (!await flushQueuedEvents()) throw new Error('Walk events are still waiting to sync. Reconnect and retry.');
      await sessionsApi.complete(sid);
      navigate(`/tours/${tourId}/complete`);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not confirm completion. Try again.');
      completingRef.current = false;
      setPhase('walking');
    }
  }, [tourId, navigate, flushQueuedEvents]);

  const handleArrivedAtStop = useCallback(async (stop: StopWithAudio) => {
    const sid = sessionIdRef.current;
    if (!sid || visitedRef.current.has(stop.id) || narratingRef.current || completingRef.current) return;
    try {
      queueSessionEvent(sid, {
        client_event_id: uuidv4(), stop_id: stop.id,
        event_type: 'arrived', occurred_at: new Date().toISOString(),
      });
    } catch {
      setErrorMessage('Could not save this checkpoint. Try again.');
      return;
    }
    visitedRef.current.add(stop.id);
    setVisited(new Set(visitedRef.current));
    narratingRef.current = true;
    setNarrating(true);
    setActiveStop(stop);
    void flushQueuedEvents();
  }, [flushQueuedEvents]);

  const recordAudio = (stop: StopWithAudio, type: 'audio_started' | 'audio_finished') => {
    const sid = sessionIdRef.current, key = stop.id + ':' + type;
    if (!sid || audioEvents.current.has(key)) return;
    try {
      queueSessionEvent(sid, {
        client_event_id: uuidv4(), stop_id: stop.id,
        event_type: type, occurred_at: new Date().toISOString(),
      });
      audioEvents.current.add(key);
      void flushQueuedEvents();
    } catch { setErrorMessage('Could not save audio progress.'); }
  };

  function startWatchingLocation() {
    if (!navigator.geolocation) {
      setErrorMessage('This browser does not support geolocation.');
      setPhase('error');
      return;
    }
    setPhase('walking');

    watchId.current = navigator.geolocation.watchPosition(
      (position) => {
        const currentPkg = pkgRef.current;
        if (!currentPkg) return;
        const nextStop = currentPkg.stops.find((s) => !visitedRef.current.has(s.id));
        if (!nextStop) return;

        const distance = distanceMeters(
          position.coords.latitude,
          position.coords.longitude,
          Number(nextStop.lat),
          Number(nextStop.lng)
        );
        setDistanceToNext(Number.isFinite(distance) ? distance : null);

        if (distance <= nextStop.trigger_radius_m) {
          handleArrivedAtStop(nextStop);
        }
      },
      (geoError) => {
        setErrorMessage(`Location error: ${geoError.message}. Check location permissions and try again.`);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  if (phase === 'loading') {
    return <p className="max-w-2xl mx-auto px-5 py-16 text-kaapi/50 font-mono text-sm">Preparing your walk\u2026</p>;
  }

  if (phase === 'error' && !pkg) {
    return (
      <div className="max-w-2xl mx-auto px-5 py-16 text-center">
        <p className="text-verdigris-dark font-body">{errorMessage}</p>
        <Button variant="secondary" className="mt-6" onClick={() => navigate(-1)}>
          Go back
        </Button>
      </div>
    );
  }

  if (!pkg) return null;

  if (phase === 'route_to_start') {
    const firstStop = pkg.stops[0];
    return (
      <div className="max-w-md mx-auto px-5 py-16 text-center">
        <p className="font-mono text-xs tracking-widest text-oxide uppercase mb-3">Stop 1 of {pkg.stops.length}</p>
        <h1 className="font-display text-2xl font-semibold text-kaapi">{firstStop.name}</h1>
        <p className="text-kaapi/70 mt-4 leading-relaxed">
          Head to the starting point. Once you\u2019re within range, narration begins automatically \u2014
          keep this tab open and location access allowed.
        </p>
        <Button className="mt-8 w-full" onClick={startWatchingLocation}>
          I\u2019ve arrived \u2014 start the walk
        </Button>
      </div>
    );
  }

  // phase === 'walking' | 'finishing'
  return (
    <div className="max-w-2xl mx-auto px-5 py-10">
      <h1 className="font-display text-2xl font-semibold text-kaapi">{pkg.name}</h1>
      <p className="font-mono text-xs text-kaapi/60 mt-1">
        {visited.size} of {pkg.stops.length} stops visited
      </p>

      {errorMessage && <p className="text-verdigris-dark text-sm mt-4">{errorMessage}</p>}

      {activeStop && (
        <div className="mt-6 border-2 border-oxide rounded-md p-5 bg-paper">
          <p className="font-mono text-[11px] tracking-widest text-oxide uppercase mb-1">{narrating ? 'Now playing' : 'Last checkpoint'}</p>
          <h2 className="font-display text-lg font-semibold text-kaapi">{activeStop.name}</h2>
          {activeStop.narrative_text && (
            <p className="text-kaapi/70 text-sm mt-2 leading-relaxed">{activeStop.narrative_text}</p>
          )}
          <audio key={activeStop.id} ref={audioRef} src={activeStop.audio_url} autoPlay controls className="w-full mt-4"
            onPlay={() => recordAudio(activeStop, 'audio_started')}
            onEnded={() => { recordAudio(activeStop, 'audio_finished'); setNarration(false); }}
            onError={() => { setNarration(false); setErrorMessage('Narration could not be played. You can continue the walk.'); }} />
        </div>
      )}

      {distanceToNext !== null && visited.size < pkg.stops.length && (
        <p className="text-center font-mono text-xs text-kaapi/50 mt-6">
          ~{Math.round(distanceToNext)} m to next stop
        </p>
      )}

      <ul className="mt-8 flex flex-col divide-y divide-kaapi/10">
        {pkg.stops.map((stop, i) => (
          <li key={stop.id} className="flex items-center gap-3 py-3">
            <span className={`font-mono text-xs w-5 ${visited.has(stop.id) ? 'text-verdigris' : 'text-kaapi/40'}`}>
              {i + 1}
            </span>
            <span className={`text-sm flex-1 ${visited.has(stop.id) ? 'text-verdigris' : 'text-kaapi'}`}>
              {stop.name}
            </span>
            {visited.has(stop.id) && <span className="text-verdigris text-sm">\u2713</span>}
            {!visited.has(stop.id) && (
              <button
                onClick={() => handleArrivedAtStop(stop)}
                disabled={narrating || phase === 'finishing'}
                className="font-mono text-[10px] text-kaapi/40 underline hover:text-oxide"
              >
                mark manually
              </button>
            )}
          </li>
        ))}
      </ul>

      <Button
        variant="secondary"
        loading={phase === 'finishing'}
        disabled={narrating}
        onClick={handleCompleteWalk}
        className="mt-8 w-full"
      >
        {narrating ? 'Listen to narration first' : visited.size === pkg.stops.length ? 'Complete walk' : 'End walk now'}
      </Button>
    </div>
  );
}
