import StampMark from './StampMark.jsx'
import './passport-stamp.css'

// Only the neighbourhood passport's confirmed collected state reveals the artwork.
// Quest pieces and uncollected neighbourhoods continue using the existing marks.
export default function PassportStampFace({ slot }) {
  const artwork = slot.collected === true && slot.slug === 'basavanagudi'
  return (
    <div className={'stamp-face stamp-front ' + (slot.collected ? 'collected' : 'uncollected') + (artwork ? ' stamp-front-artwork' : '')}>
      {artwork ? (
        <div className="stamp-artwork-frame">
          <img src={`${import.meta.env.BASE_URL}stamps/basavanagudi.webp`} alt="" width="1181" height="1181" className="passport-stamp-artwork" />
        </div>
      ) : <StampMark slug={slot.slug} />}
      <div className={'stamp-name' + (slot.collected ? ' collected' : '')}>{slot.name}</div>
      {slot.collected && <div className="stamp-collected-label">✓ Stamped</div>}
    </div>
  )
}
