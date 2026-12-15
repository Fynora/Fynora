import { render, screen } from '@testing-library/react-native';
import { PaymentCard, qrPath } from './PaymentCard';
import { qrModules, type CardContent } from '../../lib/upiPay';

// Every id and amount here is invented.
const URL = 'upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=1250.00&cu=INR';
const CARD: CardContent = {
  amountPaise: 125000, payeeName: 'Meera Test', upiId: 'meera.test@okbank', url: URL, created: new Date(2026, 11, 10),
};

describe('qrPath', () => {
  it('draws one square per dark module, inside the white border', () => {
    expect(qrPath([[true, false], [false, true]], 10)).toBe('M40 40h10v10h-10zM50 50h10v10h-10z');
  });
});

describe('PaymentCard', () => {
  it('shows the amount, who is paid, the UPI id, how to pay, a warning and the date', () => {
    render(<PaymentCard card={CARD} />);
    for (const text of ['₹1,250.00', 'Pay to Meera Test', 'meera.test@okbank', 'Scan with a UPI app, or pay to the UPI ID', 'Check the name before you pay.', '10 Dec 2026']) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
  });

  it('says the amount is as agreed when the friend chooses it', () => {
    render(<PaymentCard card={{ ...CARD, amountPaise: null, url: URL.replace('&am=1250.00', '') }} />);
    expect(screen.getByText('Amount: as agreed')).toBeOnTheScreen();
    expect(screen.queryByText('₹1,250.00')).not.toBeOnTheScreen();
  });

  it('writes September as Sep', () => {
    render(<PaymentCard card={{ ...CARD, created: new Date(2026, 8, 3) }} />);
    expect(screen.getByText('3 Sep 2026')).toBeOnTheScreen();
  });

  it('draws the QR of the request it carries', () => {
    render(<PaymentCard card={CARD} />);
    const modules = qrModules(URL);
    expect(screen.getByTestId('payment-qr').props.d).toBe(qrPath(modules, Math.floor(240 / (modules.length + 8))));
  });

  it('is described for a screen reader', () => {
    render(<PaymentCard card={CARD} />);
    expect(screen.getByLabelText('Payment QR: ₹1,250.00 to Meera Test, meera.test@okbank')).toBeOnTheScreen();
  });
});
