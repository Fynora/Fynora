# Where the film differs from the mock-up, and why

`mockup.spec.ts` compares the statement and its twelve rows on the real page with the boxes
recorded from the approved mock-up (`mockup-poses.json`), and allows 1px. A row of the table
below raises that allowance for one screen size, one moment of the film (or a run of moments,
`0.95-4.35`, both ends counted, or `all`), and the statement, the rows, or both (`all`). Where
more than one row applies, the largest allowance holds.

A row belongs here only with a measured cause: what is different on the real page, and the
number that shows it. A difference nobody has explained is a fault in the page, to be fixed, not
a row to add.

| Size | Moment | What | Allowed px | Why |
| --- | --- | --- | --- | --- |
| 844x390 | all | all | 21.3 | Header room. The mock-up kept 54px for the header on a screen under 620px tall; the real header ends at 72px there as everywhere. The flat statement is 302px tall from 80px down, the mock-up's 320px from 62px: 18.00px, and 21.09px for a row in the air on its way to the bar. |
| 390x800 | all | all | 20.8 | The check's three messages. The real page carries the reviewed sentences whole, and the longest runs to four lines here where the mock-up's shortened one ran to three (87px against 65px). The statement gets that much less room: 493.41px tall against 514px, rows of 32.30px against 34.02px. |
| 360x640 | all | all | 22.5 | The same longer sentences as at 390x800: the statement is 338.72px tall against 361px (22.28px), and takes the smaller type. |
| 360x640 | 0 | all | 215.6 | The first frame is the plain page. The mock-up hid the two promises under the buttons on a short phone and drew the statement already shortened; the real first screen keeps the promises, so the statement starts 75px lower, and at the plain page's full size (514px tall, rows of 34px, against 361px and 21.26px). The last row is 215.38px lower. |
| 360x640 | 0.5 | all | 96.7 | Half way from that first frame to the fitted statement: the last row is 96.46px lower than the mock-up's. (A statement that starts under the foot of the first screen comes up a little sooner than the mock-up's, so that a quarter of the screen is statement once the headline has gone; here that is 6px at this moment.) |
| 768x1024 | 0 | rows | 2.2 | Lifted rows. In one column the mock-up stood four rows 6px nearer the eye, which drew them up to 1.99px larger; the real statement lies flat there, as the plain page's does. |
| 1440x860 | 1.5 | rows | 9.4 | The held row, and a fault in the recording, not in the page (see "The held row at 1.5" below). At rest the real page has the row that does not add up 26px nearer the eye and 2.03px to the left: 609.68px wide against the recorded 600.35px, 9.33px. Every other row is within half a pixel. |
| 1280x720 | 1.5 | rows | 9.4 | The same held row: 609.68px wide against 600.35px, 9.33px. |
| 1024x768 | 1.5 | rows | 7.7 | The same held row on a narrower statement: 499.94px wide against 492.29px, 7.65px. |
| 768x1024 | 1.5 | rows | 2.1 | The same held row in one column, where it is not brought nearer, only moved to the left: 2.04px. |
| 768x1024 | 0.5 | all | 18.2 | Room for Skip (see "Room for Skip in one column" below), half way there: the statement and its rows are 18.13px higher. |
| 768x1024 | 0.95-4.35 | statement | 34.1 | Room for Skip. The flat statement ends 46px above the foot of the screen (978px), the mock-up's 12px above it (1012px): 34.00px higher, and the same size. |
| 768x1024 | 0.95-3.5 | rows | 34.1 | Room for Skip: the rows are on that statement, 34.02px higher, until they are in the bar. |
| 390x800 | 0.5 | statement | 29.5 | Room for Skip, half way there: the statement is 484.5px tall against 514px, 29.45px. |
| 390x800 | 0.95-4.35 | statement | 54.6 | Room for Skip, on top of the longer sentences above. The flat statement ends at 754px against the mock-up's 788px and starts 20.6px lower: 459.41px tall against 514px, 54.59px. |
| 390x800 | 0.95-2.92 | rows | 29.5 | Room for Skip: rows of 29.5px against 34.02px, so the last row is 29.47px higher. |
| 360x640 | 0.95-4.35 | statement | 56.3 | Room for Skip, on top of the longer sentences above: the flat statement is 304.72px tall against 361px, 56.28px. |
| 360x640 | 0.95-2.92 | rows | 25.2 | Room for Skip: rows of 18.4px against 21.26px, so the last row is 25.16px higher. |
| 360x640 | 3.5-4.35 | rows | 28.9 | Room for Skip under the last picture: the list a pressed part of the bar opens must end above Skip, and on this screen that comes out of the bar's height. Its parts are 48.1px tall against 76.89px, 28.82px. |

At 390x800 the same lifted rows are 1.68px off at the first moment, inside that size's
allowance. From the moment the rows are in the bar (4.1) the rows at 390x800 and 768x1024 are
within their size's allowance without a row of their own for it: the bar's place does not depend
on the statement's height. At 360x640 the bar is shorter than the mock-up's, as its row says.

The other three sizes beside the words (1440x860, 1280x720, 1024x768) are within half a pixel of
the mock-up at every moment but one, 1.5, and there in every row but one.

## Room for Skip in one column

The mock-up was recorded before Skip was added to the film. In one column Skip stands at the
foot of the screen, at the right, from the moment the statement lies flat, and 46px are kept
free for it there (`SKIP_ROOM` in `measure.ts`): the statement, the bar and the words are laid
out above that line. Where the screen has room to spare the statement only stands higher
(768x1024); on a phone it is also shorter. Beside the words Skip stands under the words and on a
short wide screen under the words at the left, and the statement is where the mock-up had it.

## The held row at 1.5

At 1.5 screens the check has stopped at the row that does not add up. The mock-up brings that
row 26px nearer the eye on a wide screen and shakes it sideways, and so does the real page, by
the same two formulas (read in the mock-up's source, and in `filmPose.ts`).

The recording does not show it. The film glides to the place the page was scrolled to, and on
the way from 0.95 to 1.5 nothing on the statement moves until that row lifts, just before the
end. The recording took three readings the same for the film having come to rest, so at 1.5 it
wrote down the row as it lies before it lifts. The check on the real page read the same way,
131ms after scrolling, and so the two agreed: by reading the same wrong moment.

The check now waits out the glide before it asks for stillness (`mockup.spec.ts`). Read at rest,
the real page differs from the recording at this one moment, in this one row, by what the lift
and the shake come to. The other nine moments are the same read either way.

Still to do: record moment 1.5 again from the mock-up, at rest, and take these four rows out of
the table. Until then the rows at 1.5 are held to these allowances and not to a pixel; at 0.95
and 2.05, where the statement lies the same way, they are held to a pixel.

## How the recording was made

A script (kept outside the repository, with the mock-up) opened the mock-up in Chromium at
1440x860, 1280x720, 1024x768, 844x390, 768x1024, 390x800 and 360x640, with no reduced motion and
no pointer. The mock-up ran the film at all seven sizes; none was plain. At each of ten moments
(0, 0.5, 0.95, 1.5, 2.05, 2.5, 2.92, 3.5, 4.1 and 4.35 screens into the film) it scrolled to the
nearest whole pixel, never past the film's end, waited until three readings two frames apart
were the same, and wrote down the statement's box and the box of each row's coloured face,
rounded to two decimals.

One thing was changed in the copy that was recorded: the slow drift of the four lifted rows over
time was switched off. It never comes to rest, and the real page's positions depend on scroll
alone.
