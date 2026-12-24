// The new home page's first paint used to wait for the app's whole stylesheet: every rule of every
// screen of the product, for a page that uses a fraction of them. Measured on a slow phone and line
// (e2e/home/measure.spec.ts), that wait was most of the time to the headline. So the prerender puts
// the rules this one page can use into the page file itself, and moves the link to the full
// stylesheet to the end of the body, where it no longer holds up what is above it.
//
// What "can use" means. No script runs before the full stylesheet is in: a browser does not run a
// page's scripts while a stylesheet the parser has met is still loading. So until then the page is
// the prerendered markup and whatever the browser itself does to it (hover, focus, an opened
// <details>). A rule is kept when every class, id, element name and attribute name its selector
// asks for is in that markup. An attribute's value is not asked about, nor a pseudo-class, nor
// anything inside :not() or :is(), so a rule for a state the browser sets is always kept: too many
// rules cost bytes, one too few changes the page. A rule for an attribute the markup does not have
// at all (the film's own states, which its script sets) is left for the full stylesheet. The kept
// rules stay in their order, and the full stylesheet later repeats them in the same order, so
// nothing changes when it arrives. e2e/home/first-paint.spec.ts holds all of this in a browser:
// scripts wait, and every element is styled before that stylesheet arrives as it is after.
import postcss from 'postcss';
import { JSDOM } from 'jsdom';

/** At-rules that only wrap other rules: kept for the rules kept inside them. */
const WRAPPERS = new Set(['media', 'supports', 'container', 'layer', 'document', 'starting-style', 'scope']);

/** One name of a selector, with the stylesheet's escapes undone, starting at `at`. */
function readName(selector, at) {
  let name = '';
  let i = at;
  while (i < selector.length) {
    const c = selector[i];
    if (c === '\\') {
      const hex = /^[0-9a-fA-F]{1,6}/.exec(selector.slice(i + 1));
      if (hex) {
        name += String.fromCodePoint(parseInt(hex[0], 16));
        i += 1 + hex[0].length;
        if (selector[i] === ' ') i += 1;
      } else {
        name += selector[i + 1] ?? '';
        i += 2;
      }
    } else if (/[\w-]/.test(c) || c > '\x7f') {
      name += c;
      i += 1;
    } else break;
  }
  return [name, i];
}

/** The index just past the bracket that closes the one at `at`, quotes and nesting respected. */
function skipBracket(selector, at) {
  const open = selector[at];
  const close = open === '(' ? ')' : ']';
  let depth = 0;
  let quote = '';
  for (let i = at; i < selector.length; i += 1) {
    const c = selector[i];
    if (c === '\\') i += 1;
    else if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === open) depth += 1;
    else if (c === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return selector.length;
}

/** The classes, ids, element names and attribute names one selector cannot match without. */
function asksFor(selector) {
  const classes = [];
  const ids = [];
  const tags = [];
  const attributes = [];
  let i = 0;
  let atStart = true;
  while (i < selector.length) {
    const c = selector[i];
    let name;
    if (c === '.') {
      [name, i] = readName(selector, i + 1);
      classes.push(name);
      atStart = false;
    } else if (c === '#') {
      [name, i] = readName(selector, i + 1);
      ids.push(name);
      atStart = false;
    } else if (c === '[') {
      const end = skipBracket(selector, i);
      let j = i + 1;
      while (selector[j] === ' ') j += 1;
      const [attribute, after] = readName(selector, j);
      // A namespaced name ([xlink|href]) is not asked about.
      if (attribute && selector[after] !== '|') attributes.push(attribute.toLowerCase());
      i = end;
      atStart = false;
    } else if (c === ':') {
      i += selector[i + 1] === ':' ? 2 : 1;
      [, i] = readName(selector, i);
      if (selector[i] === '(') i = skipBracket(selector, i);
      atStart = false;
    } else if (/[\s>+~]/.test(c)) {
      i += 1;
      atStart = true;
    } else if (atStart && /[a-zA-Z\\]/.test(c)) {
      [name, i] = readName(selector, i);
      tags.push(name.toLowerCase());
      atStart = false;
    } else {
      // `*`, `&`, or a character with no meaning here.
      i += 1;
      atStart = false;
    }
  }
  return { classes, ids, tags, attributes };
}

/** Attributes the browser itself sets, with no script: an opened <details>. */
const SET_BY_THE_BROWSER = new Set(['open']);

/** Elements whose text a browser does not draw. (It draws a <noscript>'s when scripts are off.) */
const NOT_DRAWN = new Set(['script', 'style', 'template']);
const TEXT_NODE = 3;

/** What the page's markup holds: its element names, classes, ids, attribute names and characters. */
function pageHolds(html) {
  // Read with a browser's own parsing rules (jsdom; scripts are not run, nothing is fetched), not
  // by patterns over the text: a pattern cannot tell a tag from the text of a script, a comment or
  // an attribute's value. Names are compared in lower case, as asksFor() reads them.
  const dom = new JSDOM(html);
  const tags = new Set();
  const classes = new Set();
  const ids = new Set();
  const attributes = new Set(SET_BY_THE_BROWSER);
  const characters = new Set();
  const draws = (text) => {
    for (const character of text) characters.add(character.codePointAt(0));
  };
  for (const element of dom.window.document.querySelectorAll('*')) {
    tags.add(element.localName.toLowerCase());
    for (const name of element.classList) classes.add(name);
    if (element.id) ids.add(element.id);
    for (const attribute of element.attributes) {
      attributes.add(attribute.name.toLowerCase());
      // An attribute's text can be drawn too: a picture's alt text, a field's placeholder.
      draws(attribute.value);
    }
    if (NOT_DRAWN.has(element.localName)) continue;
    for (const node of element.childNodes) if (node.nodeType === TEXT_NODE) draws(node.data);
  }
  dom.window.close();
  return { tags, classes, ids, attributes, characters };
}

function onPage(selector, page) {
  const { classes, ids, tags, attributes } = asksFor(selector);
  return (
    classes.every((name) => page.classes.has(name)) &&
    ids.every((name) => page.ids.has(name)) &&
    tags.every((name) => page.tags.has(name)) &&
    attributes.every((name) => page.attributes.has(name))
  );
}

/** Whether a unicode-range holds one of the page's characters. No range means every character. */
function rangeMeets(range, characters) {
  if (!range) return true;
  const spans = range.split(',').map((part) => {
    const [from, to] = part.trim().replace(/^u\+/i, '').split('-');
    return [parseInt(from.replaceAll('?', '0'), 16), parseInt((to ?? from).replaceAll('?', 'F'), 16)];
  });
  for (const character of characters) if (spans.some(([from, to]) => character >= from && character <= to)) return true;
  return false;
}

const declared = (node, property) => node.nodes?.find((child) => child.type === 'decl' && child.prop.toLowerCase() === property)?.value;
const isKeyframes = (node) => node.type === 'atrule' && /keyframes$/i.test(node.name);

/**
 * The part of a stylesheet a prerendered page can use before any script has run.
 *
 * @param {string} css  the built stylesheet
 * @param {string} html the whole page file
 * @returns {string}
 */
export function firstPaintCss(css, html) {
  const page = pageHolds(html);
  const root = postcss.parse(css);

  // First the style rules, since the font faces and keyframes are kept for what those rules name.
  // Of a list of selectors, the ones on the page: the others could not match anything.
  const kept = new Map();
  let keptText = '';
  root.walkRules((rule) => {
    for (let parent = rule.parent; parent; parent = parent.parent) {
      // A keyframe's own steps, and a rule nested in another rule: both go with their parent.
      if (isKeyframes(parent) || parent.type === 'rule') return;
    }
    const selectors = rule.selectors.filter((selector) => onPage(selector, page));
    if (selectors.length === 0) return;
    const copy = rule.clone();
    if (selectors.length < rule.selectors.length) copy.selectors = selectors;
    kept.set(rule, copy);
    keptText += copy.toString();
  });
  const names = (text) => new RegExp(`(^|[^\\w-])${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`);

  const pick = (node) => {
    if (node.type === 'rule') return kept.get(node) ?? null;
    if (node.type !== 'atrule') return node.type === 'comment' ? null : node.clone();
    const name = node.name.toLowerCase();
    if (name === 'font-face') {
      const family = (declared(node, 'font-family') ?? '').replace(/^['"]|['"]$/g, '');
      return keptText.includes(family) && rangeMeets(declared(node, 'unicode-range'), page.characters) ? node.clone() : null;
    }
    if (isKeyframes(node)) return names(node.params.trim()).test(keptText) ? node.clone() : null;
    if (!WRAPPERS.has(name) || !node.nodes) return node.clone();
    const inside = node.nodes.map(pick).filter(Boolean);
    if (inside.length === 0) return null;
    const wrapper = node.clone();
    wrapper.removeAll();
    wrapper.append(inside);
    return wrapper;
  };

  return root.nodes.map(pick).filter(Boolean).map((node) => node.toString()).join('');
}

const STYLESHEET = /<link\b[^>]*\brel="stylesheet"[^>]*>/g;

/**
 * The page file with its first-paint rules in a <style> where the stylesheet link was, and that
 * link moved to the end of the body. Throws, and so fails the build, on a page it does not know
 * how to change or on rules that could not sit inside the page file.
 *
 * @param {string} html the whole page file, markup included
 * @param {(href: string) => string} readCss the text of the stylesheet a link names
 * @returns {string}
 */
export function withFirstPaintCss(html, readCss) {
  const links = html.match(STYLESHEET) ?? [];
  const headEnd = html.indexOf('</head>');
  const bodyEnd = html.lastIndexOf('</body>');
  if (links.length !== 1 || html.indexOf(links[0]) > headEnd || bodyEnd < headEnd) {
    throw new Error(`prerender: expected one stylesheet link, in the page's head; found ${links.length}.`);
  }
  const [link] = links;
  const href = /\bhref="([^"]+)"/.exec(link)?.[1];
  if (!href) throw new Error('prerender: the one stylesheet link has no address.');

  const rules = firstPaintCss(readCss(href), html);
  if (!rules) throw new Error(`prerender: no rule of ${href} applies to the page; the page or the stylesheet is not what was expected.`);
  if (/<\/style/i.test(rules)) throw new Error('prerender: the first-paint rules would end their own <style> element.');
  for (const [, , address] of rules.matchAll(/url\(\s*(['"]?)([^'")]*)/g)) {
    if (!address.startsWith('/') && !address.startsWith('data:')) {
      throw new Error(`prerender: the first-paint rules name the address "${address}", which means something else from the page than from the stylesheet.`);
    }
  }

  const moved = `${html.slice(0, bodyEnd)}${link}\n${html.slice(bodyEnd)}`;
  // A function, so a "$" in the rules is not read as a replacement pattern. The first match is the
  // link in the head.
  return moved.replace(link, () => `<style data-first-paint>${rules}</style>`);
}
