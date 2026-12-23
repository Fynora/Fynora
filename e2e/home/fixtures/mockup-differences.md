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

No differences are recorded yet: the film is not switched on in the page. The table is filled
when it is.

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
