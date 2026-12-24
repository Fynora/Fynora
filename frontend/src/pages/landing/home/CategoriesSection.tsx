import { homeCopy } from './homeCopy';
import { CATEGORY_ROWS } from './sampleMonth';

/**
 * Twelve of the built-in category names, in two rows. In the plain page they stand still and
 * wrap; with the film on, the movement code runs each row sideways (`data-drift`).
 *
 * A row that runs has no end, so each row's names are drawn a second time (`data-copy`): the copy
 * is what comes into view as the first set leaves. The plain page does not show it, and it is
 * nothing to a screen reader. Every second name is drawn as an outline, so a row holds an even
 * number of names and the copy carries the pattern on unbroken.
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
          {row.map((name) => (
            <li key={`copy ${name}`} data-copy="" aria-hidden="true">
              {name}
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}
