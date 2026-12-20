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
- **Phones and tablets: a moving headline, no statement.** Sid saw the statement on a phone and did not
  want it there (2026-12-20): only a cut corner showed, mostly behind Safari's bar. Of three flat ideas
  (moving headline, spending bar, drifting payments) Sid chose the headline. "See where every rupee
  went." stands on two lines above the form. On load the second line passes four sample payments, each
  getting its category, and stops on the sentence. The logo and headline are as wide as the form, so
  their left edges line up on tablets. The bigger headline moves Continue down by about 50px.
  The forgot, reset and verification pages show it too (Sid, 2026-12-20), as plain words, because the
  form's own heading is the main one there. Where such a page has no field, such as a link that has
  expired, it repeats for as long as the page is open.
- **iPhone Safari's bars.** Safari fills the areas behind its own bars with the body's colour, so the
  body takes the page's background on this screen.
- **The suspended and reactivate cards** are at most 464px wide: the 400px form plus their padding. They
  used to fill the whole column and would have covered the end of the statement.

## Movement

- On load the paper slides up (1 second), then the four payments lift in turn (about 2 seconds), then
  they float slightly.
- On phones the headline plays for 4.8 seconds, rests 2 seconds on the sentence, and plays again
  (Sid, 2026-12-20). Once someone goes into a field it rolls to the sentence in 0.4 seconds and stays
  still for good, so nothing moves while they type (Sid, 2026-12-20). Screen readers get the sentence once and never the sample
  payments.
- WCAG 2.2.2 asks for a way to pause movement that runs longer than five seconds. The repeating headline
  has no pause button; going into a field stops it, and so does the phone's reduced-motion setting.
- With a mouse, the statement tilts a few degrees with the pointer.
- Only the statement and the headline move, and only by transform: no fading, so no text passes
  through weak contrast, and nothing else on the page can shift. The form has no animation at all.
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
