/**
 * Everything the film writes onto the page goes through here, so that it can all be taken off
 * again: the plain page must come back exactly as React drew it.
 *
 * A write that would change nothing is not made. Most frames move only a few things, and the
 * browser is not asked about the rest.
 */
export interface Marks {
  /** `prop` as CSS writes it: `transform`, `margin-top`, `--hf-k`. */
  style(el: HTMLElement, prop: string, value: string): void;
  /** `null` takes the attribute off. */
  attr(el: Element, name: string, value: string | null): void;
  text(el: Element, value: string): void;
  /** Takes off what was written on one element: its styles go, its attributes are as first found. */
  forget(el: Element): void;
  /** Takes off every style, and puts back every attribute and text as it was first found. */
  clear(): void;
}

export function createMarks(): Marks {
  const styles = new Map<HTMLElement, Map<string, string>>();
  const attrs = new Map<Element, Map<string, { was: string | null; now: string | null }>>();
  const texts = new Map<Element, { was: string; now: string }>();

  // React keeps hold of the text node it made, so the text is changed in that node where there
  // is one, and the node is still React's afterwards.
  const write = (el: Element, value: string): void => {
    const node = el.firstChild;
    if (node && node.nodeType === 3 && !node.nextSibling) node.nodeValue = value;
    else el.textContent = value;
  };

  const unstyle = (el: HTMLElement, mine: Map<string, string>): void => {
    for (const prop of mine.keys()) el.style.removeProperty(prop);
    // An element that had no style attribute is left without one, not with an empty one.
    if (el.getAttribute('style') === '') el.removeAttribute('style');
  };
  const unname = (el: Element, mine: Map<string, { was: string | null; now: string | null }>): void => {
    for (const [name, entry] of mine) {
      if (entry.was === null) el.removeAttribute(name);
      else el.setAttribute(name, entry.was);
    }
  };

  return {
    style(el, prop, value) {
      let mine = styles.get(el);
      if (!mine) styles.set(el, (mine = new Map()));
      if (mine.get(prop) === value) return;
      mine.set(prop, value);
      el.style.setProperty(prop, value);
    },

    attr(el, name, value) {
      let mine = attrs.get(el);
      if (!mine) attrs.set(el, (mine = new Map()));
      let entry = mine.get(name);
      if (!entry) mine.set(name, (entry = { was: el.getAttribute(name), now: el.getAttribute(name) }));
      if (entry.now === value) return;
      entry.now = value;
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    },

    text(el, value) {
      let entry = texts.get(el);
      if (!entry) texts.set(el, (entry = { was: el.textContent ?? '', now: el.textContent ?? '' }));
      if (entry.now === value) return;
      entry.now = value;
      write(el, value);
    },

    forget(el) {
      const mine = styles.get(el as HTMLElement);
      if (mine) {
        unstyle(el as HTMLElement, mine);
        styles.delete(el as HTMLElement);
      }
      const named = attrs.get(el);
      if (named) {
        unname(el, named);
        attrs.delete(el);
      }
    },

    clear() {
      for (const [el, mine] of styles) unstyle(el, mine);
      styles.clear();
      for (const [el, mine] of attrs) unname(el, mine);
      attrs.clear();
      for (const [el, entry] of texts) write(el, entry.was);
      texts.clear();
    },
  };
}
