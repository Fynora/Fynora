import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarks } from './marks';

describe('createMarks', () => {
  let host: HTMLElement;
  beforeEach(() => {
    document.body.innerHTML =
      '<div id="host"><p id="bare">Twelve</p><p id="styled" style="flex-grow: 3;" tabindex="0" data-on="">Kept</p></div>';
    host = document.getElementById('host')!;
  });

  it('puts the page back exactly as it was', () => {
    const before = host.outerHTML;
    const bare = document.getElementById('bare')!;
    const styled = document.getElementById('styled')!;
    const marks = createMarks();

    marks.style(bare, 'transform', 'translate3d(1px, 2px, 3px)');
    marks.style(bare, '--hf-k', '0.9');
    marks.style(styled, 'opacity', '0.5');
    marks.attr(bare, 'tabindex', '-1');
    marks.attr(styled, 'tabindex', '-1');
    marks.attr(styled, 'data-on', null);
    marks.text(bare, 'Three');
    expect(host.outerHTML).not.toBe(before);
    expect(bare.style.getPropertyValue('--hf-k')).toBe('0.9');
    expect(styled).not.toHaveAttribute('data-on');
    expect(bare).toHaveTextContent('Three');

    marks.clear();
    expect(host.outerHTML).toBe(before);
  });

  it('keeps a style the page set itself', () => {
    const styled = document.getElementById('styled')!;
    const marks = createMarks();
    marks.style(styled, 'opacity', '0');
    marks.clear();
    expect(styled.getAttribute('style')).toBe('flex-grow: 3;');
  });

  it('changes the text inside the node that is already there', () => {
    const bare = document.getElementById('bare')!;
    const node = bare.firstChild;
    const marks = createMarks();
    marks.text(bare, 'Three');
    expect(bare.firstChild).toBe(node);
    marks.clear();
    expect(bare.firstChild).toBe(node);
    expect(node?.nodeValue).toBe('Twelve');
  });

  it('writes nothing when nothing changes', () => {
    const bare = document.getElementById('bare')!;
    const setProperty = vi.spyOn(bare.style, 'setProperty');
    const setAttribute = vi.spyOn(bare, 'setAttribute');
    const marks = createMarks();
    for (let i = 0; i < 3; i += 1) {
      marks.style(bare, 'opacity', '1');
      marks.attr(bare, 'data-away', '');
    }
    expect(setProperty).toHaveBeenCalledTimes(1);
    expect(setAttribute).toHaveBeenCalledTimes(1);
    marks.style(bare, 'opacity', '0.5');
    expect(setProperty).toHaveBeenCalledTimes(2);
  });

  it('can be used again after it is cleared', () => {
    const bare = document.getElementById('bare')!;
    const marks = createMarks();
    marks.style(bare, 'opacity', '0');
    marks.clear();
    marks.style(bare, 'opacity', '0');
    expect(bare.style.opacity).toBe('0');
    marks.clear();
    expect(bare).not.toHaveAttribute('style');
  });
});
