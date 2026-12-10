import type { ComponentRef, RefObject } from 'react';
import type { View } from 'react-native';
import { File } from 'expo-file-system';
import { captureRef } from 'react-native-view-shot';
import { shareFileAndCleanUp } from './shareFile';

/**
 * Saves the payment card -- only the card, not the sheet around it -- as a 1080 by 1440 PNG and
 * opens the system share sheet with it. Through shareFileAndCleanUp, so App Lock does not fire on
 * the way back from the sheet and the image is deleted once the share is over.
 *
 * Any failure is just 'failed': the error is not logged or reported, because nothing in it helps
 * and the file name and card carry the user's UPI id (error monitoring sends errors as they are).
 */
export async function shareCard(ref: RefObject<ComponentRef<typeof View> | null>): Promise<'shared' | 'failed'> {
  try {
    const uri = await captureRef(ref, { format: 'png', result: 'tmpfile', width: 1080, height: 1440 });
    await shareFileAndCleanUp(new File(uri), { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share QR' });
    return 'shared';
  } catch {
    return 'failed';
  }
}
