import { homeCopy } from './homeCopy';
import { CATEGORY_ROWS } from './sampleMonth';

/**
 * Twelve of the built-in category names, in two rows. In the plain page they stand still and
 * wrap; the movement code later runs each row sideways (`data-drift`).
 *
 * The id is where the film's Skip goes: this is the first thing after the film.
 */
export function CategoriesSection() {
  return (
    <section id="categories" className="hf-band">
      <h2 className="hf-sr">{homeCopy.names.categories}</h2>
      {CATEGORY_ROWS.map((row, i) => (
        <ul key={row[0]} className="hf-drift" data-drift={i}>
          {row.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      ))}
    </section>
  );
}
