import { Link } from 'react-router-dom';
import { INLINE_LINK, PublicLayout, PublicSection } from '../components/PublicLayout';

// Trust & Security (issue #1453). Deliberately short and narrow: Privacy.tsx already covers
// encryption, the full infrastructure/vendor list, data retention, and administrative access in
// legal (DPDP Act) detail — restating that here risks the two documents drifting apart over
// time. This page covers only what Privacy.tsx doesn't: backup/recovery status and Ask Fyn's real
// limitations, then links out to Privacy.tsx and Terms.tsx for everything else. Every claim below
// was checked against the current codebase or confirmed directly by the team before being
// written — see this ticket's own PR for what was verified and how.
export default function TrustSecurity() {
  return (
    <PublicLayout
      title="Trust & Security"
      subtitle="How we store and protect your data, in plain terms."
      description="How Fynora stores and protects your data, in plain terms: how backups and recovery work, and what Ask Fyn can and cannot do with your account."
    >
      <PublicSection title="Backups & recovery">
        <p>
          Your data lives in a managed PostgreSQL database with point-in-time recovery enabled.
          If something ever goes wrong at the infrastructure level, the database can be restored to a
          specific moment in time, not just to the last full backup.
        </p>
      </PublicSection>

      <PublicSection title="Ask Fyn's limitations">
        <p>
          Ask Fyn, Fynora's AI assistant, is available on every plan, including Free. Questions you tap are answered without AI and have no
          daily limit. For questions you type, a Free account has a small daily limit; Plus has no daily limit,
          within fair use. Fyn only answers using
          your own data already stored in Fynora — your balance, budget status, recent
          transactions, and spending by category — retrieved through a fixed set of lookups each
          time you ask a question. It cannot take any action on your account: it has no way to
          create, edit, or delete anything in it.
        </p>
        <p>
          It's instructed to state only numbers it actually retrieved, never to guess or estimate
          one, and it isn't a financial advisor — asked for investment advice or a recommendation
          about a future financial decision, it declines and suggests a licensed advisor instead.
          Your conversations with Fyn are saved so you can scroll back through them, and every
          call to the AI is separately logged for cost and safety monitoring — that monitoring
          log never contains the text of your conversation. It records which lookup was used, what it
          was asked for, the figures it returned, and how the call performed. We can switch Ask Fyn off
          if something needs investigating. See{' '}
          <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link> for
          exactly what's sent to Anthropic's Claude, the AI service used when you type a question.
        </p>
      </PublicSection>

      <PublicSection title="Everything else">
        <p>
          Encryption, our full list of infrastructure and service providers, how long your data is
          kept, who at Fynora can access it and when, and what happens if you delete your account
          are all covered in detail in our{' '}
          <Link to="/privacy" className={INLINE_LINK}>Privacy Policy</Link>. Account
          terms and acceptable use are in our{' '}
          <Link to="/terms" className={INLINE_LINK}>Terms & Conditions</Link>.
        </p>
      </PublicSection>
    </PublicLayout>
  );
}
