import { describe, expect, it } from 'vitest';
import { firstPaintCss, withFirstPaintCss } from './firstPaintCss.mjs';

const page = (body: string) => `<!doctype html><html lang="en"><head><title>t</title></head><body class="bg-bg">${body}</body></html>`;
const HOME = page('<div id="root"><main class="home-film marketing"><h1 class="hf-title">See ₹1</h1><details class="hf-menu"><summary>Menu</summary></details><a class="md:flex w-[10px]" href="/x.y">x</a></main></div>');

describe('firstPaintCss: the rules a prerendered page can use before any script has run', () => {
  it('keeps a rule whose classes, ids and elements are all on the page, and drops the rest', () => {
    const css = '.hf-title{color:red}.hf-gone{color:blue}h1{margin:0}table{border:0}#root{min-height:1px}#modal{top:0}.home-film .hf-title{font-weight:800}.home-film .hf-gone{top:0}';
    expect(firstPaintCss(css, HOME)).toBe('.hf-title{color:red}h1{margin:0}#root{min-height:1px}.home-film .hf-title{font-weight:800}');
  });

  it('keeps the page-wide rules', () => {
    const css = ':root{--a:1}*,::before,::after{box-sizing:border-box}html{line-height:1.5}body{margin:0}.bg-bg{background:#fff}.marketing{--m-ink:#111}';
    expect(firstPaintCss(css, HOME)).toBe(css);
  });

  // A state the browser or a script sets later is not in the markup. Such a rule stays whenever the
  // rest of its selector is on the page: dropping one would change the page for a visitor who
  // hovers, tabs or opens the menu before the full stylesheet is in.
  it('keeps a rule for a state the browser sets: a pseudo-class, an opened <details>, :not(), :is()', () => {
    const css = [
      '.hf-title:hover{color:red}',
      '.hf-title:focus-visible::after{outline:1px solid}',
      '.hf-menu[open] summary{color:red}',
      '.hf-title:not(.hf-gone){top:0}',
      '.hf-title:not([data-film]){top:0}',
      '.home-film :is(h1,.hf-gone){left:0}',
      'a[href$=".y"]{right:0}',
    ].join('');
    expect(firstPaintCss(css, HOME)).toBe(css);
  });

  // An attribute that is nowhere in the markup can only be put there by a script, and no script
  // runs before the full stylesheet is in. The film's own states are most of these.
  it('drops a rule for an attribute only a script could set, whatever its value', () => {
    const css = '.home-film[data-film="on"] .hf-title{opacity:0}[hidden]{display:none}.hf-title[data-film]{top:0}';
    expect(firstPaintCss(css, HOME)).toBe('');
    const set = HOME.replace('class="home-film marketing"', 'class="home-film marketing" data-film="off"').replace('<summary>', '<summary hidden="">');
    expect(firstPaintCss(css, set)).toBe(css);
  });

  it('reads an attribute name whatever follows it in the markup', () => {
    const html = page('<input class="hf-title" disabled><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>');
    const css = '.hf-title[disabled]{top:0}svg[viewBox]{left:0}path[d]{right:0}';
    expect(firstPaintCss(css, html)).toBe(css);
  });

  it('reads class names the way a stylesheet escapes them', () => {
    const css = '.md\\:flex{display:flex}.w-\\[10px\\]{width:10px}.lg\\:flex{display:flex}.\\32xl\\:grid{display:grid}';
    expect(firstPaintCss(css, HOME)).toBe('.md\\:flex{display:flex}.w-\\[10px\\]{width:10px}');
  });

  it('keeps, of a list of selectors, the ones that are on the page', () => {
    expect(firstPaintCss('.hf-gone,.hf-title,h1:hover{top:0}.hf-gone,.hf-away{top:1px}', HOME)).toBe('.hf-title,h1:hover{top:0}');
    expect(firstPaintCss('.hf-title, .hf-gone, h1 {top:0}', HOME)).toBe('.hf-title, h1 {top:0}');
  });

  it('keeps a media, supports or starting-style block only for the rules kept inside it', () => {
    const css =
      '@media (min-width:768px){.hf-title{top:0}.hf-gone{top:1px}}@media print{.hf-gone{top:0}}@supports (display:grid){@media (min-width:1px){.hf-title{left:0}}}@starting-style{.home-film[data-film]:before,.hf-title{opacity:0}}@starting-style{.hf-gone{opacity:0}}';
    expect(firstPaintCss(css, HOME)).toBe(
      '@media (min-width:768px){.hf-title{top:0}}@supports (display:grid){@media (min-width:1px){.hf-title{left:0}}}@starting-style{.hf-title{opacity:0}}',
    );
  });

  it('keeps a font face only if a kept rule names its family and the page has a character in its range', () => {
    const face = (family: string, range: string) => `@font-face{font-family:${family};src:url(/assets/a.woff2) format("woff2");unicode-range:${range}}`;
    const used = '.hf-title{font-family:"Inter Rupee",Inter,sans-serif}';
    const css = [
      face('Inter', 'U+0000-00FF'), // kept: the page has plain letters
      face('Inter', 'U+0400-045F'), // dropped: no Cyrillic on the page
      face('Inter', 'U+20AD-20C4'), // kept: the range holds the rupee sign
      face("'Inter Rupee'", 'U+20B9'), // kept
      face('Inter', 'U+1E??'), // dropped: a wildcard range the page has nothing in
      face('Caveat', 'U+0000-00FF'), // dropped: no kept rule names the family
      '@font-face{font-family:Inter;src:url(/assets/b.woff2)}', // kept: no range means every character
      used,
    ].join('');
    expect(firstPaintCss(css, HOME)).toBe(
      [face('Inter', 'U+0000-00FF'), face('Inter', 'U+20AD-20C4'), face("'Inter Rupee'", 'U+20B9'), '@font-face{font-family:Inter;src:url(/assets/b.woff2)}', used].join(''),
    );
  });

  it('keeps the keyframes a kept rule plays, and no others', () => {
    const css = '@keyframes hf-in{from{opacity:0}to{opacity:1}}@keyframes spin{to{rotate:1turn}}.hf-title{animation:hf-in 1s}.hf-gone{animation:spin 1s}';
    expect(firstPaintCss(css, HOME)).toBe('@keyframes hf-in{from{opacity:0}to{opacity:1}}.hf-title{animation:hf-in 1s}');
  });

  it('keeps the order of the rules, which decides which one wins', () => {
    const css = '.hf-title{color:red}.hf-gone{color:green}.hf-title{color:blue}';
    expect(firstPaintCss(css, HOME)).toBe('.hf-title{color:red}.hf-title{color:blue}');
  });

  it('does not take a class named inside a script or a style block for one on the page', () => {
    const html = page('<script type="application/ld+json">{"a":"<p class=\\"hf-gone\\">"}</script><p class="hf-title">x</p>');
    expect(firstPaintCss('.hf-gone{top:0}.hf-title{top:1px}', html)).toBe('.hf-title{top:1px}');
  });

  // The page is read the way a browser reads it, not by patterns over its text. These are the
  // places where the two differ (a code scan of the first version named the first of them).
  it('reads the page as a browser does: odd end tags, comments, a ">" inside a value', () => {
    const css = '.hf-gone{top:0}.hf-title{top:1px}i{left:0}';
    const kept = '.hf-title{top:1px}';
    expect(firstPaintCss(css, page('<script>var a = \'<i class="hf-gone">\';</script ><p class="hf-title">x</p>'))).toBe(kept);
    expect(firstPaintCss(css, page('<style>.a::after{content:"<i class=hf-gone>"}</style\n><p class="hf-title">x</p>'))).toBe(kept);
    expect(firstPaintCss(css, page('<!-- <i class="hf-gone">old</i> --><p class="hf-title">x</p>'))).toBe(kept);
    expect(firstPaintCss(css, page('<p title="a > <i class=hf-gone>" class="hf-title">x</p>'))).toBe(kept);
    expect(firstPaintCss(css, page('<P CLASS="hf-title" Data-Film=on>x</P>'))).toBe(kept);
  });

  it('counts a character of an attribute as one the page may draw, and a script’s as not', () => {
    const face = (range: string) => `@font-face{font-family:A;src:url(/a.woff2);unicode-range:${range}}`;
    const css = `${face('U+20B9')}${face('U+3A9')}.hf-title{font-family:A}`;
    const html = page('<script>var omega = "Ω";</script><p class="hf-title" aria-label="₹ in">x</p>');
    expect(firstPaintCss(css, html)).toBe(`${face('U+20B9')}.hf-title{font-family:A}`);
  });

  it('reads the name of an element or an attribute whatever its case', () => {
    const html = page('<svg viewBox="0 0 1 1"><foreignObject><p class="hf-title">x</p></foreignObject></svg>');
    const css = 'svg[viewBox] foreignObject .hf-title{top:0}';
    expect(firstPaintCss(css, html)).toBe(css);
  });
});

describe('withFirstPaintCss: the page file carries those rules, and the full stylesheet moves to its end', () => {
  const LINK = '<link rel="stylesheet" crossorigin href="/assets/index-abc.css">';
  const html = `<!doctype html><html><head><title>t</title>\n  ${LINK}\n</head><body class="bg-bg"><div id="root"><h1 class="hf-title">x</h1></div>\n</body>\n</html>`;
  const css = '.hf-title{color:red}.hf-gone{color:blue}';
  const read = (href: string) => (href === '/assets/index-abc.css' ? css : '');

  it('puts the rules in the head, where the stylesheet link was', () => {
    const out = withFirstPaintCss(html, read);
    const head = out.slice(0, out.indexOf('</head>'));
    expect(head).toContain('<style data-first-paint>.hf-title{color:red}</style>');
    expect(head).not.toContain('rel="stylesheet"');
  });

  it('links the full stylesheet once, as the last thing in the body', () => {
    const out = withFirstPaintCss(html, read);
    expect(out.split(LINK)).toHaveLength(2);
    expect(out).toMatch(/<\/div>\n<link rel="stylesheet" crossorigin href="\/assets\/index-abc\.css">\n<\/body>/);
  });

  it('refuses a page with no stylesheet link, or with two', () => {
    expect(() => withFirstPaintCss(html.replace(LINK, ''), read)).toThrow(/one stylesheet/);
    expect(() => withFirstPaintCss(html.replace(LINK, LINK + LINK), read)).toThrow(/one stylesheet/);
  });

  it('refuses rules that could not sit inside the page file', () => {
    // An address relative to the stylesheet's own folder would point somewhere else from the page.
    expect(() => withFirstPaintCss(html, () => '.hf-title{background:url(a.png)}')).toThrow(/address/);
    expect(() => withFirstPaintCss(html, () => '.hf-gone{top:0}')).toThrow(/no rule/);
  });

  // The stylesheet tool writes such text escaped, which a browser reads back as the same text.
  // Seen with postcss 8.5; the function also refuses it, should a later version stop escaping.
  it('cannot be ended early by text inside a rule', () => {
    const out = withFirstPaintCss(html, () => '.hf-title::after{content:"</style><p>"}');
    expect(out.match(/<\/style/gi)).toHaveLength(1);
    expect(out.indexOf('</style>')).toBeGreaterThan(out.indexOf('<p>'));
  });

  it('accepts an address from the site root and one that is the data itself', () => {
    const out = withFirstPaintCss(html, () => '.hf-title{background:url(/assets/a.png),url("data:image/png;base64,AA==")}');
    expect(out).toContain('url(/assets/a.png)');
  });
});
