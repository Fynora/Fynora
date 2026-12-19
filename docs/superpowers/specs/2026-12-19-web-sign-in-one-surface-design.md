# Web sign-in page: one surface and a 3D statement

Status: direction chosen by Sid, 2026-12-19, from a working mockup ("B, 3D statement"). Builds on
`2026-12-19-web-sign-in-redesign-design.md` and replaces its left side, its "Movement: none" rule and
its two-colour split. Everything else in that document still holds.

## Why

Sid, 2026-12-19, about the live page in the dark theme: "I need this design seamless with some
animation". The page was two halves with a line and a change of background between them.

## Approaches

Round one changed only the background and the motion of the existing layout. Sid liked none of them.
Round two changed the layout:

| Approach | Trade-off |
| --- | --- |
| A. One stream of money splits into categories and runs across the page behind the form | Most literal picture of the headline, but needs a canvas drawing every frame |
| **B. A sample statement lies tilted on the page and payments lift off it, each getting its category (chosen by Sid)** | Shows what Fynora does with a thing people recognise. The text on it is small, so it is a picture, not content |
| C. Loose dots gather into a rupee sign | Striking, but says nothing about statements |

## The design

- **One background** across the whole page: warm grey in the light theme, graphite in the dark one. No
  line, no gradient, no second colour. The left side now follows the person's theme.
- **Headline, then the two ticks, then the statement**, which runs off the bottom of the window.
- **The statement.** CSS 3D, no library and no canvas. Nine sample rows headed "Sample statement". Four
  of them lift off one after another and get a category. Screen readers skip it.
- **It may reach past the middle, never under the form.** Its size follows the window's width, so a gap
  is always left before the form.
- **Phones and tablets.** The logo and "See where every rupee went." stand on the same background. The
  statement is at the very bottom, after the legal links, so it never pushes Continue down. Its lower
  edge fades out, because iPhone Safari leaves a band of plain page under it.
- **iPhone Safari's bars.** Safari fills the areas behind its own bars with the body's colour, so the
  body takes the page's background on this screen.
- **The suspended and reactivate cards** are at most 464px wide: the 400px form plus their padding. They
  used to fill the whole column and would have covered the end of the statement.

## Movement

- On load the paper slides up (1 second), then the four payments lift in turn (about 2 seconds), then
  they float slightly. It starts when the statement comes into view, so phones see it too.
- With a mouse, the statement tilts a few degrees with the pointer.
- Only the statement moves, and only by transform: no fading, so no text passes through weak contrast,
  and nothing else on the page can shift. The form has no animation at all.
- With `prefers-reduced-motion`, the finished picture is there from the start and nothing moves.
- If the script never runs or the browser lacks a feature, the finished picture is what shows.

## Calls made here, not by Sid

- The electricity row is tagged "Utilities", the name of the app's own category. The mockup said "Bills".
- Field borders are one step darker in the light theme, because the page behind them is.
- The second headline sentence is no longer green, as in the mockup.
- The narrower suspended and reactivate cards, described above.

## Not changing

The steps, the fields, the wording, the buttons, and every request to the server.
The home page and its demo.

## How it is checked

Real browser at 320 to 1920px, both themes, every step: no sideways scrolling, gap between statement and
form, layout shift, keyboard focus, text contrast, reduced motion, short and tall windows. Full web
tests, lint and build.
