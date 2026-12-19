import { Link } from 'react-router-dom';
import { INLINE_LINK, PublicLayout, PublicSection } from '../components/PublicLayout';

export default function ShippingPolicy() {
  return (
    <PublicLayout
      title="Shipping Policy"
      subtitle="Last updated: December 2026. Fynora is a digital service — no physical goods are shipped."
      description="Fynora is a digital service, so nothing is shipped: paid plan access is switched on for your account once your payment is confirmed, and exports are downloads."
    >
      <PublicSection title="Digital Delivery Only">
        <p>
          Fynora is a digital service. Nothing you purchase is a physical item, so there is no
          shipping, packaging, or courier involved at any point.
        </p>
      </PublicSection>

      <PublicSection title="Access Activation">
        <p>
          Paid features are delivered digitally: access to a plan is granted to your account automatically
          once your payment is confirmed, and removed at the end of your billing cycle if you cancel — see{' '}
          <Link to="/refund-policy" className={INLINE_LINK}>Refund & Cancellation Policy</Link>.
        </p>
      </PublicSection>

      <PublicSection title="No Physical Goods">
        <p>
          Fynora does not sell, ship, or deliver any physical product. All statements, reports, and exports you
          generate within the app are downloaded directly by you as digital files (such as CSV, Excel, PDF or ZIP); nothing is mailed
          or couriered.
        </p>
      </PublicSection>

      <PublicSection title="Questions">
        <p>
          If you have questions about accessing a feature you've paid for, see{' '}
          <Link to="/contact" className={INLINE_LINK}>Contact Us</Link>.
        </p>
      </PublicSection>
    </PublicLayout>
  );
}
