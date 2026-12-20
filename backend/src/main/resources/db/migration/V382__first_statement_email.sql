-- The day-after-sign-up email to a customer who has not saved a statement (FirstStatementEmailJob).
-- EMAIL only: no PUSH row, so a request for any other channel would dead-letter; the sender only ever
-- asks for EMAIL. The email itself is built by ResendEmailProvider.sendFirstStatementEmail; this row is
-- what the outbox stores, and its words follow the code's. No params.
INSERT INTO notification_templates (id, type, channel, title_template, body_template) VALUES
    (gen_random_uuid(), 'FIRST_STATEMENT_REMINDER', 'EMAIL',
     'Add your first bank statement',
     'Your Fynora account is set up, but it doesn''t have a statement yet. Download a recent statement '
     'from your bank as a PDF, open Import in Fynora and choose the file. If the PDF is locked, enter the '
     'password you use to open it. Nothing is added to your accounts until you confirm.');
