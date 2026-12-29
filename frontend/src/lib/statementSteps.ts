import type { Account } from '../types';

/**
 * How to download a statement, bank by bank: used by the public bank pages (pages/bankPages.ts) and by
 * the import page, which must not load those pages to show a few steps. bankPages.ts states the rules
 * these are written under: every step is paraphrased from the bank's own page, named in `sources` with
 * the day it was read, and none is written from memory.
 */
export type BankProduct = 'savings' | 'credit-card';

export interface DownloadSteps {
  /** Where the steps happen, e.g. "In the HDFC Bank app". */
  heading: string;
  steps: string[];
}

export interface StepSource {
  /** The bank page the steps are paraphrased from. */
  url: string;
  /** How the page is named in the link, e.g. "HDFC Bank: download your statement on the app". */
  label: string;
  /** The day the page was read, ISO yyyy-mm-dd. */
  checked: string;
}

export interface BankSteps {
  /** The public page the steps are also on, /banks/<slug>. */
  slug: string;
  bankName: string;
  product: BankProduct;
  /** Empty where the bank publishes none that could be checked. */
  steps: DownloadSteps[];
  sources: StepSource[];
}

/** The day the banks' pages were read. */
const READ_ON = '2026-10-31';

export const BANK_STEPS: BankSteps[] = [
  {
    slug: 'hdfc-bank-statement',
    bankName: 'HDFC Bank',
    product: 'savings',
    steps: [
      {
        heading: 'In the HDFC Bank app',
        steps: [
          'Log in and tap Statement on the home screen.',
          'Tap Get Statement.',
          'Choose a preset period or set a custom date range, then tap Download.',
          'The statement downloads as a password-protected PDF.',
        ],
      },
      {
        heading: 'In NetBanking',
        steps: [
          'Log in to NetBanking and go to Account Statements.',
          'Click Get Statement and select the account.',
          'Choose a preset period or a custom date range, then click Download.',
        ],
      },
    ],
    sources: [
      { url: 'https://www.hdfc.bank.in/blogs/digital-banking/view-download-account-statement-hdfc-bank-app', label: 'HDFC Bank: download your account statement on the HDFC Bank app', checked: READ_ON },
      { url: 'https://www.hdfc.bank.in/blogs/digital-banking-1/download-account-statement-via-netbanking', label: 'HDFC Bank: download your account statement via NetBanking', checked: READ_ON },
    ],
  },
  {
    slug: 'sbi-bank-statement',
    bankName: 'State Bank of India',
    product: 'savings',
    steps: [
      {
        heading: 'In SBI internet banking',
        steps: [
          'Log in to SBI internet banking.',
          'Go to My Accounts & Profile, then Account Statement.',
          'Select the account, enter the period you need and submit.',
        ],
      },
    ],
    sources: [
      { url: 'https://sbi.bank.in/web/faq-s/retail-internet-banking', label: 'SBI: retail internet banking FAQ', checked: READ_ON },
    ],
  },
  {
    slug: 'bank-of-baroda-statement',
    bankName: 'Bank of Baroda',
    product: 'savings',
    steps: [
      {
        heading: 'In bob World internet banking',
        steps: [
          'Log in and open Operative Accounts under the Accounts tab.',
          'Click the three dots next to the account and choose Generate Account Statement.',
          'Click Search Transactions, enter the date range and click Search.',
          'Download the statement as a PDF. Excel and TXT are offered too, but Fynora reads PDF and CSV files.',
        ],
      },
      {
        heading: 'In the bob World app',
        steps: [
          'Log in and open Request Services from the More tab or the My bob tab.',
          'Choose Certificate & Statement, then Account Statement.',
          'Select the account and the From and To dates, then tap Submit.',
          'Bank of Baroda emails you the statement as a password-protected PDF.',
        ],
      },
    ],
    sources: [
      { url: 'https://bankofbaroda.bank.in/banking-mantra/digital/articles/how-to-get-a-bank-statement-online', label: 'Bank of Baroda: how to get a bank statement online', checked: READ_ON },
    ],
  },
  {
    slug: 'canara-bank-statement',
    bankName: 'Canara Bank',
    product: 'savings',
    steps: [],
    sources: [
      { url: 'https://www.canarabank.bank.in/pages/net-banking', label: 'Canara Bank: net banking', checked: READ_ON },
      { url: 'https://www.canarabank.bank.in/pages/mobile-banking', label: 'Canara Bank: mobile banking (Canara ai1)', checked: READ_ON },
    ],
  },
  {
    slug: 'hdfc-credit-card-statement',
    bankName: 'HDFC Bank',
    product: 'credit-card',
    steps: [
      {
        heading: 'Where to find it',
        steps: [
          'HDFC Bank sends your credit card statement by email or courier each month.',
          'You can also view it online through HDFC Bank NetBanking, or sign in to HDFC Bank MyCards.',
        ],
      },
    ],
    sources: [
      { url: 'https://www.hdfc.bank.in/blogs/credit-cards/how-to-understand-credit-card-statement', label: 'HDFC Bank: how to check your credit card bill', checked: READ_ON },
      { url: 'https://mycards.hdfc.bank.in/', label: 'HDFC Bank MyCards', checked: READ_ON },
    ],
  },
  {
    slug: 'icici-bank-statement',
    bankName: 'ICICI Bank',
    product: 'savings',
    steps: [
      {
        heading: 'In ICICI Bank Net Banking',
        steps: [
          'Log in to Net Banking.',
          'Go to Bank Accounts, then e-Statements, then View Detailed Statement.',
          'Select the date range and download. ICICI Bank shows statements for up to the last 4 years.',
        ],
      },
    ],
    sources: [
      { url: 'https://www.icici.bank.in/personal-banking/accounts/savings-account/statements', label: 'ICICI Bank: download your savings account statement online', checked: READ_ON },
    ],
  },
  {
    slug: 'icici-credit-card-statement',
    bankName: 'ICICI Bank',
    product: 'credit-card',
    steps: [
      {
        heading: 'In ICICI Bank Net Banking',
        steps: [
          'Log in to Net Banking.',
          'Go to Credit Cards, then View Statement.',
          'Select the billing period and click Download PDF.',
        ],
      },
      {
        heading: 'In the iMobile app',
        steps: ['Log in, go to Credit Cards and select Statements to view or download them.'],
      },
    ],
    sources: [
      { url: 'https://www.icici.bank.in/personal-banking/blogs/card/credit-card/credit-card-statement-online', label: 'ICICI Bank: how to check and get your credit card statement', checked: READ_ON },
    ],
  },
  {
    slug: 'kotak-bank-statement',
    bankName: 'Kotak Mahindra Bank',
    product: 'savings',
    steps: [
      {
        heading: 'In the Kotak app',
        steps: ['Log in to the Kotak app.', 'Go to the Statement section.', 'Tap Consolidated Statement.'],
      },
    ],
    sources: [
      { url: 'https://www.kotak.bank.in/en/stories-in-focus/accounts-deposits/savings-account/how-to-get-a-bank-statement-online.html', label: 'Kotak Mahindra Bank: how to get a bank statement online', checked: READ_ON },
    ],
  },
  {
    slug: 'pnb-bank-statement',
    bankName: 'Punjab National Bank',
    product: 'savings',
    steps: [
      {
        heading: 'In the PNB ONE app',
        steps: ['Open mPassbook, which shows a detailed view of your account and lets you download the account statement.'],
      },
      {
        heading: 'By email every month',
        steps: [
          'In PNB internet banking, go to Other Services, then Service Requests, then New Requests.',
          'Choose Email Statement Registration.',
        ],
      },
    ],
    sources: [
      { url: 'https://pnb.bank.in/mobile-banking.html', label: 'Punjab National Bank: PNB ONE', checked: READ_ON },
      { url: 'https://pnb.bank.in/PNB-E-Statement.html', label: 'Punjab National Bank: e-statement', checked: READ_ON },
    ],
  },
  {
    slug: 'axis-credit-card-statement',
    bankName: 'Axis Bank',
    product: 'credit-card',
    steps: [
      {
        heading: 'In Axis Mobile',
        steps: ['From the home page, go to Credit Cards, then Get Statement.'],
      },
      {
        heading: 'On the Axis Bank support site',
        steps: [
          'Open Insta Services and choose Download Using Registered Mobile Number.',
          'Enter your registered mobile number and the OTP.',
          'Select your card. The latest statement downloads to your device.',
        ],
      },
    ],
    sources: [
      { url: 'https://application.axis.bank.in/webforms/axis-support/sub-issues/Cards-Credit-statement-2.aspx', label: 'Axis Bank: how do I view or download my credit card statement', checked: READ_ON },
    ],
  },
  {
    slug: 'kotak-credit-card-statement',
    bankName: 'Kotak Mahindra Bank',
    product: 'credit-card',
    steps: [
      {
        heading: 'In Kotak Net Banking',
        steps: ['Log in, then go to Credit Card, then Statement.'],
      },
      {
        heading: 'In Kotak Mobile Banking',
        steps: ['Statements can be viewed under Credit Card, then CC Statements (view only).'],
      },
    ],
    sources: [
      { url: 'https://www.kotak.bank.in/en/help-center/credit-card/statement-related/how-can-i-download-my-credit-card-statement-.html', label: 'Kotak Mahindra Bank: view or download your credit card statement', checked: READ_ON },
    ],
  },
  {
    slug: 'indusind-credit-card-statement',
    bankName: 'IndusInd Bank',
    product: 'credit-card',
    steps: [
      {
        heading: 'On IndusInd Bank WhatsApp Banking',
        steps: [
          "Register for WhatsApp Banking from your registered mobile number. IndusInd Bank's page gives the number to message.",
          'Download credit card statement is one of the services it lists.',
        ],
      },
    ],
    sources: [
      { url: 'https://www.indusind.bank.in/iblogs/credit-card/enjoy-credit-card-services-on-the-go-with-whatsapp-banking/', label: 'IndusInd Bank: credit card services on WhatsApp Banking', checked: READ_ON },
    ],
  },
];

/** A bank page's own steps. */
export function downloadSteps(slug: string): Pick<BankSteps, 'steps' | 'sources'> {
  const found = BANK_STEPS.find((b) => b.slug === slug);
  if (!found) throw new Error(`statementSteps: no steps for ${slug}`);
  return { steps: found.steps, sources: found.sources };
}

/** For a bank whose own steps are not known. It names no menu, because none was checked. */
export const GENERAL_STEPS: DownloadSteps[] = [
  {
    heading: "In your bank's app or website",
    steps: [
      'Sign in and open the account or card.',
      'Look for Statements, or Download statement.',
      'Choose last month, from the first day to the last.',
      'Download it as PDF. CSV also works.',
    ],
  },
];

const PRODUCT: Partial<Record<Account['accountType'], BankProduct>> = { SAVINGS: 'savings', CREDIT_CARD: 'credit-card' };

/** The steps for a bank by its official name, or the general ones when it has none for this kind of account. */
export function stepsForBank(officialName: string | null | undefined, accountType: Account['accountType']): DownloadSteps[] {
  const found = BANK_STEPS.find((b) => b.bankName === officialName && b.product === PRODUCT[accountType]);
  return found && found.steps.length > 0 ? found.steps : GENERAL_STEPS;
}
