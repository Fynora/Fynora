import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Whether VoiceOver or TalkBack is on, and follows it being switched while the app is open. */
export function useScreenReaderOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let left = false;
    const listener = AccessibilityInfo.addEventListener('screenReaderChanged', setOn);
    AccessibilityInfo.isScreenReaderEnabled().then((now) => { if (!left) setOn(now); }, () => undefined);
    return () => {
      left = true;
      listener.remove();
    };
  }, []);
  return on;
}
