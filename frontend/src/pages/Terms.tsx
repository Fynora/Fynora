import { Link } from 'react-router-dom';
import { INLINE_LINK, PublicLayout, PublicSection } from '../components/PublicLayout';
import { SUPPORT_EMAIL, SUPPORT_MAILTO, LEGAL_NAME, REGISTERED_OFFICE_TEXT } from '../lib/contact';

export default function Terms() {
  return (
    <PublicLayout
      title="Terms & Conditions"
      subtitle="Last updated: December 2026. Please read these terms carefully before using Fynora."
      description="The terms for using Fynora: who your agreement is with, the rules for your account, how automated features and billing work, and the limits of our liability."
    >
      <PublicSection title="1. Acceptance of Terms">
        <p>
          By creating an account or otherwise using Fynora ("the Service"), you agree to be bound by these
          Terms & Conditions. If you do not agree to these terms, please do not use the Service.
        </p>
      </PublicSection>

      <PublicSection title="2. Who Your Agreement Is With">
        <p>
          Fynora is operated by {LEGAL_NAME}, a limited liability partnership registered in India,
          with its registered office at {REGISTERED_OFFICE_TEXT}. References to "Fynora," "we," "us," or "our" in these terms mean Fynora
          Technovation LLP.
        </p>
      </PublicSection>

      <PublicSection title="3. User Responsibilities">
        <p>
          You are responsible for the accuracy of the information you provide, including account details,
          transaction data, and any bank or card statements you choose to import. Fynora helps you organize
          and understand your own financial data — it does not verify the accuracy of the underlying source
          documents on your behalf.
        </p>
      </PublicSection>

      <PublicSection title="4. Account Registration">
        <p>
          To use Fynora, you must register with a valid email address and mobile number. You agree to provide
          accurate, current information and to keep it up to date. You may not register on behalf of someone
          else without their permission, and you may not maintain more than one account per person.
        </p>
      </PublicSection>

      <PublicSection title="5. Eligibility">
        <p>
          Fynora is intended for users 18 years of age or older. By registering, you represent that you are at
          least 18. Fynora does not knowingly collect personal data from anyone under 18 — see our{' '}
          <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link> for how to tell us if
          you believe we have.
        </p>
      </PublicSection>

      <PublicSection title="6. Account Security">
        <p>
          You are responsible for keeping your password confidential and for all activity that
          occurs under your account. Notify us immediately if you suspect unauthorized access. Fynora stores
          account passwords using industry-standard hashing and never stores them in plain text.
        </p>
      </PublicSection>

      <PublicSection title="7. Acceptable Use">
        <p>You agree not to:</p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>Use the Service for any unlawful purpose or in violation of any applicable regulation</li>
          <li>Attempt to gain unauthorized access to another user's account or data</li>
          <li>Upload files containing malicious code or attempt to disrupt the Service's operation</li>
          <li>Reverse-engineer, scrape, or resell access to the Service without written permission</li>
        </ul>
        <p>
          The free statement converter (app.fynora.net/bank-statement-to-excel) is for converting statements you are
          entitled to use, for your own purposes. It is provided as is, and may not be used through scripts, bots or
          any other automated means.
        </p>
      </PublicSection>

      <PublicSection title="8. Data Processing">
        <p>
          When you import a bank or credit card statement, Fynora processes that file to read its transactions,
          identify the account, and suggest categories. This processing happens so the Service can
          function — see our <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link> for
          full detail on the data we collect, how we store it, and your rights over it.
        </p>
      </PublicSection>

      <PublicSection title="9. Accuracy of Automated Features">
        <p>
          Fynora's transaction categorization, Financial Health Score, budgets, insights, and any other
          automated analysis are generated from the data you provide and Fynora's own rule-based logic, except for
          the AI features described below, which run only if you turn them on. All of them are estimates intended
          to help you understand your own finances, not verified or audited figures.
          Categorization suggestions can be wrong, and a statement's extracted values (dates, balances,
          amounts) depend on the quality and format of the document you upload; always check anything you rely
          on against your bank's or card issuer's own statement or app. Reading your statements, the rules that
          categorize your transactions, the Financial Health Score and budgets all use rules built into Fynora,
          with no third-party AI service involved. Three features do use a third-party AI service,
          Anthropic's Claude: Ask Fyn, when you type a question or attach a screenshot, AI insights on the Insights page, and category suggestions for
          transactions you add by hand or ask Fynora to sort after an import. Their answers can be wrong too. The Privacy Policy explains
          what each one sends and how people's names are hidden first.
        </p>
      </PublicSection>

      <PublicSection title="10. Service Availability">
        <p>
          Fynora is provided on an "as available" basis. We aim for reliable uptime but do not guarantee the
          Service will be uninterrupted, error-free, or available at all times, and we may modify, suspend, or
          discontinue any feature (with reasonable notice where practical) as the product evolves.
        </p>
      </PublicSection>

      <PublicSection title="11. Subscription & Billing">
        <p>
          Fynora offers Free and Plus plans. Plus is a paid subscription, billed on a
          recurring monthly or yearly cycle depending on the plan you choose — through Razorpay on the web, and
          through the App Store or Google Play on iOS/Android. By subscribing you authorize Fynora (or the
          relevant app store) to charge your chosen payment method each billing cycle until you cancel. Prices shown
          for Plus include GST at the applicable rate; for a subscription bought on the web, your Fynora invoice
          shows the GST amount separately. See our{' '}
          <Link to="/refund-policy" className={INLINE_LINK}>Refund & Cancellation Policy</Link>{' '}
          for how to cancel and what happens to billing and access when you do.
        </p>
        <p>
          We may change subscription prices from time to time. For an existing subscriber, a price change takes
          effect no earlier than your next renewal after we've given you reasonable advance notice; continuing
          your subscription past that point means you accept the new price.
        </p>
      </PublicSection>

      <PublicSection title="12. Inviting Friends & Free Plus">
        <p>
          Fynora may let you invite friends and earn free Plus. Taking part is optional, and a screen in Fynora
          shows what is on offer before you send or use anything.
        </p>
        <p>
          <strong className="text-ink">Passes.</strong> A pass sends a friend one question that their own bank
          statement answers. Where passes are available:
        </p>
        <ul className="list-disc list-inside space-y-1.5 ml-1">
          <li>You can make up to 3 passes in a calendar month, once you have saved a statement of your own.</li>
          <li>You and your friend each need a verified phone number.</li>
          <li>Each link can be used by one person, within 30 days. A link nobody uses is not given back.</li>
          <li>
            A pass is for someone who has not saved a statement in Fynora before, has never paid for Plus, and has
            not used another pass or a friend's referral code.
          </li>
          <li>Your friend gets 30 days of Plus free, starting when their first statement is saved.</li>
          <li>When a pass is used, you get 30 days of Plus free too, for at most 3 passes in any 12 months.</li>
          <li>If you already pay for Plus when you make the pass, your friend gets 60 days and you get none.</li>
          <li>A statement file that has already earned free Plus through a pass does not earn it again.</li>
        </ul>
        <p>
          <strong className="text-ink">Referral codes.</strong> If you shared a referral code, you can take one
          free month of Plus each time 7 people you referred have paid for Plus. A payment that is refunded does
          not count, and neither does an account that appears to share a network with yours.
        </p>
        <p>
          Free Plus ends by itself. You are not charged when it ends, and it does not change or refund a
          subscription you already pay for. If you have Plus already, free Plus waits until that ends. It has no cash
          value and cannot be sold or passed on. We may change or stop these offers, but a pass your friend has
          already joined with is still honoured. We may refuse or remove free Plus gained through false accounts,
          made-up statements or other misuse. Only send a pass or a code to people you know.
        </p>
      </PublicSection>

      <PublicSection title="13. Financial Advice Disclaimer">
        <p>
          Fynora is a personal finance organization tool, not a bank, financial advisor, broker, or investment
          adviser. Nothing in the Service — including budgets, insights, the Financial Health Score, or any
          other feature — constitutes financial, investment, tax, or legal advice, and it should not be relied
          on as a substitute for advice from a licensed professional.
        </p>
      </PublicSection>

      <PublicSection title="14. Intellectual Property">
        <p>
          The Fynora name, logo, and the Service's underlying software are the property of Fynora and its
          licensors. Your own financial data — transactions, accounts, budgets, goals, and anything else you
          create or import — remains yours.
        </p>
      </PublicSection>

      <PublicSection title="15. Limitation of Liability">
        <p>
          Fynora is provided "as is," without warranty of any kind, and Fynora shall not be liable for any
          indirect, incidental, or consequential damages arising from your use of the Service, including any
          decision made in reliance on categorization, the Financial Health Score, or any other automated
          feature described in Section 9.
        </p>
      </PublicSection>

      <PublicSection title="16. Account Termination">
        <p>
          You may stop using the Service and request account deletion at any time. Fynora may suspend or
          terminate accounts that violate these terms, engage in fraudulent activity, or pose a security risk
          to the Service or other users.
        </p>
      </PublicSection>

      <PublicSection title="17. Governing Law & Jurisdiction">
        <p>
          These terms are governed by the laws of India, without regard to conflict-of-law principles. Any
          disputes arising from these terms or your use of the Service shall be subject to the exclusive
          jurisdiction of the courts of Jhansi, Uttar Pradesh, India.
        </p>
      </PublicSection>

      <PublicSection title="18. Contact Information">
        <p>
          Questions about these terms can be sent to{' '}
          <a href={SUPPORT_MAILTO} className={INLINE_LINK}>{SUPPORT_EMAIL}</a>,
          or see <Link to="/contact" className={INLINE_LINK}>Contact Us</Link>.
        </p>
      </PublicSection>
    </PublicLayout>
  );
}
