# The Import screen while a statement is waiting (phone app)

Approved by Sid on 2026-12-23 ("Build it"), from a mock-up. Reviewed by ChatGPT before the mock-up.

## Why

Someone shares a statement PDF from Gmail and Fynora opens on Import with the file attached, but nothing
says so. The file name, password box and "Upload statement" sit under "Ready to review", "Your statements"
and the first-time tips. A returning customer has to scroll to find them; a new one reads "Start with one
statement", as if no file had arrived.

## What it does

While a file is waiting or uploading, Import shows only that file, from the top:

- title "Statement ready to upload", the file name, "Add its password if it has one, then upload.";
- the password box, its hint and the "Keep this password" switch, all as before;
- "Upload statement" and "Remove file";
- "What happens to my statement?", closed.

Everything else on Import comes back once the file is uploaded or removed. A file picked inside the app
gets the same screen. A CSV still uploads without a tap, so it goes straight to the progress view.

## Rules

- The keyboard does not open by itself. Its Done key only closes it: the switch below the box may matter
  to the person, so only the button uploads.
- With the keyboard up, the screen moves so "Upload statement" stays in sight, never so far that the
  password box leaves it.
- A second file arriving while one waits replaces it, and the screen names the one it replaced.
- A file arriving while Fynora is uploading, saving or opening another statement is refused with a
  message asking the person to share it again. It used to cancel that upload without a word.
- "Keep this password" goes back to off for every new file. It used to carry over to the next shared
  file, which is consent the person never gave for it.
- Screen readers move to the title once per file, and a password problem is announced.

## Approaches

1. **Show only the waiting file (chosen).** Clear, and hides nothing the person needs at that moment.
2. Scroll to the card, or show a brief message. Smaller, but the clutter stays and the message is easy
   to miss.
3. Upload PDFs automatically. Saves a tap, but locked files fail first and a wrongly shared file goes
   with no chance to stop it.

## Not in this change

Server work, detecting a locked PDF on the phone, bank-specific password formats, a queue of several
shared files, and the wording of the password hint and the "Keep this password" text.
