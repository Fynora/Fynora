# Where the film differs from the mock-up, and why

`mockup.spec.ts` compares the statement and its twelve rows on the real page with the boxes
recorded from the approved mock-up (`mockup-poses.json`), and allows 1px. A row of the table
below raises that allowance for one screen size, one moment of the film (or `all`), and the
statement, the rows, or both (`all`).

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

At 390x800 the same lifted rows are 1.68px off at the first moment, inside that size's
allowance. From the moment the rows are in the bar (4.1) the rows at 390x800 and 360x640 are
where the mock-up drew them, to 0.02px: the bar's place does not depend on the statement's
height.

The other four sizes (1440x860, 1280x720, 1024x768 and, after its first moment, 768x1024) have
no row here: the film is within half a pixel of the mock-up at every moment.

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
