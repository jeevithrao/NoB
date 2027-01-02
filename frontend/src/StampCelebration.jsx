import { useEffect, useRef, useState } from 'react'
import StampMark from './StampMark.jsx'
import { STAMP_CELEBRATION_MS } from './stamp-celebration.js'
import './stamp-celebration.css'

export default function StampCelebration({ slug, name, dialogRef, reducedMotion, onPassport }) {
  const [finished, setFinished] = useState(reducedMotion)
  const [imageFailed, setImageFailed] = useState(false)
  const buttonRef = useRef(null)

  useEffect(() => {
    if (reducedMotion) { setFinished(true); return }
    // Also reveal the action if an animationend event is lost (e.g. a backgrounded tab).
    const timeout = window.setTimeout(() => setFinished(true), STAMP_CELEBRATION_MS)
    return () => window.clearTimeout(timeout)
  }, [reducedMotion])

  useEffect(() => {
    if (finished && document.activeElement === dialogRef.current) {
      buttonRef.current?.focus({ preventScroll: true })
    }
  }, [finished, dialogRef])

  const artwork = slug === 'basavanagudi' && !imageFailed
  return (
    <div className="stamp-celebration-overlay">
      <div className={'stamp-celebration' + (finished ? ' is-finished' : '')}
        ref={dialogRef} role="dialog" aria-modal="true"
        aria-label={name + ' stamp collected'} tabIndex={-1}>
        <div className="stamp-celebration-kicker">My passport</div>
        <div className="stamp-celebration-heading">
          {finished ? 'One more footnote collected!' : 'A new stamp awaits'}
        </div>

        <div className="stamp-celebration-stage" aria-hidden="true">
          <div className="stamp-celebration-target" />
          <div className="stamp-celebration-shadow" />
          <div className="stamp-celebration-flight" onAnimationEnd={e => {
            if (e.target === e.currentTarget && e.animationName === 'stamp-celebration-land') setFinished(true)
          }}>
            <div className="stamp-celebration-spinner">
              <div className={'stamp-celebration-face stamp-celebration-front' + (artwork ? ' artwork' : '')}>
                {artwork ? (
                  <img src={import.meta.env.BASE_URL + 'stamps/basavanagudi.webp'} alt=""
                    width="1181" height="1181" onError={() => setImageFailed(true)} />
                ) : (
                  <><StampMark slug={slug} /><span>{name}</span></>
                )}
              </div>
              <div className="stamp-celebration-face stamp-celebration-back">
                <span>footnotes</span><small>of Bangalore</small><b>Audio walks</b>
              </div>
            </div>
          </div>
          <div className="stamp-celebration-sparkles">
            {[0, 1, 2, 3, 4, 5].map(i => <span key={i} />)}
          </div>
        </div>

        <div className="stamp-celebration-result" aria-hidden={!finished}>
          <div className="stamp-celebration-collected"><span aria-hidden="true">✓</span> Stamp collected</div>
          <h2>{name} completed!</h2>
          <p>A little piece of Bangalore, yours to keep.</p>
          <button ref={buttonRef} className="btn-primary stamp-celebration-cta"
            type="button" disabled={!finished} onClick={onPassport}>View my passport</button>
        </div>
      </div>
    </div>
  )
}
