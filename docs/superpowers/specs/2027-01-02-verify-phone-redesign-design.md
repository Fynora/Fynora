# Verify phone number: new page and the way in (website)

Date: 2 January 2027. Status: approved by Sid on 2 January 2027, with mock-up version 2
(reviewed for loopholes by ChatGPT; the real ones are folded in below). The phone app follows
separately, because it needs a store build.

## What the person sees

One thing on a white page: the number, six boxes, and a line of help. There is no Verify button: the
sixth digit checks the code. When our server has confirmed the number, the six boxes turn green,
close into the graphite square of the Fynora mark, the F is cut out of it, and the view passes
through the F into the app.

- **First clean entry:** about 2.5 seconds, with "Welcome to Fynora, Asha" and "Number verified".
- **Coming back, or after any trouble with a code:** about 1.3 seconds and no words.
- A click skips it, and so does a key once the page is covered: many people press Enter after a code,
  and that is not a wish to skip. With reduced motion it is a plain fade.

## Rules

1. **Nothing plays until our own server has said yes.** Google accepting the code is not enough.
2. **The code is checked once.** Google takes a code once, so after a failure on our side the proof is
   sent again, not the code. The page then offers "Try again" and keeps the digits.
3. **A wrong code stays on screen in red** until the next digit, which starts a fresh code.
4. **Reloading does not send another text** within five minutes of the last one, because a new text
   stops the earlier code. Firebase's reference for the text is kept in session storage, beside the
   masked number. It goes when the number is verified, when the code has expired and on sign-out.
   The Cookie Policy lists it. The same holds for a number being added (every Google sign-up) or
   changed; another code then needs the number typed again, because only its last digits are kept.
5. **A new code can be asked for after 60 seconds**, counted from the last text, reload or not.
6. **Change, Sign out and Send a new code are hidden while a code is being checked**, so the answer
   cannot arrive for something the person has left.
   If our server has not answered in 20 seconds, the page comes back with "Try again".
7. New sign-ups see their whole number, so a typing mistake shows. People signing in again see it
   masked.
8. A number that is on another account offers "Sign in instead".

## The first name

`frontend/src/lib/firstName.ts` is the one place that turns an account's name into a first name. When
Google or Apple gives no usable name, the server saves the **email address** as the name, so taking
the first word is not enough. An email address, an initial, or a very long word gives no name, and
each screen has wording for that. The Plus welcome and the gift letter used the first word as it was
and now use this rule.

## How the way in is built

`EntryOpening` sits beside the routes in `App.tsx`, so it outlives the page it starts on. It covers the
page, the app is opened underneath, and then the cover (the page's white, and the square) gets an
F-shaped hole that grows past the edges of the window. The app is never clipped or moved. If the tab
is hidden, the window's width changes, or anything stalls, it goes straight into the app.
