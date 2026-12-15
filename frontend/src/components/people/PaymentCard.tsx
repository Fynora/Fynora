import { useEffect, useRef } from 'react';
import { qrPixels } from '../../lib/qrPixels';
import { paiseLabel, qrModules } from '../../lib/upiPay';
import { withSep } from '../../utils/date';

/** What one card shows. `url` is the UPI request the QR carries; the rest is printed around it, so
 *  the image still says what it is for once it is saved or forwarded without any message. */
export interface CardContent {
  amountPaise: number | null;
  payeeName: string;
  upiId: string;
  url: string;
  created: Date;
}

// The exported image: portrait, the size a chat app shows without shrinking the QR much.
const W = 1080;
const H = 1440;
const QR_AREA = 720;
// The fixed graphite and cream pair (index.css --color-fixed-dark / --color-fixed-light): the card
// looks the same whatever theme the sender's app is in. The QR itself stays pure black on white.
const INK = '#262A33';
const PAPER = '#F4F1EC';
const MUTED = '#5C5F66';
const DISPLAY = "'Manrope', 'Inter', system-ui, sans-serif";
const TEXT = "'Inter', system-ui, sans-serif";
// Every face draw() uses; PaymentCard loads them before drawing.
const FACES = ['700 16px Manrope', '600 16px Inter', '500 16px Inter'];

function cardDate(d: Date): string {
  return withSep(d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
}

/** A line shrunk until it fits `width`, down to `min` px, then cut with an ellipsis. */
function fitText(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, min: number, width: number): string {
  let px = size;
  ctx.font = `${weight} ${px}px ${TEXT}`;
  while (ctx.measureText(text).width > width && px > min) {
    px -= 2;
    ctx.font = `${weight} ${px}px ${TEXT}`;
  }
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function draw(ctx: CanvasRenderingContext2D, card: CardContent) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = `700 44px ${DISPLAY}`;
  ctx.fillText('fynora', 72, 110);
  ctx.textAlign = 'right';
  ctx.fillStyle = MUTED;
  ctx.font = `500 30px ${TEXT}`;
  ctx.fillText('Payment request', W - 72, 108);

  ctx.textAlign = 'center';
  ctx.fillStyle = INK;
  if (card.amountPaise == null) {
    ctx.font = `700 64px ${DISPLAY}`;
    ctx.fillText('Amount: as agreed', W / 2, 250);
  } else {
    ctx.font = `700 96px ${DISPLAY}`;
    ctx.fillText(paiseLabel(card.amountPaise), W / 2, 260);
  }
  const payTo = fitText(ctx, `Pay to ${card.payeeName}`, 600, 44, 28, 900);
  ctx.fillText(payTo, W / 2, 340);
  ctx.fillStyle = MUTED;
  const id = fitText(ctx, card.upiId, 500, 36, 24, 900);
  ctx.fillText(id, W / 2, 396);

  // The QR, with its own white border, drawn as whole pixels so no module edge turns grey.
  const modules = qrModules(card.url);
  const scale = Math.floor(QR_AREA / (modules.length + 8));
  const { data, size } = qrPixels(modules, scale);
  const image = ctx.createImageData(size, size);
  image.data.set(data);
  ctx.imageSmoothingEnabled = false;
  ctx.putImageData(image, Math.round((W - size) / 2), 440);

  ctx.fillStyle = INK;
  ctx.font = `600 36px ${TEXT}`;
  ctx.fillText('Scan with a UPI app, or pay to the UPI ID', W / 2, 1240);
  ctx.fillStyle = MUTED;
  ctx.font = `500 30px ${TEXT}`;
  ctx.fillText('Check the name before you pay.', W / 2, 1294);
  ctx.font = `500 28px ${TEXT}`;
  ctx.fillText(cardDate(card.created), W / 2, 1370);
}

/**
 * The payment card Ask shares: drawn on a canvas at its export size and shown scaled to fit. After
 * every redraw it hands back the PNG, made ahead of the Share click so the browser still counts
 * the click as the user's own (a share sheet opened several awaits later is refused).
 */
export function PaymentCard({ card, onBlob }: { card: CardContent; onBlob: (b: Blob | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { amountPaise, payeeName, upiId, url, created } = card;
  const onBlobRef = useRef(onBlob);
  onBlobRef.current = onBlob;

  useEffect(() => {
    let live = true;
    // The image of the previous card goes at once: until this one is drawn there is nothing to
    // share, rather than a QR for the amount the user just changed away from.
    onBlobRef.current(null);
    void (async () => {
      // Each face the card draws with is loaded first, or the canvas draws its text in a fallback.
      // fonts.ready is not enough: it only waits for faces the page has already asked for, and on a
      // fresh load Manrope 700 and Inter 500/600 were all still unloaded when it resolved (Chrome,
      // 2026-12-10). A face that cannot load is drawn in the fallback rather than not at all.
      await Promise.all(FACES.map((f) => document.fonts?.load(f).catch(() => [])));
      const canvas = ref.current;
      const ctx = canvas?.getContext('2d');
      if (!live || !canvas || !ctx) return;
      draw(ctx, { amountPaise, payeeName, upiId, url, created });
      canvas.toBlob((b) => { if (live) onBlobRef.current(b); }, 'image/png');
    })();
    return () => { live = false; };
  }, [amountPaise, payeeName, upiId, url, created]);

  const what = amountPaise == null ? 'amount as agreed' : paiseLabel(amountPaise);
  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      role="img"
      aria-label={`Payment QR: ${what} to ${payeeName}, ${upiId}`}
      className="block w-full h-auto rounded-xl border border-border"
    />
  );
}
