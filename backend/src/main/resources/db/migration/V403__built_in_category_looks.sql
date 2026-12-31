-- Each built-in category gets its own icon and colour, in every existing account. New accounts get the
-- same ones from DefaultCategories. Before this the 29 shared nine colours, four of them pink, so two of
-- the largest categories could be drawn alike.
--
-- Do not merge this until a phone build that knows the larger set (1.2.7, CategoryPalette) is live on both
-- stores: an older build draws an icon it does not know as a grey tag and a colour it does not know as grey.
--
-- A built-in category cannot be edited by its owner (CategoryService refuses), so nobody's own choice is
-- replaced. is_system keeps a person's own category out, also one that has a built-in's name.
--
-- To go back, run the same UPDATE with the old looks:
--  ('Salary',               'arrow-down-circle', 'green'),
--  ('Interest & Cashback',  'arrow-down-circle', 'teal'),
--  ('Rent',                 'home',              'blue'),
--  ('Household help',       'home',              'teal'),
--  ('Groceries',            'shopping-cart',     'green'),
--  ('Dining',               'utensils',          'orange'),
--  ('Transport',            'car',               'gray'),
--  ('Utilities',            'zap',               'yellow'),
--  ('Shopping',             'shopping-bag',      'purple'),
--  ('Health',               'heart-pulse',       'red'),
--  ('Personal Care',        'scissors',          'pink'),
--  ('Entertainment',        'film',              'pink'),
--  ('Investments',          'trending-up',       'teal'),
--  ('Fees/Interest',        'percent',           'gray'),
--  ('Transfer',             'repeat',            'blue'),
--  ('Friend Repayment',     'users',             'teal'),
--  ('Personal Transfer',    'users',             'orange'),
--  ('Loan EMI',             'landmark',          'red'),
--  ('Insurance',            'shield',            'blue'),
--  ('Education',            'graduation-cap',    'purple'),
--  ('Subscriptions',        'refresh-cw',        'pink'),
--  ('Travel',               'plane',             'teal'),
--  ('Gifts & Donations',    'gift',              'pink'),
--  ('Pets',                 'paw-print',         'orange'),
--  ('Home & Furnishing',    'sofa',              'yellow'),
--  ('Taxes',                'receipt',           'gray'),
--  ('Cash Withdrawal',      'banknote',          'green'),
--  ('Business Expenses',    'briefcase',         'blue'),
--  ('Other',                'tag',               'gray')
UPDATE categories c
SET icon = look.icon, color = look.color
FROM (VALUES
    ('Salary',               'briefcase',         'olive'),
    ('Interest & Cashback',  'coins',             'indigo'),
    ('Rent',                 'home',              'purple'),
    ('Household help',       'spray-can',         'sky'),
    ('Groceries',            'shopping-basket',   'green'),
    ('Dining',               'utensils',          'orange'),
    ('Transport',            'car-front',         'blue'),
    ('Utilities',            'zap',               'teal'),
    ('Shopping',             'shopping-bag',      'pink'),
    ('Health',               'heart-pulse',       'red'),
    ('Personal Care',        'scissors',          'rose'),
    ('Entertainment',        'clapperboard',      'magenta'),
    ('Investments',          'sprout',            'forest'),
    ('Fees/Interest',        'percent',           'slate'),
    ('Transfer',             'arrow-left-right',  'gray'),
    ('Friend Repayment',     'heart-handshake',   'teal'),
    ('Personal Transfer',    'users',             'sky'),
    ('Loan EMI',             'landmark',          'brown'),
    ('Insurance',            'shield',            'navy'),
    ('Education',            'graduation-cap',    'indigo'),
    ('Subscriptions',        'tv',                'yellow'),
    ('Travel',               'plane',             'sky'),
    ('Gifts & Donations',    'gift',              'rose'),
    ('Pets',                 'paw-print',         'brown'),
    ('Home & Furnishing',    'sofa',              'yellow'),
    ('Taxes',                'receipt',           'slate'),
    ('Cash Withdrawal',      'banknote',          'forest'),
    ('Business Expenses',    'building-2',        'navy'),
    ('Other',                'tag',               'gray')
) AS look (name, icon, color)
WHERE c.is_system AND c.name = look.name;
