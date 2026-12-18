import { WAVE_HEIGHTS, playbackPosition, barFill } from './audio-waveform.js'

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

export default function AudioWaveform({ current, duration, playing, onSeek, label = 'Seek audio' }) {
  const { total, elapsed, progress } = playbackPosition(current, duration)
  const max = Math.max(1, Math.ceil(total))
  return (
    <div className="audio-waveform-control">
      <div className="audio-waveform-scrubber">
        <div className={`walk-waveform${playing ? ' is-playing' : ''}`} aria-hidden="true">
          {WAVE_HEIGHTS.map((height, index) => (
            <i key={index} style={{ '--wave-h': `${height}px`, '--wave-fill': `${barFill(progress, index)}%`, '--wave-delay': `${index * -83}ms` }} />
          ))}
        </div>
        <input type="range" className="waveform-seek" min={0} max={max} step={1}
          value={elapsed === total && total > 0 ? max : Math.round(elapsed)} disabled={!total} aria-label={label}
          aria-valuetext={`${clock(elapsed)} of ${clock(total)}`}
          onChange={event => onSeek(Math.min(total, Number(event.target.value)))} />
      </div>
      <div className="audio-times"><span>{clock(elapsed)}</span><span>{clock(total)}</span></div>
    </div>
  )
}
