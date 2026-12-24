import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { passApi, referralsApi, type CreatedPass, type MyPasses, type PassQuestion } from '../api/endpoints';
import {
  FriendCodeCard, GrantsCard, MilestoneRow, REFERRAL_MILESTONE, ReferralList, fmt, useRedeem,
} from '../components/referralParts';
import { useAuth } from '../context/AuthContext';
import { FinoraCard } from '../design-system';
import { trackNavigation } from '../lib/trackNavigation';
import { copyLater } from './copyLater';
import { PassCard } from './PassCard';
import {
  BUTTON_MAIN, BUTTON_PLAIN, PASS_HEADING, PASS_QUESTIONS, dayAndMonth, passLink, passMessage, questionText, whatsAppLink,
} from './passCopy';

/** What a friend normally gets. More than this means the sender pays for Plus themselves. */
const USUAL_DAYS = 30;

const COLUMNS = 'grid gap-x-14 lg:grid-cols-[minmax(0,22.5rem)_minmax(0,1fr)] items-start';

/** Refer and earn, while the sealed pass is switched on (spec 2026-12-24). */
export function SealedPassScreen({ passes }: { passes: MyPasses }) {
  const { fullName } = useAuth();
  const [question, setQuestion] = useState<PassQuestion>('SMALL_PAYMENTS');
  const [made, setMade] = useState<CreatedPass | null>(null);
  const showing = made?.question ?? question;
  const given = made ?? passes;
  const needsStatement = passes.blockedReason === 'STATEMENT';

  return (
    <div className="max-w-5xl">
      <div className={`gap-y-8 ${COLUMNS}`}>
        <div>
          <h1 className={PASS_HEADING}>Send a friend a question about their money</h1>
          <p className="text-muted mt-2 mb-6">Their own bank statement has the answer. Only they see it.</p>
          <PassCard question={showing} from={fullName?.trim().split(/\s+/)[0]} days={given.friendDays}
            note={passes.passesLeft > 0 ? `${passes.passesLeft} left this month` : undefined} />
        </div>
        <div className="min-w-0">
          {needsStatement ? <StatementFirst /> : (
            <SendPass passes={passes} question={question} onQuestion={setQuestion} made={made} onMade={setMade} />
          )}
          <Terms passes={passes} />
        </div>
      </div>
      <div className={`mt-8 ${COLUMNS}`}>
        <div className="space-y-4 min-w-0 lg:col-start-2">
          <Received passes={passes} />
          <Links passes={passes} current={made?.code} />
          <EarlierReferrals passes={passes} />
        </div>
      </div>
    </div>
  );
}

function StatementFirst() {
  return (
    <div>
      <h2 className="font-display font-bold text-ink">Save your first statement first</h2>
      <p className="text-sm text-muted mt-1 mb-4">Then you can send a friend a question about theirs.</p>
      <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className={BUTTON_MAIN}>Add a statement</Link>
    </div>
  );
}

function SendPass({ passes, question, onQuestion, made, onMade }: {
  passes: MyPasses;
  question: PassQuestion;
  onQuestion: (q: PassQuestion) => void;
  made: CreatedPass | null;
  onMade: (pass: CreatedPass | null) => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  // Read at once by a second tap, before the disabled button has been drawn.
  const working = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<'no' | 'done' | 'failed'>('no');

  const linkTo = (pass: { code: string }) => passLink(window.location.origin, pass.code);
  const messageUrl = (pass: { code: string }) => whatsAppLink(passMessage(name, linkTo(pass)));

  async function create(): Promise<CreatedPass> {
    const pass = await passApi.create(question);
    onMade(pass);
    void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
    return pass;
  }

  /** One attempt at a time. A refusal is the server's own sentence. */
  async function attempt(action: () => Promise<void>, onFail?: () => void) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e: any) {
      onFail?.();
      setError(e?.response?.data?.message ?? "We couldn't make this pass. Please try again.");
      void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  function send() {
    if (working.current) return;
    // Opened by the tap itself, then pointed at WhatsApp: a browser blocks a window opened after a
    // wait. If it is blocked anyway, the button below becomes a plain link.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    void attempt(async () => { const url = messageUrl(await create()); tab?.location.replace(url); }, () => tab?.close());
  }

  function copyLink() {
    void attempt(async () => {
      const link = made ? Promise.resolve(linkTo(made)) : create().then(linkTo);
      setCopy(await copyLater(link) ? 'done' : 'failed');
    });
  }

  const nameField = (
    <div className="mt-5">
      <label htmlFor="pass-friend-name" className="font-display font-bold text-ink">Friend&apos;s name, if you like</label>
      <input id="pass-friend-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={30} autoComplete="off"
        aria-describedby="pass-friend-name-help"
        className="mt-2 w-full min-h-[3rem] rounded-xl border border-border bg-card px-3.5 text-ink" />
      <p id="pass-friend-name-help" className="text-xs text-muted mt-1">Only used in your message.</p>
    </div>
  );

  if (made) {
    return (
      <div>
        <div role="status">
          <h2 className="font-display font-bold text-ink">Your pass is ready</h2>
          <p className="text-sm text-muted mt-1">One person can open it, until {dayAndMonth(made.lastDay)}.</p>
        </div>
        {nameField}
        <div className="mt-4 space-y-3">
          <a href={messageUrl(made)} target="_blank" rel="noopener noreferrer" className={BUTTON_MAIN}>Send on WhatsApp</a>
          <button type="button" className={BUTTON_PLAIN} onClick={copyLink}>{copy === 'done' ? 'Copied' : 'Copy link'}</button>
        </div>
        {copy === 'failed' && <CopyByHand link={linkTo(made)} />}
        {passes.passesLeft > 0 ? (
          <button type="button" onClick={() => { onMade(null); setCopy('no'); setName(''); }}
            className="mt-4 min-h-[2.75rem] text-sm font-semibold text-primary underline underline-offset-4">Send another question</button>
        ) : <p className="text-sm text-muted mt-4">No passes left this month</p>}
      </div>
    );
  }

  if (passes.blockedReason === 'PHONE') {
    return <Link to="/verify-phone" className={BUTTON_MAIN}>Verify your phone number first</Link>;
  }
  if (!passes.canSend) {
    return (
      <div>
        <h2 className="font-display font-bold text-ink">No passes left this month</h2>
        <p className="text-sm text-muted mt-1">New ones on {dayAndMonth(passes.nextPassesOn)}.</p>
      </div>
    );
  }
  return (
    <div>
      <fieldset disabled={busy}>
        <legend className="font-display font-bold text-ink">Pick the question</legend>
        <div className="mt-2 grid gap-2">
          {PASS_QUESTIONS.map((q) => (
            <label key={q} className="flex min-h-[3rem] cursor-pointer items-center gap-3 rounded-xl border border-border bg-card px-3.5 py-2 text-ink has-[:checked]:border-ink has-[:checked]:font-semibold has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary">
              <input type="radio" name="pass-question" value={q} checked={q === question} onChange={() => onQuestion(q)}
                className="h-[1.2rem] w-[1.2rem] flex-none appearance-none rounded-full border-2 border-muted checked:border-[0.38rem] checked:border-primary focus:outline-none" />
              {questionText(q)}
            </label>
          ))}
        </div>
      </fieldset>
      {nameField}
      <div className="mt-4 space-y-3">
        <button type="button" className={BUTTON_MAIN} disabled={busy} onClick={send}>Send on WhatsApp</button>
        <button type="button" className={BUTTON_PLAIN} disabled={busy} onClick={copyLink}>Copy link</button>
      </div>
      {error && <p role="alert" className="text-sm text-danger mt-3">{error}</p>}
    </div>
  );
}

function CopyByHand({ link }: { link: string }) {
  return (
    <div className="mt-3">
      <label htmlFor="pass-link" className="text-xs text-muted">Copy your link:</label>
      <input id="pass-link" readOnly value={link} onFocus={(e) => e.target.select()}
        className="mt-1 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-ink" />
    </div>
  );
}

function Terms({ passes }: { passes: MyPasses }) {
  const paying = passes.friendDays > USUAL_DAYS;
  const youGet = paying
    ? `You already pay for Plus, so your friend gets ${passes.friendDays} days instead of ${USUAL_DAYS}.`
    : passes.senderDays === 0
      ? `You've earned your ${passes.rewardLimit} free months this year. Your friend still gets ${passes.friendDays} days.`
      : `${passes.senderDays} days of Plus when a pass is used, up to ${passes.rewardLimit} times a year.`;
  return (
    <>
      <dl className="mt-6 border-y border-border py-4 grid gap-3 text-sm">
        <Row term="They get">{passes.friendDays} days of Plus, from their first saved statement.</Row>
        <Row term="You get">{youGet}</Row>
        <Row term="Passes">{passes.sentThisMonth + passes.passesLeft} a month. New ones on {dayAndMonth(passes.nextPassesOn)}.</Row>
        {passes.sentThisMonth > 0 && <Row term="This month">{passes.sentThisMonth} sent, {passes.usedThisMonth} used</Row>}
        {passes.rewardsThisYear > 0 && <Row term="Earned">{passes.rewardsThisYear} of {passes.rewardLimit} free months this year</Row>}
      </dl>
      <p className="text-sm text-muted mt-4">
        You never see their answer, their statement or their spending. You will know that a pass was used.
      </p>
    </>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2.5">
      <dt className="text-muted">{term}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}

/** The pass a friend sent this person. */
function Received({ passes }: { passes: MyPasses }) {
  const got = passes.received;
  if (!got) return null;
  return (
    <FinoraCard padding="lg">
      <p className="text-xs text-muted">Your question from {got.senderFirstName || 'a friend'}</p>
      <p className="font-display font-bold text-ink mt-0.5 mb-3">{questionText(got.question)}</p>
      {got.used
        ? <Link to="/app/pass" onClick={() => trackNavigation('referrals', 'contextual')} className={BUTTON_PLAIN}>See your answer</Link>
        : <Link to="/app/import" onClick={() => trackNavigation('import-statement', 'contextual')} className={BUTTON_PLAIN}>Add a statement to open it</Link>}
    </FinoraCard>
  );
}

/** Links made earlier, so one that was never sent is not lost. The server does not say which were opened. */
function Links({ passes, current }: { passes: MyPasses; current?: string }) {
  const links = passes.links.filter((l) => l.code !== current);
  const [copied, setCopied] = useState<string | null>(null);
  const [byHand, setByHand] = useState<string | null>(null);
  if (links.length === 0) return null;
  return (
    <FinoraCard padding="lg">
      <h2 className="font-display font-bold text-ink">Links you made</h2>
      <p className="text-xs text-muted mt-0.5">Each one opens for one person. Used ones stay here, and we can&apos;t say which.</p>
      <ul className="mt-3 divide-y divide-border">
        {links.map((l) => {
          const link = passLink(window.location.origin, l.code);
          return (
            <li key={l.code} className="py-3 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm text-ink">{questionText(l.question)}</p>
                  <p className="text-xs text-muted">Until {dayAndMonth(l.lastDay)}</p>
                </div>
                <button type="button" aria-label={`Copy link: ${questionText(l.question)}`}
                  onClick={() => void copyLater(Promise.resolve(link)).then((ok) => { setCopied(ok ? l.code : null); setByHand(ok ? null : l.code); })}
                  className="flex-none min-h-[2.75rem] px-2 text-sm font-semibold text-primary underline underline-offset-4">
                  {copied === l.code ? 'Copied' : 'Copy link'}
                </button>
              </div>
              {byHand === l.code && <CopyByHand link={link} />}
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status">{copied ? 'Link copied' : ''}</p>
    </FinoraCard>
  );
}

/** What someone built up under the seven-friend program. Nothing at all for anyone who has none. */
function EarlierReferrals({ passes }: { passes: MyPasses }) {
  const { data: mine } = useQuery({ queryKey: ['referrals-mine'], queryFn: () => referralsApi.mine() });
  const redeem = useRedeem();
  if (!mine) return null;
  const owed = mine.referralsOwed ?? 0;
  const any = mine.referrals.length > 0 || mine.walletBalance > 0 || mine.premiumMilestoneCounter > 0 || owed > 0;
  return (
    <>
      <GrantsCard grants={mine.grants} />
      {/* A pass is for a first statement; an older referral code still works after it. */}
      {mine.canApplyCode && !passes.received && (passes.blockedReason !== 'STATEMENT' ? <FriendCodeCard /> : (
        <FriendCodeCard title="Have a code from a friend?" label="Friend's code"
          text="Enter the code from their pass, or an older referral code. You can only use one." />
      ))}
      {any && (
        <section aria-labelledby="earlier-referrals" className="space-y-3">
          <h2 id="earlier-referrals" className="font-display font-bold text-ink pt-2">Earlier referrals</h2>
          <MilestoneRow label="Plus" counter={mine.premiumMilestoneCounter} threshold={REFERRAL_MILESTONE} owed={owed} {...redeem} />
          {mine.walletBalance > 0 && <p className="text-sm text-muted">Earned from referrals: <b className="text-ink">{fmt(mine.walletBalance)}</b></p>}
          {mine.referrals.length > 0 && <ReferralList referrals={mine.referrals} />}
        </section>
      )}
    </>
  );
}
