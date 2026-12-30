/** Drain a durable event queue in bounded batches, only acknowledging accepted
 * snapshots. A single-flight drain prevents concurrent requests from deleting
 * events appended while a request was in flight. Rejected writes stay queued.
 */
export function createEventDrainer<T extends {client_event_id: string}>(
  read: () => Promise<T[]> | T[],
  submit: (batch: T[]) => Promise<{accepted: number; duplicate: number}>,
  acknowledge: (ids: string[]) => Promise<void> | void,
) {
  let flight: Promise<void> | null = null;
  return function drain(): Promise<void> {
    if (!flight) {
      flight = (async () => {
        for (;;) {
          const batch = (await read()).slice(0, 200);
          if (!batch.length) return;
          const response = await submit(batch);
          if (response.accepted + response.duplicate !== batch.length) {
            throw new Error('Could not confirm every queued event.');
          }
          await acknowledge(batch.map(event => event.client_event_id));
        }
      })().finally(() => { flight = null; });
    }
    return flight;
  };
}
