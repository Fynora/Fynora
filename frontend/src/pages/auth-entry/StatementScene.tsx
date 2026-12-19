import { useEffect, useRef, useState } from 'react';

// Sample data, in the shape the home page's demo uses (landing/import-story/SampleTransactions.tsx).
// A row with a category is one of the payments that lift off the page; its line on the paper is left
// empty. The categories are the app's own default names, "Food" shortened as it is there.
const ROWS = [
  { label: 'Salary credit', amount: '+₹1,24,500.00' },
  { label: 'Amazon Pay', amount: '−₹2,450.00', category: 'Shopping' },
  { label: 'ATM withdrawal', amount: '−₹5,000.00' },
  { label: 'Swiggy Bangalore', amount: '−₹860.00', category: 'Food' },
  { label: 'UPI transfer', amount: '−₹1,200.00' },
  { label: 'Electricity bill', amount: '−₹1,780.00', category: 'Utilities' },
  { label: 'Petrol pump', amount: '−₹1,500.00' },
  { label: 'Netflix subscription', amount: '−₹649.00', category: 'Subscriptions' },
  { label: 'Interest credit', amount: '+₹312.00' },
];

// How far the statement turns from its resting angle when the mouse is at the window's edge.
const TURN_DEGREES = 3.5;
const LEAN_DEGREES = 3;

const matches = (query: string) => window.matchMedia?.(query).matches ?? false;

/**
 * The sign-in page's sample statement: lying tilted, with payments lifting off it one by one and
 * getting their categories. A picture, not content, so screen readers skip it and nothing in it can
 * be pressed. All its looks and motion are in index.css (`.statement-scene`), sized in `em`, so one
 * font size scales the whole picture.
 *
 * The finished picture is what shows by default. The motion only runs *towards* it, so a browser that
 * can't run it, or a person who asked for less motion, still sees everything.
 */
export function StatementScene({ className = '', followsMouse = false }: { className?: string; followsMouse?: boolean }) {
  const sceneRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  // Held at its first frame until it is on screen: on a phone it is below the form.
  const [waiting, setWaiting] = useState(() => typeof IntersectionObserver !== 'undefined');

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setWaiting(false);
      observer.disconnect();
    }, { threshold: 0.25 });
    observer.observe(scene);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!followsMouse || !matches('(hover: hover) and (pointer: fine)') || matches('(prefers-reduced-motion: reduce)')) return;
    function onPointerMove(event: MouseEvent) {
      const style = tiltRef.current?.style;
      style?.setProperty('--turn', `${(event.clientX / window.innerWidth - 0.5) * 2 * TURN_DEGREES}deg`);
      style?.setProperty('--lean', `${(0.5 - event.clientY / window.innerHeight) * 2 * LEAN_DEGREES}deg`);
    }
    window.addEventListener('pointermove', onPointerMove);
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [followsMouse]);

  return (
    <div ref={sceneRef} aria-hidden="true" className={`statement-scene ${waiting ? 'is-waiting' : ''} ${className}`}>
      <div ref={tiltRef} className="statement-tilt">
        <div className="statement-paper">
          <p className="statement-title">Sample statement</p>
          <p className="statement-period">1 to 31 August 2026</p>
          {ROWS.map(({ label, amount, category }) => (
            <p key={label} className="statement-row">
              {!category && <><span>{label}</span><span>{amount}</span></>}
            </p>
          ))}
        </div>
        {ROWS.map(({ label, amount, category }, row) => category && (
          <div key={label} className="statement-lift" style={{ '--row': row } as React.CSSProperties}>
            <span className="statement-shade" />
            <p className="statement-slip">
              <span>{label}<span className="statement-category">{category}</span></span>
              <span>{amount}</span>
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
