import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { barTotal } from '../../lib/moneyFlow';
import type { MoneyFlow } from '../../types';
import { describePart, partName, SLOTS, slotOf, type BarPart } from './flowLayout';
import { rupees } from './rupees';

/** Largest category first, then the rest, then what was kept. Grey to green is the only meaning colour carries. */
const COLOURS = ['#F4F1EC', '#D3CEC4', '#B5B0A6', '#99958C', '#837F77', '#7A766E', '#8ED3AE', '#3DA870'];

interface Props {
  flow: MoneyFlow;
  drawn: BarPart[];
  /** Names and amounts in a list under the bar, where the bar is too short to carry them. */
  list: boolean;
  /** Grow the bar in from the left, once. */
  fill: boolean;
  /** Let the parts slide to their new sizes. */
  reshaping: boolean;
  /** The part being read: pointed at, or chosen. */
  activeKey: string | null;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  onPoint: (key: string | null) => void;
}

/** One month's money as a bar. Every part is a button; the arrow keys move along them and Tab leaves. */
export function FlowBar({ flow, drawn, list, fill, reshaping, activeKey, selectedKey, onSelect, onPoint }: Props) {
  const group = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const bySlot = new Map(drawn.map((p, i) => [slotOf(p.part, i), p]));
  const stop = drawn.some((p) => p.part.key === selectedKey) ? selectedKey : drawn[0]?.part.key;

  function onKeyDown(e: KeyboardEvent) {
    const buttons = [...(group.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    buttons[(to + buttons.length) % buttons.length].focus();
  }

  const button = ({ part }: BarPart) => {
    const name = partName(flow, part);
    const { share } = describePart(flow, part);
    return {
      type: 'button' as const,
      'data-amount': part.shown,
      'data-flow-part': part.key,
      'aria-label': [name, rupees(part.shown), share].filter(Boolean).join(', '),
      'aria-pressed': part.key === selectedKey,
      tabIndex: part.key === stop ? 0 : -1,
      // Reaching a part by keyboard reads it out; a press decides for itself, in onClick.
      onPointerDown: () => { pressing.current = true; },
      onFocus: () => { if (!pressing.current) onSelect(part.key); },
      onClick: () => {
        pressing.current = false;
        onPoint(null);
        onSelect(part.key === selectedKey ? null : part.key);
      },
      onPointerEnter: (e: PointerEvent) => { if (e.pointerType !== 'touch') onPoint(part.key); },
    };
  };
  const label = (p: BarPart) => (
    <span data-part-label className="flow-label">
      <span className="block truncate text-[#B5B2A9]">{partName(flow, p.part)}</span>
      <span className="block whitespace-nowrap font-semibold">{rupees(p.part.shown)}</span>
    </span>
  );
  const grow = (p: BarPart | undefined): CSSProperties => ({ flexGrow: p ? p.part.shown / (barTotal(flow) ?? 1) : 0 });
  const dimmed = (p: BarPart | undefined) => (p && activeKey !== null && p.part.key !== activeKey ? ' is-dimmed' : '')
    + (p && p.part.key === activeKey ? ' is-active' : '');
  const groupProps = {
    ref: group, role: 'group', 'aria-label': 'Where the money went', onKeyDown,
    onPointerLeave: () => onPoint(null),
    onPointerUp: () => { pressing.current = false; },
    onPointerCancel: () => { pressing.current = false; },
  };
  const moves = `${fill ? ' is-filling' : ''}${reshaping ? ' is-reshaping' : ''}`;
  const slots = Array.from({ length: SLOTS }, (_, slot) => slot);

  if (list) {
    return (
      <>
        <div aria-hidden="true" className={`flow-bar is-short${moves}`}>
          {slots.map((slot) => {
            const p = bySlot.get(slot);
            return (
              <span key={slot} className={`flow-part${p ? '' : ' is-empty'}${dimmed(p)}`} style={grow(p)}>
                <i className="flow-colour" style={{ background: COLOURS[slot] }} />
              </span>
            );
          })}
        </div>
        <div {...groupProps} className="flow-list">
          {drawn.map((p, i) => (
            <button key={p.part.key} {...button(p)} className={`flow-item${p.part.key === activeKey ? ' is-active' : ''}`}>
              <i aria-hidden="true" style={{ background: COLOURS[slotOf(p.part, i)] }} />
              {label(p)}
            </button>
          ))}
        </div>
      </>
    );
  }
  return (
    <div {...groupProps} className={`flow-bar${moves}`}>
      {/* Every slot stays on the page, empty or not, so a change of month reshapes the bar instead of replacing it. */}
      {slots.map((slot) => {
        const p = bySlot.get(slot);
        return (
          <button
            key={slot} {...(p ? button(p) : { type: 'button', disabled: true, 'aria-hidden': true, tabIndex: -1 })}
            className={`flow-part${p ? '' : ' is-empty'}${dimmed(p)}`} style={grow(p)}
          >
            <i className="flow-colour" style={{ background: COLOURS[slot] }} />
            {p?.labelled && label(p)}
          </button>
        );
      })}
    </div>
  );
}
