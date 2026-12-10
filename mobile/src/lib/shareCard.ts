import type { ComponentRef, RefObject } from 'react';
import { PixelRatio, Platform, type View } from 'react-native';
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
/**
 * The size to ask view-shot for so the PNG comes out 1080 by 1440 pixels on both platforms. Android
 * reads it in pixels; iOS reads it in points and renders at the screen scale, so asking iOS for
 * 1080 gave 3240 by 4320 on a 3x iPhone (measured on the simulator).
 */
function captureSize(): { width: number; height: number } {
  const scale = Platform.OS === 'ios' ? PixelRatio.get() : 1;
  return { width: 1080 / scale, height: 1440 / scale };
}

export async function shareCard(ref: RefObject<ComponentRef<typeof View> | null>): Promise<'shared' | 'failed'> {
  try {
    const uri = await captureRef(ref, { format: 'png', result: 'tmpfile', ...captureSize() });
    await shareFileAndCleanUp(new File(uri), { mimeType: 'image/png', UTI: 'public.png', dialogTitle: 'Share QR' });
    return 'shared';
  } catch {
    return 'failed';
  }
}
