import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { passApi, type PassPreview } from '../api/endpoints';
import { BrandMark } from '../components/BrandMark';
import { AppStoreBadge, PlayBadge } from '../components/GetTheApp';
import { useAuth } from '../context/AuthContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRobotsNoindex } from '../hooks/useRobotsNoindex';
import { copyLater } from '../sealed-pass/copyLater';
import { PassCard } from '../sealed-pass/PassCard';
import { usePass } from '../sealed-pass/PassProvider';
import {
  BUTTON_MAIN, BUTTON_PLAIN, PASS_HEADING, PASS_PREVIEW_TITLE, WHAT_FYNORA_IS, dayAndMonth, formatPassCode, passLink,
} from '../sealed-pass/passCopy';

/** The code from the link, however it was typed; null when it cannot be one, so nothing else in the
 *  address ever reaches the server. Same alphabet as the backend's SealedPassCodes. */
function readCode(typed: string | null): string | null {
  const code = (typed ?? '').replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJ-KM-NP-Z2-9]{10}$/.test(code) ? code : null;
}

const OPENING_MS = 750;
type OpenPass = PassPreview & { question: NonNullable<PassPreview['question']> };
const noChange = () => () => {};

/**
 * What a friend sees when they tap the link: a closed envelope, then the question, what each side gets
 * and what the sender may guess, all before anything is asked of them (spec 2026-12-24).
 *
 * Prerendered once for every pass, so the ready-made page and the first paint are the same "loading"
 * envelope; the code in the address is only read in the browser.
 */
export default function Pass() {
  useDocumentTitle(`${PASS_PREVIEW_TITLE} — Fynora`);
  useRobotsNoindex();
  const [params] = useSearchParams();
  const prerendering = useSyncExternalStore(noChange, () => false, () => true);
  const code = readCode(params.get('c'));
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['pass-preview', code],
    queryFn: () => passApi.preview(code!),
    enabled: code !== null,
    // The pass closes once it is claimed; a page already open must not change under them.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });

  let body: ReactNode;
  if (!prerendering && (code === null || (data && !(data.open && data.question)))) body = <Unavailable />;
  else if (data && code) body = <Envelope key={code} pass={data as OpenPass} code={code} />;
  else if (isError) {
    body = (
      <>
        <h1 className={PASS_HEADING}>We couldn&apos;t load your pass</h1>
        <p className="text-muted mt-2 mb-6">Check your connection and try again.</p>
        <button type="button" className={BUTTON_MAIN} disabled={isFetching} onClick={() => void refetch()}>Try again</button>
      </>
    );
  } else {
    body = (
      <>
        <h1 className={PASS_HEADING}>{PASS_PREVIEW_TITLE}</h1>
        <p className="text-muted mt-2 mb-6">{WHAT_FYNORA_IS}</p>
        <PassCard closed />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-ink flex flex-col">
      <header className="mx-auto w-full max-w-5xl px-5 py-5">
        <Link to="/" className="inline-flex min-h-[2.75rem] items-center gap-2.5 font-display font-bold text-ink">
          <BrandMark size={28} variant="auto" />Fynora
        </Link>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 pb-12">{body}</main>
      <footer className="mx-auto w-full max-w-5xl px-5 py-6 text-sm text-muted flex flex-wrap gap-x-5 gap-y-2">
        <Link to="/privacy" className="underline underline-offset-4">Privacy Policy</Link>
        <Link to="/terms" className="underline underline-offset-4">Terms</Link>
        <Link to="/help" className="underline underline-offset-4">Help</Link>
      </footer>
    </div>
  );
}

function Envelope({ pass, code }: { pass: OpenPass; code: string }) {
  const [stage, setStage] = useState<'closed' | 'opening' | 'open' | 'later'>('closed');
  const { token, bootstrapping } = useAuth();
  const { carry } = usePass();
  const navigate = useNavigate();
  const heading = useRef<HTMLHeadingElement>(null);
  const sender = pass.senderFirstName || 'Your friend';

  useEffect(() => {
    if (stage !== 'opening') return;
    const timer = setTimeout(() => setStage('open'), OPENING_MS);
    return () => clearTimeout(timer);
  }, [stage]);
  // The heading says what changed, so that is where a screen reader and the keyboard go next.
  useEffect(() => {
    if (stage === 'open' || stage === 'later') heading.current?.focus();
  }, [stage]);

  /** Only a count, so it must never get in the way. */
  const tell = (step: 'OPENED' | 'NOT_READY') => { passApi.seen(code, step).catch(() => {}); };

  function open() {
    tell('OPENED');
    setStage(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'open' : 'opening');
  }
  function later() {
    tell('NOT_READY');
    setStage('later');
    window.scrollTo?.(0, 0);
  }
  function start(withStatement: boolean) {
    carry(code);
    if (token || bootstrapping) void navigate(withStatement ? '/app/import' : '/app');
    else void navigate('/auth', withStatement ? { state: { from: '/app/import' } } : undefined);
  }

  if (stage === 'closed' || stage === 'opening') {
    return (
      <div className="mx-auto max-w-md">
        <h1 className={PASS_HEADING}>{pass.senderFirstName || 'A friend'} sealed a question for you</h1>
        <p className="text-muted mt-2 mb-6">{WHAT_FYNORA_IS}</p>
        {stage === 'closed' ? (
          <>
            <PassCard closed from={pass.senderFirstName} onOpen={open} />
            <p className="text-muted mt-5 text-center">Tap the envelope to open it.</p>
          </>
        ) : <PassCard opening question={pass.question} from={pass.senderFirstName} days={pass.friendDays!} />}
      </div>
    );
  }

  const card = <PassCard question={pass.question} from={pass.senderFirstName} days={pass.friendDays!} />;
  if (stage === 'later') {
    return (
      <TwoSides card={card}>
        <h1 ref={heading} tabIndex={-1} className={PASS_HEADING}>No problem, your pass will wait</h1>
        <p className="text-muted mt-2">Use it any day until {dayAndMonth(pass.lastDay)}.</p>
        <section className="mt-6 rounded-2xl border border-border bg-card p-5">
          <h2 className="font-display font-bold">Get your statement</h2>
          <p className="text-muted mt-1 mb-4">Your bank&apos;s app or website has it. A PDF with a password is fine.</p>
          {/* A new tab: this page, and the pass, stay where they are. */}
          <a href="/banks" target="_blank" rel="noopener" className={BUTTON_PLAIN}>Show me how for my bank</a>
        </section>
        <h2 className="font-display font-bold mt-7">Come back in either way</h2>
        <p className="text-muted mt-1 mb-4">
          Tap {pass.senderFirstName ? `${pass.senderFirstName}'s` : "your friend's"} link again. Or join now, and the pass will wait in your account.
        </p>
        <div className="space-y-3">
          <button type="button" className={BUTTON_MAIN} onClick={() => start(false)}>Join now, add it later</button>
          <button type="button" className={BUTTON_PLAIN} onClick={() => setStage('open')}>I have my statement now</button>
        </div>
      </TwoSides>
    );
  }

  return (
    <TwoSides card={card}>
      <h1 ref={heading} tabIndex={-1} className={PASS_HEADING}>Find out from your own statement</h1>
      <p className="text-muted mt-2 mb-5">
        Add one bank statement, of any length. Fynora works out the answer, and only you see it.
      </p>
      <InAppBrowserNote code={code} />
      <div className="space-y-3">
        <button type="button" className={BUTTON_MAIN} onClick={() => start(true)}>I have my statement</button>
        <button type="button" className={BUTTON_PLAIN} onClick={later}>I don&apos;t have it yet</button>
      </div>
      <p className="text-sm text-muted mt-3">
        No bank login and no payment details. Some statements need a person to check them, for up to 48 hours.
      </p>
      <dl className="mt-6 grid gap-3 border-y border-border py-4 text-sm">
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2.5">
          <dt className="text-muted">You get</dt>
          <dd>{pass.friendDays} days of Plus when you save your first statement. It ends by itself.</dd>
        </div>
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2.5">
          <dt className="text-muted break-words">{sender}</dt>
          <dd>
            {pass.senderDays
              ? `Gets ${pass.senderDays} days of Plus too, so they may guess it was you.`
              : 'Is told that a pass was used, so they may guess it was you.'} They never see your statement or your answer.
          </dd>
        </div>
      </dl>
      <h2 className="font-display font-bold mt-7">Prefer the app?</h2>
      <p className="text-sm text-muted mt-1 mb-3">You don&apos;t need it to see your answer.</p>
      <div className="flex flex-wrap items-center gap-2"><AppStoreBadge /><PlayBadge placement="badge_bottom" /></div>
      <p className="text-sm text-muted mt-2">
        After installing, tap {pass.senderFirstName ? `${pass.senderFirstName}'s` : "your friend's"} link again. Or type this code:{' '}
        <b className="whitespace-nowrap text-ink">{formatPassCode(code)}</b>
      </p>
    </TwoSides>
  );
}

function TwoSides({ card, children }: { card: ReactNode; children: ReactNode }) {
  return (
    <div className="grid items-start gap-x-14 gap-y-7 lg:grid-cols-[22.5rem_minmax(0,30rem)] lg:justify-center">
      <div>{card}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** One answer for every reason (used, too old, sent by themselves, never existed): the link must not
 *  tell a stranger which. Someone who already put it in their account is led to it. */
function Unavailable() {
  const { token } = useAuth();
  const { data } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine(), enabled: token !== null });
  const got = data?.received;
  return (
    <div className="mx-auto max-w-md">
      <h1 className={PASS_HEADING}>This pass can&apos;t be opened</h1>
      <p className="text-muted mt-2 mb-6">
        It may have been used already, or its last day has passed. You can ask your friend for a new one.
      </p>
      <PassCard closed />
      <div className="mt-6 space-y-3">
        {got ? (
          <>
            <p className="text-sm text-ink">You already have a pass in your account.</p>
            <Link to={got.used ? '/app/pass' : '/app/import'} className={BUTTON_MAIN}>{got.used ? 'See your answer' : 'Add your statement'}</Link>
          </>
        ) : (
          <>
            <Link to="/" className={BUTTON_MAIN}>See what Fynora does</Link>
            {token === null && (
              <p className="text-sm text-muted">
                Already put it in your account? <Link to="/auth" className="font-semibold text-primary underline underline-offset-4">Sign in</Link>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Another app's built-in browser, by what it calls itself: Android's web view, the common social apps,
 *  and an iPhone page without the "Safari/" every real browser there sends. */
function insideAnotherApp(agent: string): boolean {
  return /; wv\)|FBAN|FBAV|Instagram|Line\//.test(agent) || (/iPhone|iPad/.test(agent) && !/Safari\//.test(agent));
}

function InAppBrowserNote({ code }: { code: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  if (!insideAnotherApp(navigator.userAgent)) return null;
  const link = passLink(window.location.origin, code);
  return (
    <section className="mb-5 rounded-2xl border border-border bg-card p-4">
      <h2 className="font-display font-bold">Open in your browser</h2>
      <p className="text-sm text-muted mt-1">
        Signing in with Google may not work inside another app. Copy the link and open it in your browser, or sign up with your email here.
      </p>
      <button type="button" className={`${BUTTON_PLAIN} mt-3`} onClick={() => void copyLater(Promise.resolve(link)).then(setCopied)}>
        {copied ? 'Copied' : 'Copy link'}
      </button>
      {copied === false && <p className="mt-2 break-all text-sm text-ink">{link}</p>}
    </section>
  );
}
