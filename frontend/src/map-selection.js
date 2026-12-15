// Keep a neutral route-only renderer during the asynchronous offline lookup.
// Only a settled miss or renderer failure may enable configured online tiles.
export async function resolveSavedMap({ points, signal, lookup, loadRenderer, onResult }) {
  try {
    const release = await lookup({ points, signal })
    if (signal.aborted) return
    if (!release) { onResult({ phase: 'fallback', status: 'No covering offline map · route only' }); return }
    const { createOfflineRenderer } = await loadRenderer()
    if (!signal.aborted) onResult({ phase: 'offline', selected: { release, create: createOfflineRenderer } })
  } catch {
    if (!signal.aborted) onResult({ phase: 'fallback', status: 'Saved map unavailable · route only' })
  }
}
export function mapView(selection, request, enabled, online) {
  const phase = !enabled ? 'fallback' : selection?.request === request ? selection.phase : 'checking'
  return {
    selected: phase === 'offline' ? selection.selected : null,
    allowOnlineTiles: Boolean(online && phase === 'fallback'),
    status: phase === 'checking' ? 'Checking saved map…' : enabled && selection?.request === request ? selection.status : 'Basemap unavailable · route only',
  }
}
