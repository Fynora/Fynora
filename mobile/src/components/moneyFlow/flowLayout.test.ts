import { percent } from './flowLayout';

it('says 100% only for all of it, and never 0%', () => {
  expect([percent(995, 1000), percent(994, 1000), percent(1000, 1000), percent(5, 1000), percent(4, 1000)])
    .toEqual(['more than 99%', '99%', '100%', '1%', 'less than 1%']);
});
