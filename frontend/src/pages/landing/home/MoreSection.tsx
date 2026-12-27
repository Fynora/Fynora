import { Link } from 'react-router-dom';
import { home } from '../landing-config';
import { MORE_BUDGETS, MORE_PEOPLE } from './sampleMonth';
import { SplitHeading } from './SplitHeading';

type TileId = (typeof home.more.tiles)[number]['id'];

/**
 * The ground each tile stands on. A tile not named here is the statement's own white. The four
 * grounds are the page's own colours (homeColours.test.ts measures the words on each of them).
 */
const TONES: Partial<Record<TileId, 'wash' | 'mint' | 'dark'>> = {
  people: 'wash',
  goals: 'dark',
  insights: 'mint',
  events: 'dark',
  converter: 'wash',
};

/** The free converter's own page. It needs no account, so this tile alone leads somewhere. */
const CONVERTER = '/bank-statement-to-excel';

/**
 * What else the product does, as seven tiles: the block the "Features" link in the top bar opens
 * (owner decision 2026-12-26: a block on the home page, not a page of its own and not a menu).
 * Before it, that link opened "Correct it once", which is one feature and not the list.
 *
 * The rows drawn under People and the bars under Budgets are invented, for the eye only: a screen
 * reader hears each tile's name and sentence, which say the same thing in words. The note under
 * the block says the figures are a sample.
 */
export function MoreSection() {
  return (
    <section id="more-features" className="hf-section hf-more">
      <div className="hf-wrap">
        <SplitHeading>{home.more.heading}</SplitHeading>
        <p className="hf-lead">{home.more.lead}</p>
        <ul className="hf-more-grid">
          {home.more.tiles.map((tile) => (
            <li key={tile.id} className="hf-more-tile" data-tile={tile.id} data-tone={TONES[tile.id]}>
              <h3>{tile.name}</h3>
              <p>{tile.line}</p>
              {tile.id === 'people' && (
                <ul className="hf-more-people" data-sample="" aria-hidden="true">
                  {MORE_PEOPLE.map(([name, state, tone]) => (
                    <li key={name}>
                      <span>{name}</span>
                      <b data-tone={tone}>{state}</b>
                    </li>
                  ))}
                </ul>
              )}
              {tile.id === 'budgets' && (
                <ul className="hf-more-bars" data-sample="" aria-hidden="true">
                  {MORE_BUDGETS.map(([category, spent, limit, said]) => (
                    <li key={category}>
                      <span>{category}</span>
                      <b>{said}</b>
                      {/* As wide as the share of the limit that is spent. */}
                      <i style={{ width: `${(spent / limit) * 100}%` }} />
                    </li>
                  ))}
                </ul>
              )}
              {tile.id === 'converter' && (
                <Link to={CONVERTER} className="hf-more-link">
                  {home.more.converterLink}
                </Link>
              )}
            </li>
          ))}
        </ul>
        <p className="hf-small" aria-hidden="true">
          {home.more.sampleNote}
        </p>
      </div>
    </section>
  );
}
