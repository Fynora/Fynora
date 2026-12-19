import { GoogleSignInButton } from './GoogleSignInButton';
import { AppleSignInButton } from './AppleSignInButton';

interface SocialSignInButtonsProps {
  googleText: 'signup_with' | 'signin_with';
  onGoogleCredential: (idToken: string) => void | Promise<void>;
  onAppleCredential: (idToken: string, fullName: string | null) => void | Promise<void>;
  onError: (message: string) => void;
}

// Both buttons fill the form they sit in. Google won't draw its button wider than 400px, so each
// form using this caps its own width at 400px (`max-w-[400px]`), which keeps the two buttons and
// the fields below them the same width. Nothing is measured back from Google's button: it is drawn
// at exactly the width it is asked for. An earlier version did measure it, read the width without
// the button's border and padding (378px for a 400px button), and so narrowed the form on every
// load, rewrapping the text below and making Google draw its button a second time.
export function SocialSignInButtons({ googleText, onGoogleCredential, onAppleCredential, onError }: SocialSignInButtonsProps) {
  return (
    <>
      <GoogleSignInButton text={googleText} onCredential={onGoogleCredential} onError={onError} />
      <div className="mt-3">
        <AppleSignInButton onCredential={onAppleCredential} onError={onError} />
      </div>
    </>
  );
}
