/**
 * Every tunable number lives here as a default and is overridden from Settings (stored per household). Nothing in the app
 * should repeat these numbers: it reads them from the configuration it is given. Values from Settings are checked and clamped,
 * so a typo can never produce a nonsense limit.
 */
import { RULES, fyBoundsOf, type Slab, type SurchargeStep, type TaxRuleSet } from './tax';
import { parsePriceLine } from './ai-cost';
import { parsePlatformRule } from './fund-platform';
import { parseBenchmarkRule } from './fund-benchmark';
import { LIQUIDITY_KINDS, type LiquidityKind } from './liquidity-kinds';
import { goalHistoryFrom, type GoalHistory } from './goal-tools';
export { effectiveRules, fyBoundsOf, type EffectiveRules } from './tax';

export interface AppConfig {
  deposits: {
    /** deposit insurance cover per ownership name per bank (DICGC): each name as written, and joint names in each order, is insured separately; change it when the limit changes */
    insuranceLimit: number;
    /** days before maturity at which an alert escalates, smallest first */
    maturityAlertDays: number[];
    /**
     * a deposit that matured more than this many days ago is hidden from the lists (Accounts, Monthly update), whatever its status;
     * a confirmed matured, renewed or closed deposit is hidden at once. A deposit whose date has passed is not counted anywhere.
     */
    hideMaturedAfterDays: number;
  };
  reminders: {
    policyDays: number;
    taskDays: number;
    /** a deposit maturing within this many days is flagged "soon" on Accounts, Deposits and the daily summary */
    maturitySoonDays: number;
    /** month and day of the harvest reminder before the financial year ends */
    harvestMonth: number;
    harvestDay: number;
  };
  estimates: {
    /** a balance counts as out of date after this many days unless an account has its own window */
    freshnessDays: number;
    /** assumed yearly interest on savings balances until an account has its own rate */
    savingsRate: number;
    /** tax deducted at source assumed on interest until an account has its own rate */
    interestTdsRate: number;
    /** add instalments of active SIPs since the last recorded value to a fund's estimate */
    includeSip: boolean;
    /** a fund statement or transactions file shows a SIP (new, resumed or changed) only when at least this many similar instalments came in a row, one cadence apart */
    sipMinInstalments: number;
    /** Import history: a monthly tab with a deposit that starts more than this many days after the month it is named for is flagged (probably a copy of a later month) */
    historyStartsAfterDays: number;
    /** Import history: a line that sits where an account's balance in the neighbouring tabs is far from it is not matched to that account when its value is more than this many times higher or lower (and the difference is more than the floor) */
    historyJumpFactor: number;
    /** Import history: a difference of less than this many rupees is never called a jump */
    historyJumpFloor: number;
    /** Import history: of two accounts a line could be, the one whose neighbouring balances are at least this many times closer is taken as likely */
    historyTieRatio: number;
    /** a savings account whose recorded balances grow at a rate this far (0.02 = 2 points) from the rate it is valued at is flagged: "earning about X% (from your records)" */
    observedRateGap: number;
    /** yearly growth assumed for holdings with no price or rate to follow, as fractions (0 = none, the value recorded is held flat): property, pension accounts (NPS, ULIP) and everything else recorded by hand */
    assumedGrowthProperty: number;
    assumedGrowthRetirement: number;
    assumedGrowthOther: number;
    /** the history rebuilt by the app agrees with the workbook's Summary totals when within this share of the total (0.01 = 1%) */
    reconcileTolerance: number;
    /** a bank's savings slabs apply to each part of the balance (incremental) rather than the whole balance at one slab's rate, unless the bank says otherwise */
    savingsSlabIncremental: boolean;
    /** savings interest is credited every this many months (3 = quarterly, as Indian banks do); until then it is accrued */
    savingsCreditMonths: number;
    /** a new balance within this many rupees of the estimate is explained; a larger difference is "not yet explained" until you classify it */
    unexplainedTolerance: number;
    /** two balance changes of the same sum in opposite directions this many days apart or less are offered as one transfer */
    transferPairDays: number;
  };
  /** the family's own money and its profit (capital.ts) */
  capital: {
    /** the day the family's own money is measured from (ISO date); empty: the first day with records for the holdings on file */
    openingDate: string;
    /** Explain movements > Earlier months: a month whose unexplained money is below this many rupees is not listed */
    reviewMinimum: number;
    /**
     * nor when it is below this share of net worth at the month's start (0.0025 = 0.25%); the larger of the two limits applies.
     * The months below are still counted (as own money), only not asked about
     */
    reviewMinimumPct: number;
    /**
     * money that arrives in an account abroad (Singapore) with no transfer on file to explain it is the family's income from outside
     * (a fall is money spent abroad), instead of "not yet explained"; those accounts have balances but no statements
     */
    abroadIsIncome: boolean;
    /**
     * a rise in the Singapore accounts is salary saved (pay less what was spent there): shown on its own line in what was saved,
     * never as earnings or in a return
     */
    abroadRiseIsSalary: boolean;
    /**
     * balances abroad entered two or three months apart: estimate a balance at every month end between them (the change spread
     * evenly over the days, transfers on their own dates), so money is counted in the months it came in, not all in the month of
     * the later balance (abroad-income.ts: spreadAbroadGaps)
     */
    spreadAbroadGaps: boolean;
    /** two months this many months apart or less whose unexplained amounts cancel out are one transfer recorded in two months */
    reviewPairMonths: number;
    /**
     * Money trail: from this day, money moved from one person's account to another's is counted for clubbing; what each person held
     * before it is theirs (ISO date). Empty: nothing is counted yet.
     */
    ownershipFrom: string;
    /** count property (a house, land) in net worth, own money and every return; off: it is shown on its own line, not counted */
    countProperty: boolean;
  };
  /** bank statements read line by line (statement-classify.ts) */
  statements: {
    /** words in a line's narration that mark rent from your tenant (their name, a standing reference): counted as earnings */
    rentWords: string[];
    /** words that mark money sent from abroad (a remittance from Singapore): counted as your own money coming in */
    remittanceWords: string[];
    /** a line no rule places is asked about when it is this many rupees or more; a smaller one counts as spending (out) or a small credit (in) */
    reviewAbove: number;
    /**
     * a month's statement is expected this many days after the month ends (banks e-mail it in the first days of the next month): until
     * then the month just ended is not yet due, so it is never shown as missing
     */
    dueDays: number;
    /** a line from a known merchant (Swiggy, IndiGo, Amazon, a card bill, TDS) is placed by its kind without asking below this many rupees */
    autoTagUpTo: number;
    /** the same for a line known only by a general word (hotel, pharmacy, school) */
    autoTagWordUpTo: number;
    /**
     * ask about a large line nothing explains (true), or place it by the best explanation without asking (false: money to a person,
     * money back from someone paid before, money from a person; it can still be changed on the line)
     */
    askLarge: boolean;
    /** days between a bank debit and the fund allotment the CAS shows (a SIP is debited a day or more before units are allotted) */
    fundMatchDays: number;
    /**
     * Money trail, step by step (money-chain.ts): money leaving an account is the latest money that came in (true), or a share of
     * everything in it (false)
     */
    trailRecentFirst: boolean;
    /** a trail folds the parts smaller than this many rupees into one "smaller parts" line */
    trailSmallest: number;
    /** a trail shows at most this many steps back or forward from a line, and this many steps in all */
    trailDepth: number;
    trailSteps: number;
  };
  /** the setup checklist (Settings > Setup, the dashboard): the items the household switched off as not needed */
  setup: { off: string[] };
  /** the Report Centre: reports saved by name (the template, period and filters, rerun against today's data), favourites first */
  reports: { saved: SavedReport[] };
  /**
   * how a fund's monthly SIP is split between the goals it serves, set on the fund: fund → goal → rupees a month. A fund listed here
   * sends each goal exactly that much of its SIP (and nothing to a goal not listed); a fund not listed shares its SIP by the goals'
   * percentage shares.
   */
  goalSips: Record<string, Record<string, number>>;
  /**
   * the day of the month each fund's SIP is debited, set on the fund (fund → 1–31): the instalments and the next one fall on it. A
   * fund not listed uses the day of its last instalment on a statement, else its start date's day.
   */
  sipDays: Record<string, number>;
  /** each goal's chance and projected share, one reading a month (written by the daily job; goal-tools.ts) */
  goalHistory: GoalHistory;
  /** goals paid over several years from their date (a course's fees), by goal id: the number of years */
  goalPayouts: Record<string, number>;
  /** goals' priority for the SIP budget, by goal id */
  goalPriority: Record<string, 'essential' | 'important' | 'nice'>;
  /** the SIP a month the household can put to its goals in all (0 = not set) */
  goalBudget: number;
  /** what the Goals page assumes when it projects a goal */
  goals: {
    /** a year's return expected on money for a goal 8 years or more away (a fraction) */
    returnLong: number;
    /** 4 to 8 years away */
    returnMid: number;
    /** under 4 years away */
    returnShort: number;
    /** how much the SIPs are raised each year (a fraction; 0 = they stay as they are) */
    sipStepUp: number;
    /** the cautious and hopeful rows of a goal's return table sit this far below and above the assumed return */
    scenarioSpread: number;
    /** the funds' own return so far is called too short to rely on below this many months */
    reliableMonths: number;
    /** the most a scheme's own track record counts in a fund's expected return, reached at `recordFullYears` of record */
    recordMaxWeight: number;
    recordFullYears: number;
    /** the most the person's own return so far counts, reached after `ownFullMonths` */
    ownMaxWeight: number;
    ownFullMonths: number;
    /** a fund's expected return is held within these (fractions a year) */
    minExpected: number;
    /** a fund expected above this is flagged on its goal; also the ceiling when `capExpected` is on */
    maxExpected: number;
    /** hold each fund's expected return at `maxExpected`; off by default (no ceiling) */
    capExpected: boolean;
    /** months of a scheme's monthly returns its volatility is measured over */
    volMonths: number;
    /** move a goal's money into safer funds as its date nears: from `glideYears` out, down to `glideEndShare` in growth on the date */
    glideOn: boolean;
    glideYears: number;
    glideEndShare: number;
    /** take tax on the gain (the year's equity rules, with cess) and the exit load off what a goal gets on its date. Off by default.
     * (An earlier key, `taxOn`, defaulted to on; it is no longer read, so a household that saved it then starts with tax off.) */
    taxAtDate: boolean;
    /** suitability: a growth fund for a goal under `suitShortYears` away, a small/mid-cap or sector fund under `suitVolatileYears`,
     * and a debt fund for a goal `suitCautiousYears` or more away are flagged */
    suitShortYears: number;
    suitVolatileYears: number;
    suitCautiousYears: number;
    /** alert when a goal's chance of being hit is below this */
    chanceAlert: number;
    /** alert when a goal in its glide years holds more than its glide share in growth funds by this much */
    glideTolerance: number;
    /** the month (1-12) the yearly SIP raise is due, when one is assumed */
    stepUpMonth: number;
    /** months of each goal's progress kept */
    historyMonths: number;
    /** deposits maturing within this many days are suggested for goals that are behind */
    maturityDays: number;
    /** a deposit maturing within this many days raises an alert when it would help a goal */
    ideaAlertDays: number;
    /** free money below this is not suggested for a goal */
    ideaMinAmount: number;
    /** paths simulated from the funds' real monthly returns for each goal (0 = the formula only) */
    simRuns: number;
    /** months of shared price history needed before a goal is simulated */
    simMinMonths: number;
    /** the "nearly there" share of a goal's cost: the chance of reaching at least this much is shown beside the full chance */
    nearShare: number;
    /** a goal is "on track" at or above this chance, "likely" from an even chance, a "close call" from `closeChance`, else short */
    onTrackChance: number;
    closeChance: number;
  };
  /** Money at work: which money grows slowly, and the corpus it grows to */
  growth: {
    /** years the corpus is projected for, year by year */
    years: number;
    /** money growing faster than inflation by at least this much (after tax) is "growing well" (0.03 = 3 points) */
    goodMargin: number;
    /** the slower and faster lines shown beside "the same pace", in points (0.01 = 1 point) */
    steps: number[];
  };
  inbox: {
    /** your own mailboxes that forward the banks' mail to the app: the bank is recognised by the original sender inside the forward */
    trustedForwarders: string[];
    /**
     * the time zone your Gmail shows times in, as hours from UTC: a forwarded alert's original time is written in it ("Date: Wed, 28 Oct,
     * 2026, 15:28"), and it orders two alerts of the same day
     */
    forwardUtcOffsetHours: number;
    /**
     * also take mail sent from a bank's own address wherever it is in the Gmail (found by searching for the banks' addresses only;
     * nothing else is opened and nothing is changed), so a forwarding rule needs no Gmail filter or label
     */
    findBankMailAnywhere: boolean;
  };
  rates: {
    /** an offer not checked within this many days is shown as old (rates change only when you press Sync rates) */
    staleDays: number;
    /** the day of the month the bank rate pages are read; in a month without that day, the last day */
    syncDay: number;
    /** only suggest a move when the after-tax rate is better by at least this much (0.0025 = 0.25 points) */
    minRateGap: number;
    /** only suggest a move worth at least this much extra interest a year */
    minAnnualGain: number;
    /** tax on NRO interest (deducted at source for non-residents); NRE interest is not taxed in India */
    nroTaxRate: number;
    /** tenure used when reinvesting a deposit that has no obvious term */
    defaultTenureMonths: number;
    /** look this far ahead for deposits that mature, to suggest where to renew */
    fdLookaheadDays: number;
    /** savings above this amount in a low-rate account is worth moving */
    savingsBuffer: number;
    /** New money: the longest deposit term any option may use, in months */
    maxTermMonths: number;
    /** New money: the longest term the balanced and safest options use, in months */
    balancedTermMonths: number;
    /** New money: the longest term the flexible option uses, in months */
    flexibleTermMonths: number;
    /** New money: the terms of the ladder, in months, one rung each */
    ladderTermsMonths: number[];
    /** New money: the most of the amount the balanced option puts in one bank (0.4 = 40%) */
    maxBankShare: number;
    /** New money: the most of the amount the safest option puts in one bank */
    safeBankShare: number;
    /** New money: the share kept in savings, available any time, by the balanced, ladder and safest options */
    liquidShare: number;
    /** New money: the share kept in savings by the flexible option */
    flexibleLiquidShare: number;
    /** New money: the part of the insurance limit left unused at a bank, for interest that will be added */
    insuranceBuffer: number;
    /** New money: the smallest amount worth putting in one deposit */
    minPiece: number;
    /** the most you will ever put with one bank in savings or a deposit: rates that apply only above this amount are not read, stored or shown */
    maxAmount: number;
  };
  refunds: {
    /** income per person per year up to which no Indian tax is due (the basic exemption); tax withheld on NRO interest is then refunded */
    incomeLimit: number;
    /** other taxable Indian income expected per person per year besides NRO deposit interest (rent, dividends, ...) */
    otherIncome: number;
  };
  incomeTax: {
    /** tax a fund house deducts when a non-resident sells: equity funds held short, funds held long, and gains taxed at slab (each before cess) */
    nriStcgTds: number;
    nriLtcgTds: number;
    nriOtherGainsTds: number;
    /** tax a bank deducts from a resident's deposit interest, once that bank's interest for the year passes the floor */
    residentInterestTds: number;
    residentInterestTdsFloor: number;
    /** advance tax is due once the year's tax, after tax at source, reaches this */
    advanceTaxFloor: number;
    /** slabs and limits typed in Settings for a financial year ("2026-27"); a year left out uses the built-in rule */
    years: Record<string, IncomeYearOverride>;
    /** each person's own details for a year, keyed "<financial year>:<person id>" */
    people: Record<string, PersonTaxSettings>;
    /** tax treaties a non-resident can use, by the two-letter code of the country they live in */
    treaties: Record<string, TaxTreaty>;
  };
  liquidity: {
    /** kinds of money the "I need money" planner may use, in your order of preference (a kind left out is never used) */
    order: LiquidityKind[];
    /** 'cheapest' ranks by cost, 'fastest' by date, 'order' follows the preference order above */
    mode: 'cheapest' | 'fastest' | 'order';
    /** left in each savings account so it stays open and above its minimum balance */
    keepInBank: number;
    /** interest lost on breaking a deposit early, in points a year (0.01 = 1%), applied to the time it has run */
    fdPenaltyPoints: number;
    /** whether the bank lets you break part of a deposit; otherwise the whole deposit is used */
    fdPartialBreak: boolean;
    /** a deposit booked within this many days counts as recently added: breaking it loses little, so it ranks as its own kind of source */
    recentFdDays: number;
    /** days for a deposit break to reach your account */
    fdBreakDays: number;
    /** working days from selling a fund to money in the bank */
    mfSettlementDays: number;
    /** working days from selling shares to money in the bank */
    stockSettlementDays: number;
    /** days for a foreign-currency balance to be converted and credited */
    foreignCashDays: number;
    /** exit load on a fund sold within the long-term holding period (0.01 = 1%) */
    exitLoadPct: number;
    /** share of the value assumed to be gain when the cost is not recorded */
    assumedGainShare: number;
    /** days to sell a property and receive the money */
    propertySaleDays: number;
    /** brokerage, legal and other costs of selling a property (0.02 = 2%) */
    propertyCostPct: number;
    /** days to collect money lent out */
    receivableDays: number;
    /** deadlines shown as separate plans: 0 = today */
    scenarioDays: number[];
  };
  harvest: {
    /** smallest sale worth suggesting */
    minSellAmount: number;
    /** extra months beyond the long-term holding period before a position counts as long-term */
    holdingMarginMonths: number;
    /** leave out funds with an active SIP (their recent units may still be short-term) */
    skipActiveSip: boolean;
    /** assume an NRI: the fund house withholds tax on redemption */
    nri: boolean;
    /** exit load charged on units sold inside the window, as a fraction, and the window in days from each purchase (0 = none) */
    exitLoadPct: number;
    exitLoadDays: number;
    /** securities transaction tax on selling equity fund units, and stamp duty on buying them, as fractions */
    sttPct: number;
    stampDutyPct: number;
    /** days kept clear before 31 March: an order after the cut-off or on a holiday is priced on the next working day */
    orderBufferDays: number;
    /** working days after a sale before buying the fund again: the proceeds reach the bank first */
    buyBackDays: number;
    /** a purchase of the same fund this many days after a sale is a reinvestment of the proceeds, not new money (own money, XIRR) */
    reinvestDays: number;
    /** months after which units of an international, gold or fund-of-funds fund are long-term (they have no tax-free allowance) */
    otherLongMonths: number;
  };
  /** what the AI costs: the prices it is charged at, to turn the logged tokens into money */
  ai: {
    /** rupees per US dollar, to show the cost in rupees as well */
    usdInr: number;
    /** one line per model: "model = input / output / cache read / cache write", in dollars per million tokens (see core ai-cost) */
    prices: string[];
  };
  /** what Home compares and flags */
  home: {
    /** the "this month" change on Home compares with the value this many days ago */
    changeDays: number;
    /** Coming up on Home looks this many days ahead */
    upcomingDays: number;
    /** Home flags a bank that holds more than this share of the money kept in banks (0.4 = 40%) */
    bankShareWatch: number;
  };
  /** what the daily summary e-mail shows */
  digest: {
    /** a goal whose projection beats its cost by more than this share is "ahead" rather than "on track" (0.1 = 10%) */
    aheadMargin: number;
    /** the most items listed under "Needs you" */
    needsYouMax: number;
    /** the most movers and maturities listed under "What changed" */
    changesMax: number;
    /** possible market paths run for the retirement success chance in the e-mail; 0 leaves the chance out */
    monteCarloRuns: number;
    /** a bank statement line to answer that is this many days old or newer is listed one by one (older ones only counted) */
    newLinesDays: number;
    /** the most such lines listed */
    newLinesMax: number;
    /** the two "Earned, last N days" figures under Today's change (a week and a month) */
    weekDays: number;
    monthDays: number;
  };
  /** how the mutual-fund statistics and graphs are cut */
  funds: {
    /** the date from which the transactions of every fund should be on file (ISO date): a person whose earliest transaction is later is asked for an earlier statement */
    historyFrom: string;
    /** the units a ledger may be out by (rounding on a statement) before it counts as not adding up */
    unitTolerance: number;
    /** the rupees a ledger may be out by before the money does not count as adding up */
    moneyTolerance: number;
    /** an annual figure (CAGR, XIRR over time) is shown only after money has been invested this many months */
    annualiseAfterMonths: number;
    /** a fund's NAV older than this many days is flagged as stale (NAVs are published on business days) */
    navStaleDays: number;
    /** how many of the largest funds make up "concentration" */
    concentrationTop: number;
    /** months shown in the SIP calendar */
    calendarMonths: number;
    /** months shown in the monthly-contribution bars */
    contributionMonths: number;
    /** allocation graphs show this many slices and fold the rest into "Other" */
    maxSlices: number;
    /** a price older than this many days before a purchase is not used to estimate that purchase's units */
    navGapDays: number;
    /** a fund is flagged as lagging or leading when its return differs from the household's by more than this (0.05 = 5 points) */
    outlierPoints: number;
    /** the yearly return assumed to be free of risk (a short government bill), for the Sharpe and Sortino ratios */
    riskFreeRate: number;
    /** months of returns behind volatility, Sharpe and Sortino, and the fewest that make them worth showing */
    riskMonths: number;
    riskMinMonths: number;
    /** holding windows, in years, for rolling returns, and the fewest windows worth summarising */
    rollingYears: number[];
    rollingMinWindows: number;
    /**
     * The AMFI scheme code of the index fund or ETF the whole portfolio is compared with on Investments > Performance ('' = none).
     * Nifty Midcap 150 by default (most of the money is in mid and small cap funds). It replaced `benchmarkCode` (the Nifty 50 fund),
     * which an older saved configuration still carries and which is no longer read.
     */
    portfolioBenchmark: string;
    /** the horizons of "if you carry on like this", the highest yearly return it may assume and the band around it */
    projectionYears: number[];
    projectionCap: number;
    projectionSpread: number;
    /** the ages, in months, where the "how old are the units" buckets end */
    ageBucketsMonths: number[];
    /** transaction lines shown before "Show more", the next instalments listed, and the funds named as movers */
    ledgerPageSize: number;
    upcomingSips: number;
    moversShown: number;
    /** weeks of weekly profit and loss kept, buckets shown in the profit and loss chart, and funds in a fund-against-fund comparison */
    weeksShown: number;
    plRows: number;
    compareFunds: number;
    /** Investments > Value by period: how many periods "recent" shows (the longer choice is twice this) */
    valuationPeriods: number;
    /** quarters follow the financial year (April to June is Q1); off: calendar quarters (January to March is Q1) */
    financialQuarters: boolean;
    /** Investments > Match funds: how many schemes are listed for a fund, and how many a name search returns */
    matchChoices: number;
    matchSearchResults: number;
    /** Home's note "fund profit are approximate until you import your fund statements" shows while more funds than this have no transaction ledger (0 = any) */
    noLedgerNoteAbove: number;
    /** a fund with no ledger has its units rebuilt from its SIP plan; the plan's money in may differ from the amount invested by this share before it is adjusted (0.02 = 2%) */
    planTolerance: number;
    /**
     * a credit from a fund house or clearing house that no fund statement has yet is recorded as an estimated sale of the fund it fits,
     * when it is no older than this many days (0 = never); the next fund statement replaces the estimate with the exact sale
     */
    bankSaleDays: number;
    /** such a credit this share or more of everything the fund held is taken as every unit sold (the rest is exit load and tax withheld) */
    bankSaleFullShare: number;
    /**
     * a fund sale on a statement no older than this many days with no bank credit for it yet is listed as money on its way (0 = never)
     */
    saleMoneyDays: number;
    /** days past the expected day (the settlement days after the sale) before money on its way is called late */
    saleMoneyGraceDays: number;
    /** the smallest share of a sale its bank credit can be (the rest is tax withheld and charges) */
    saleMoneyMinShare: number;
    /** matching a fund to a scheme: an official price this close (a share) to the price a unit of its recorded value is the same */
    matchPriceTolerance: number;
    /** and the official prices of this many days up to the recorded value are compared */
    matchPriceDays: number;
    /** where each fund is held, one rule a line: "words in the fund's name = platform"; "* = platform" for every other fund */
    platformRules: string[];
    /**
     * each fund's own benchmark, one rule a line: "words in the fund's name = index name = scheme code of an index fund or ETF that
     * tracks it" ("code*0.5 + code*0.5" for a mix); "kind:<kind> = …" for a kind of fund; "* = …" for every other fund
     */
    benchmarks: string[];
  };
  /** the Google Sheet sync: which month the sheet is for, where its register sits and how the safety copy is named */
  sheetSync: {
    /** the time zone in which "this month" is decided (an IANA name such as Asia/Singapore) */
    timeZone: string;
    /** the first and last row of the register in a month tab (the plans block sits below it); the sync looks for the real end and uses this only when it cannot find it */
    firstRow: number;
    lastRow: number;
    /** added to a month tab's name for the hidden safety copy made before its data is replaced */
    backupSuffix: string;
  };
  /** reading the fund statements that CAMS, KFintech, NSDL and CDSL e-mail you, from your whole Gmail, with no AI */
  statementMail: {
    /** the daily scan is on */
    enabled: boolean;
    /** who the statements may come from: a domain (camsonline.com, which also covers its sub-domains) or one full address, one per entry */
    senders: string[];
    /** the first scan looks back this many days, so last year's statements are picked up */
    firstDays: number;
    /** every later scan looks back this many days (messages already read are skipped, so overlap is harmless) */
    regularDays: number;
    /** a PDF larger than this many megabytes is not downloaded */
    maxMb: number;
    /** at most this many statements are imported in one scan; the rest wait for the next one */
    maxPerRun: number;
    /** the scheduled job does not scan again within this many hours (pressing Scan now overrides it) */
    minGapHours: number;
    /** a requested full statement that has not arrived after this many days is flagged and leaves a task */
    requestWaitDays: number;
    /** an account in use that sends no alert, e-statement or balance for this many days is flagged */
    silentDays: number;
    /** the balances of the last this many days are checked for movements no alert reported */
    gapDays: number;
  };
}

export const DEFAULT_CONFIG: AppConfig = {
  deposits: {
    insuranceLimit: 500_000,
    maturityAlertDays: [7, 15, 30, 60, 90],
    hideMaturedAfterDays: 60,
  },
  reminders: { policyDays: 45, taskDays: 7, maturitySoonDays: 30, harvestMonth: 3, harvestDay: 15 },
  estimates: {
    freshnessDays: 35,
    savingsRate: 0.03,
    interestTdsRate: 0,
    includeSip: true,
    sipMinInstalments: 3,
    historyStartsAfterDays: 62,
    historyJumpFactor: 50,
    historyJumpFloor: 100_000,
    historyTieRatio: 3,
    observedRateGap: 0.02,
    assumedGrowthProperty: 0,
    assumedGrowthRetirement: 0,
    assumedGrowthOther: 0,
    reconcileTolerance: 0.01,
    savingsSlabIncremental: false,
    savingsCreditMonths: 3,
    unexplainedTolerance: 500,
    transferPairDays: 5,
  },
  capital: {
    openingDate: '',
    reviewMinimum: 25_000,
    reviewMinimumPct: 0.0025,
    abroadIsIncome: true,
    abroadRiseIsSalary: true,
    spreadAbroadGaps: true,
    reviewPairMonths: 2,
    ownershipFrom: '',
    countProperty: false,
  },
  statements: {
    rentWords: [],
    remittanceWords: [
      'inward remittance',
      'inward remit',
      'foreign inward',
      'fira',
      'swift',
      'irm',
      'wise',
      'remitly',
      'instarem',
      'western union',
      'singapore',
      'sgd',
    ],
    reviewAbove: 10_000,
    dueDays: 10,
    autoTagUpTo: 500_000,
    autoTagWordUpTo: 50_000,
    askLarge: false,
    fundMatchDays: 5,
    trailRecentFirst: true,
    trailSmallest: 1_000,
    trailDepth: 40,
    trailSteps: 300,
  },
  setup: { off: [] },
  reports: { saved: [] },
  goalSips: {},
  sipDays: {},
  goalHistory: {},
  goalPayouts: {},
  goalPriority: {},
  goalBudget: 0,
  goals: {
    returnLong: 0.1,
    returnMid: 0.08,
    returnShort: 0.065,
    sipStepUp: 0,
    scenarioSpread: 0.02,
    reliableMonths: 36,
    recordMaxWeight: 0.5,
    recordFullYears: 10,
    ownMaxWeight: 0.2,
    ownFullMonths: 60,
    minExpected: 0,
    maxExpected: 0.15,
    capExpected: false,
    volMonths: 60,
    glideOn: true,
    glideYears: 5,
    glideEndShare: 0.2,
    taxAtDate: false,
    suitShortYears: 3,
    suitVolatileYears: 7,
    suitCautiousYears: 10,
    chanceAlert: 0.5,
    glideTolerance: 0.1,
    stepUpMonth: 4,
    historyMonths: 60,
    maturityDays: 90,
    ideaAlertDays: 30,
    ideaMinAmount: 25_000,
    simRuns: 1000,
    simMinMonths: 24,
    nearShare: 0.9,
    onTrackChance: 0.7,
    closeChance: 0.35,
  },
  growth: { years: 20, goodMargin: 0.03, steps: [0.01, 0.02] },
  inbox: { trustedForwarders: [], forwardUtcOffsetHours: 8, findBankMailAnywhere: true },
  rates: {
    staleDays: 45,
    syncDay: 30,
    minRateGap: 0.0025,
    minAnnualGain: 5000,
    nroTaxRate: 0.3,
    defaultTenureMonths: 12,
    fdLookaheadDays: 180,
    savingsBuffer: 100_000,
    maxTermMonths: 60,
    balancedTermMonths: 24,
    flexibleTermMonths: 12,
    ladderTermsMonths: [6, 12, 24, 36],
    maxBankShare: 0.4,
    safeBankShare: 0.25,
    liquidShare: 0.15,
    flexibleLiquidShare: 0.5,
    insuranceBuffer: 0.1,
    minPiece: 25_000,
    maxAmount: 10_000_000,
  },
  refunds: { incomeLimit: 400_000, otherIncome: 0 },
  incomeTax: {
    nriStcgTds: 0.2,
    nriLtcgTds: 0.125,
    nriOtherGainsTds: 0.3,
    residentInterestTds: 0.1,
    residentInterestTdsFloor: 50_000,
    advanceTaxFloor: 10_000,
    years: {},
    people: {},
    // India–Singapore: Article 11(2)(b), 15% of the gross interest; Article 13(5), gains on property other than shares and land
    // are taxed only where the seller lives (fund units are not shares: Mumbai tribunal, 2025; not settled by a higher court)
    treaties: { SG: { name: 'Singapore', interestRate: 0.15, fundGainsAbroad: true } },
  },
  liquidity: {
    order: [
      'cash',
      'fd_maturing',
      'fd_recent',
      'mf',
      'fd_break',
      'stock',
      'receivable',
      'property',
    ],
    mode: 'cheapest',
    keepInBank: 10_000,
    fdPenaltyPoints: 0.01,
    fdPartialBreak: false,
    recentFdDays: 90,
    fdBreakDays: 1,
    mfSettlementDays: 3,
    stockSettlementDays: 2,
    foreignCashDays: 2,
    exitLoadPct: 0.01,
    assumedGainShare: 0.3,
    propertySaleDays: 120,
    propertyCostPct: 0.02,
    receivableDays: 30,
    scenarioDays: [0, 3, 14, 45, 120],
  },
  harvest: {
    minSellAmount: 1000,
    holdingMarginMonths: 1,
    skipActiveSip: true,
    nri: true,
    exitLoadPct: 0.01,
    exitLoadDays: 365,
    sttPct: 0.00001,
    stampDutyPct: 0.00005,
    orderBufferDays: 6,
    buyBackDays: 2,
    reinvestDays: 10,
    otherLongMonths: 24,
  },
  ai: {
    usdInr: 88,
    prices: [
      // Claude Haiku 5.5 (the default reader), for prompts up to 100,000 tokens; the cache prices are the usual tenth and quarter-more
      'claude-haiku-5-5 = 0.10 / 0.50 / 0.01 / 0.125',
      // OpenRouter's free models cost nothing
      '*:free = 0 / 0 / 0 / 0',
    ],
  },
  home: { changeDays: 30, upcomingDays: 120, bankShareWatch: 0.4 },
  digest: {
    aheadMargin: 0.1,
    needsYouMax: 5,
    changesMax: 3,
    monteCarloRuns: 2000,
    newLinesDays: 7,
    newLinesMax: 5,
    weekDays: 7,
    monthDays: 30,
  },
  funds: {
    historyFrom: '2021-01-01',
    unitTolerance: 0.001,
    moneyTolerance: 1,
    annualiseAfterMonths: 12,
    navStaleDays: 4,
    concentrationTop: 3,
    calendarMonths: 24,
    contributionMonths: 24,
    maxSlices: 7,
    navGapDays: 10,
    outlierPoints: 0.05,
    riskFreeRate: 0.06,
    riskMonths: 36,
    riskMinMonths: 24,
    rollingYears: [1, 3],
    rollingMinWindows: 12,
    portfolioBenchmark: '146271',
    projectionYears: [1, 3, 5, 10],
    projectionCap: 0.2,
    projectionSpread: 0.03,
    ageBucketsMonths: [3, 12, 36],
    ledgerPageSize: 100,
    upcomingSips: 5,
    moversShown: 3,
    weeksShown: 26,
    plRows: 24,
    compareFunds: 4,
    valuationPeriods: 12,
    financialQuarters: true,
    matchChoices: 3,
    matchSearchResults: 10,
    noLedgerNoteAbove: 0,
    planTolerance: 0.02,
    bankSaleDays: 60,
    bankSaleFullShare: 0.9,
    saleMoneyDays: 45,
    saleMoneyGraceDays: 5,
    saleMoneyMinShare: 0.7,
    matchPriceTolerance: 0.002,
    matchPriceDays: 7,
    platformRules: ['in hdfc = HDFC Securities', '* = Kuvera'],
    // each fund's official (tier-1) benchmark from its scheme documents, followed through an index fund or ETF that tracks it; where
    // no fund tracks an index (BSE 250 SmallCap, BSE 150 MidCap, the 50:50 hybrid index) the closest one stands in, as the name says
    benchmarks: [
      'nippon india small cap = Nifty Smallcap 250 TRI = 147623',
      'kotak small cap = Nifty Smallcap 250 TRI = 147623',
      'quant small cap = Nifty Smallcap 250 TRI = 147623',
      'hdfc small cap = BSE 250 SmallCap TRI (Nifty Smallcap 250 stands in) = 147623',
      'bandhan small cap = BSE 250 SmallCap TRI (Nifty Smallcap 250 stands in) = 147623',
      'edelweiss mid cap = Nifty Midcap 150 TRI = 146271',
      'motilal oswal midcap = Nifty Midcap 150 TRI = 146271',
      'quant mid cap = Nifty Midcap 150 TRI = 146271',
      'hdfc mid cap = Nifty Midcap 150 TRI = 146271',
      'mid cap opportunities = Nifty Midcap 150 TRI = 146271',
      'invesco india midcap = BSE 150 MidCap TRI (Nifty Midcap 150 stands in) = 146271',
      'parag parikh flexi cap = Nifty 500 TRI = 147625',
      'hdfc flexi cap = Nifty 500 TRI = 147625',
      'quant elss = Nifty 500 TRI = 147625',
      'axis large cap = BSE 100 TRI = 134014',
      'axis bluechip = BSE 100 TRI = 134014',
      'franklin build india = BSE India Infrastructure TRI = 153081',
      'hdfc balanced advantage = NIFTY 50 Hybrid Composite Debt 50:50 (Nifty 50 and 8-13 yr G-Sec, half each) = 120716*0.5 + 133307*0.5',
      'kind:small = Nifty Smallcap 250 TRI = 147623',
      'kind:mid = Nifty Midcap 150 TRI = 146271',
      'kind:flexi = Nifty 500 TRI = 147625',
      'kind:elss = Nifty 500 TRI = 147625',
      'kind:large = BSE 100 TRI = 134014',
      '* = Nifty 50 TRI = 120716',
    ],
  },
  sheetSync: {
    timeZone: 'Asia/Singapore',
    firstRow: 3,
    lastRow: 113,
    backupSuffix: ' - before sync',
  },
  statementMail: {
    enabled: true,
    // Where CAS e-mails come from (checked 27 Oct 2026, see packages/ingest/src/statement-mail.ts): CAMS donotreply@camsonline.com,
    // KFintech samfS@kfintech.com, NSDL NSDL-CAS@nsdl.co.in, CDSL eCAS@cdslstatement.com; MF Central and the older Karvy and CDSL
    // domains are listed as well. A domain also covers its sub-domains. Edit the list in Settings.
    senders: [
      'camsonline.com',
      'kfintech.com',
      'karvy.com',
      'nsdl.co.in',
      'nsdl.com',
      'cdslstatement.com',
      'cdslindia.com',
      'mfcentral.com',
    ],
    firstDays: 400,
    regularDays: 35,
    maxMb: 15,
    maxPerRun: 40,
    minGapHours: 20,
    requestWaitDays: 2,
    silentDays: 100,
    gapDays: 120,
  },
};

/**
 * One allowed sender as written in Settings: a domain ("camsonline.com", "@camsonline.com" and "*.camsonline.com" all mean the
 * domain and its sub-domains) or one full address. Lower case; null when it is neither.
 */
export function cleanSender(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const x = raw.trim().toLowerCase().replace(/^\*\./, '').replace(/^@/, '');
  if (/^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x)) return x;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x)) return x;
  return null;
}

const num = (v: unknown, d: number, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : d;
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
/** A saved list of whole numbers in a range: duplicates dropped, sorted, at most `max` kept; the default when nothing valid is saved. */
const ints = (v: unknown, d: number[], lo: number, hi: number, max: number): number[] => {
  const list = Array.isArray(v)
    ? [
        ...new Set(
          v.filter(
            (x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= lo && x <= hi,
          ),
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, max)
    : [];
  return list.length > 0 ? list : d;
};
/** An IANA time zone name this runtime knows (Asia/Singapore), or the default. */
const zone = (v: unknown, d: string): string => {
  if (typeof v !== 'string' || v.length > 64) return d;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: v });
    return v;
  } catch {
    return d;
  }
};
/** The safety copy's suffix: short, plain characters only (a tab name cannot hold every character). */
const tabSuffix = (v: unknown, d: string): string =>
  typeof v === 'string' && /^[A-Za-z0-9 ._()-]{3,40}$/.test(v) ? v : d;
/** A real calendar date written 2021-01-01, or the default. */
const isoDate = (v: unknown, d: string): string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return d;
  const t = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v ? v : d;
};
/** A list of words or short phrases (lower case, trimmed, no repeats); a missing list keeps the default, an empty one stays empty. */
const words = (v: unknown, d: string[]): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v
            .map((x) => String(x).trim().toLowerCase().replace(/\s+/g, ' '))
            .filter((x) => x.length >= 2 && x.length <= 60),
        ),
      ].slice(0, 60)
    : d;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Reads the saved JSON defensively: anything missing or out of range falls back to the default. */
/**
 * An order saved before "recently added deposits" existed has no place for them, which would mean they are never used.
 * They take the place right after deposits that mature in time (or just before early breaks), so nothing changes silently.
 */
function withRecentDeposits(order: LiquidityKind[]): LiquidityKind[] {
  if (order.includes('fd_recent') || !order.includes('fd_break')) return order;
  const out = [...order];
  const at = out.includes('fd_maturing') ? out.indexOf('fd_maturing') + 1 : out.indexOf('fd_break');
  out.splice(at, 0, 'fd_recent');
  return out;
}

export interface SavedReport {
  id: string;
  name: string;
  /** the report's address parameters (template, period, filters): what it reruns with */
  params: Record<string, string>;
  favourite: boolean;
  savedAt: string;
}

const SAVED_PARAM = /^(t|period|from|to|p|cls|bank|cur|amc|plan|opt|kind|min|max|q|g|cmp)$/;
/** Saved reports as stored: unknown keys and over-long values dropped, at most 50, favourites first. */
export function savedReportsFrom(raw: unknown): SavedReport[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedReport[] = [];
  const ids = new Set<string>();
  for (const x of raw) {
    const o = obj(x);
    const id = String(o.id ?? '');
    const name = String(o.name ?? '')
      .trim()
      .slice(0, 80);
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !name || ids.has(id)) continue;
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj(o.params)))
      if (SAVED_PARAM.test(k) && (typeof v === 'string' || typeof v === 'number'))
        params[k] = String(v).slice(0, 80);
    if (!params.t) continue;
    ids.add(id);
    out.push({
      id,
      name,
      params,
      favourite: o.favourite === true,
      savedAt: typeof o.savedAt === 'string' ? o.savedAt.slice(0, 30) : '',
    });
  }
  return out
    .slice(0, 50)
    .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name));
}

const ID = /^[0-9a-f-]{36}$/i;

/** The SIP split saved on funds: only ids and rupee amounts (0 to ₹1 crore a month); anything else is left out. */
export function goalSipsFrom(raw: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [asset, split] of Object.entries(raw as Record<string, unknown>)) {
    if (!ID.test(asset) || !split || typeof split !== 'object' || Array.isArray(split)) continue;
    const goals: Record<string, number> = {};
    for (const [goal, v] of Object.entries(split as Record<string, unknown>)) {
      const n = typeof v === 'number' ? v : Number(v);
      if (ID.test(goal) && Number.isFinite(n) && n >= 0 && n <= 1e7)
        goals[goal] = Math.round(n * 100) / 100;
    }
    if (Object.keys(goals).length) out[asset] = goals;
  }
  return out;
}

/** The SIP dates saved on funds: fund ids and whole days 1 to 31; anything else is left out. */
/** Saved payout years per goal, checked: whole years from 2 to 30 (1 is the default and is not kept). */
export function goalPayoutsFrom(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>))
    if (typeof v === 'number' && Number.isInteger(v) && v >= 2 && v <= 30) out[id] = v;
  return out;
}

/** Saved goal priorities, checked. */
export function goalPriorityFrom(raw: unknown): Record<string, 'essential' | 'important' | 'nice'> {
  const out: Record<string, 'essential' | 'important' | 'nice'> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>))
    if (v === 'essential' || v === 'important' || v === 'nice') out[id] = v;
  return out;
}

export function sipDaysFrom(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [asset, v] of Object.entries(raw as Record<string, unknown>)) {
    const n = typeof v === 'number' ? v : Number(v);
    if (ID.test(asset) && Number.isInteger(n) && n >= 1 && n <= 31) out[asset] = n;
  }
  return out;
}

export function configFromJson(raw: unknown): AppConfig {
  const d = DEFAULT_CONFIG;
  const r = obj(raw);
  const dep = obj(r.deposits);
  const rem = obj(r.reminders);
  const est = obj(r.estimates);
  const har = obj(r.harvest);
  const rat = obj(r.rates);
  const liq = obj(r.liquidity);
  const ref = obj(r.refunds);
  const itx = obj(r.incomeTax);
  const fun = obj(r.funds);
  const hom = obj(r.home);
  const dig = obj(r.digest);
  const aiSec = obj(r.ai);
  const sheet = obj(r.sheetSync);
  const stm = obj(r.statementMail);
  const days = Array.isArray(dep.maturityAlertDays)
    ? [
        ...new Set(
          dep.maturityAlertDays.filter(
            (x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 365,
          ),
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, 8)
    : [];
  return {
    deposits: {
      insuranceLimit: num(dep.insuranceLimit, d.deposits.insuranceLimit, 1, 1e9),
      maturityAlertDays: days.length > 0 ? days : d.deposits.maturityAlertDays,
      hideMaturedAfterDays: Math.round(
        num(dep.hideMaturedAfterDays, d.deposits.hideMaturedAfterDays, 1, 3650),
      ),
    },
    reminders: {
      policyDays: num(rem.policyDays, d.reminders.policyDays, 0, 365),
      taskDays: num(rem.taskDays, d.reminders.taskDays, 0, 365),
      maturitySoonDays: Math.round(num(rem.maturitySoonDays, d.reminders.maturitySoonDays, 1, 365)),
      harvestMonth: Math.round(num(rem.harvestMonth, d.reminders.harvestMonth, 1, 12)),
      harvestDay: Math.round(num(rem.harvestDay, d.reminders.harvestDay, 1, 28)),
    },
    estimates: {
      freshnessDays: Math.round(num(est.freshnessDays, d.estimates.freshnessDays, 1, 365)),
      savingsRate: num(est.savingsRate, d.estimates.savingsRate, 0, 0.5),
      interestTdsRate: num(est.interestTdsRate, d.estimates.interestTdsRate, 0, 0.5),
      includeSip: bool(est.includeSip, d.estimates.includeSip),
      sipMinInstalments: Math.round(
        num(est.sipMinInstalments, d.estimates.sipMinInstalments, 2, 12),
      ),
      historyStartsAfterDays: Math.round(
        num(est.historyStartsAfterDays, d.estimates.historyStartsAfterDays, 0, 400),
      ),
      historyJumpFactor: num(est.historyJumpFactor, d.estimates.historyJumpFactor, 2, 10_000),
      historyJumpFloor: num(est.historyJumpFloor, d.estimates.historyJumpFloor, 0, 1_000_000_000),
      historyTieRatio: num(est.historyTieRatio, d.estimates.historyTieRatio, 1, 100),
      observedRateGap: num(est.observedRateGap, d.estimates.observedRateGap, 0, 0.5),
      assumedGrowthProperty: num(
        est.assumedGrowthProperty,
        d.estimates.assumedGrowthProperty,
        -0.2,
        0.5,
      ),
      assumedGrowthRetirement: num(
        est.assumedGrowthRetirement,
        d.estimates.assumedGrowthRetirement,
        -0.2,
        0.5,
      ),
      assumedGrowthOther: num(est.assumedGrowthOther, d.estimates.assumedGrowthOther, -0.2, 0.5),
      reconcileTolerance: num(est.reconcileTolerance, d.estimates.reconcileTolerance, 0, 1),
      savingsSlabIncremental: bool(est.savingsSlabIncremental, d.estimates.savingsSlabIncremental),
      savingsCreditMonths: [1, 3, 6, 12].includes(Number(est.savingsCreditMonths))
        ? Number(est.savingsCreditMonths)
        : d.estimates.savingsCreditMonths,
      unexplainedTolerance: num(est.unexplainedTolerance, d.estimates.unexplainedTolerance, 0, 1e7),
      transferPairDays: Math.round(num(est.transferPairDays, d.estimates.transferPairDays, 0, 31)),
    },
    capital: {
      openingDate: (() => {
        const v = obj(r.capital).openingDate;
        return v === '' || v === null || v === undefined ? '' : isoDate(v, d.capital.openingDate);
      })(),
      reviewMinimum: num(obj(r.capital).reviewMinimum, d.capital.reviewMinimum, 0, 1e9),
      reviewMinimumPct: num(obj(r.capital).reviewMinimumPct, d.capital.reviewMinimumPct, 0, 0.2),
      abroadIsIncome:
        typeof obj(r.capital).abroadIsIncome === 'boolean'
          ? (obj(r.capital).abroadIsIncome as boolean)
          : d.capital.abroadIsIncome,
      abroadRiseIsSalary:
        typeof obj(r.capital).abroadRiseIsSalary === 'boolean'
          ? (obj(r.capital).abroadRiseIsSalary as boolean)
          : d.capital.abroadRiseIsSalary,
      spreadAbroadGaps:
        typeof obj(r.capital).spreadAbroadGaps === 'boolean'
          ? (obj(r.capital).spreadAbroadGaps as boolean)
          : d.capital.spreadAbroadGaps,
      reviewPairMonths: Math.round(
        num(obj(r.capital).reviewPairMonths, d.capital.reviewPairMonths, 0, 12),
      ),
      ownershipFrom: (() => {
        const v = obj(r.capital).ownershipFrom;
        return v === '' || v === null || v === undefined ? '' : isoDate(v, d.capital.ownershipFrom);
      })(),
      countProperty:
        typeof obj(r.capital).countProperty === 'boolean'
          ? (obj(r.capital).countProperty as boolean)
          : d.capital.countProperty,
    },
    statements: {
      rentWords: words(obj(r.statements).rentWords, d.statements.rentWords),
      remittanceWords: words(obj(r.statements).remittanceWords, d.statements.remittanceWords),
      reviewAbove: num(obj(r.statements).reviewAbove, d.statements.reviewAbove, 0, 1e9),
      dueDays: num(obj(r.statements).dueDays, d.statements.dueDays, 0, 28),
      autoTagUpTo: num(obj(r.statements).autoTagUpTo, d.statements.autoTagUpTo, 0, 1e9),
      autoTagWordUpTo: num(obj(r.statements).autoTagWordUpTo, d.statements.autoTagWordUpTo, 0, 1e9),
      askLarge: bool(obj(r.statements).askLarge, d.statements.askLarge),
      fundMatchDays: Math.round(
        num(obj(r.statements).fundMatchDays, d.statements.fundMatchDays, 0, 31),
      ),
      trailRecentFirst: bool(obj(r.statements).trailRecentFirst, d.statements.trailRecentFirst),
      trailSmallest: num(obj(r.statements).trailSmallest, d.statements.trailSmallest, 0, 1e9),
      trailDepth: Math.round(num(obj(r.statements).trailDepth, d.statements.trailDepth, 1, 200)),
      trailSteps: Math.round(num(obj(r.statements).trailSteps, d.statements.trailSteps, 10, 2000)),
    },
    setup: {
      off: (() => {
        const raw = obj(r.setup).off;
        const list = Array.isArray(raw)
          ? raw.map((x) => String(x).trim()).filter((x) => /^[a-z0-9-]{1,40}$/.test(x))
          : [];
        return [...new Set(list)].slice(0, 50);
      })(),
    },
    reports: { saved: savedReportsFrom(obj(r.reports).saved) },
    goalSips: goalSipsFrom(r.goalSips),
    sipDays: sipDaysFrom(r.sipDays),
    goalHistory: goalHistoryFrom(r.goalHistory),
    goalPayouts: goalPayoutsFrom(r.goalPayouts),
    goalPriority: goalPriorityFrom(r.goalPriority),
    goalBudget: num(r.goalBudget, d.goalBudget, 0, 100_000_000),
    goals: {
      returnLong: num(obj(r.goals).returnLong, d.goals.returnLong, 0, 0.3),
      returnMid: num(obj(r.goals).returnMid, d.goals.returnMid, 0, 0.3),
      returnShort: num(obj(r.goals).returnShort, d.goals.returnShort, 0, 0.3),
      sipStepUp: num(obj(r.goals).sipStepUp, d.goals.sipStepUp, 0, 0.5),
      scenarioSpread: num(obj(r.goals).scenarioSpread, d.goals.scenarioSpread, 0, 0.1),
      reliableMonths: num(obj(r.goals).reliableMonths, d.goals.reliableMonths, 0, 240),
      recordMaxWeight: num(obj(r.goals).recordMaxWeight, d.goals.recordMaxWeight, 0, 1),
      recordFullYears: num(obj(r.goals).recordFullYears, d.goals.recordFullYears, 1, 30),
      ownMaxWeight: num(obj(r.goals).ownMaxWeight, d.goals.ownMaxWeight, 0, 1),
      ownFullMonths: num(obj(r.goals).ownFullMonths, d.goals.ownFullMonths, 1, 360),
      minExpected: num(obj(r.goals).minExpected, d.goals.minExpected, -0.2, 0.3),
      maxExpected: num(obj(r.goals).maxExpected, d.goals.maxExpected, 0, 0.5),
      capExpected: bool(obj(r.goals).capExpected, d.goals.capExpected),
      volMonths: num(obj(r.goals).volMonths, d.goals.volMonths, 12, 240),
      glideOn: bool(obj(r.goals).glideOn, d.goals.glideOn),
      glideYears: num(obj(r.goals).glideYears, d.goals.glideYears, 0, 20),
      glideEndShare: num(obj(r.goals).glideEndShare, d.goals.glideEndShare, 0, 1),
      taxAtDate: bool(obj(r.goals).taxAtDate, d.goals.taxAtDate),
      suitShortYears: num(obj(r.goals).suitShortYears, d.goals.suitShortYears, 0, 20),
      suitVolatileYears: num(obj(r.goals).suitVolatileYears, d.goals.suitVolatileYears, 0, 30),
      suitCautiousYears: num(obj(r.goals).suitCautiousYears, d.goals.suitCautiousYears, 1, 50),
      chanceAlert: num(obj(r.goals).chanceAlert, d.goals.chanceAlert, 0, 1),
      glideTolerance: num(obj(r.goals).glideTolerance, d.goals.glideTolerance, 0, 1),
      stepUpMonth: Math.round(num(obj(r.goals).stepUpMonth, d.goals.stepUpMonth, 1, 12)),
      historyMonths: Math.round(num(obj(r.goals).historyMonths, d.goals.historyMonths, 1, 240)),
      maturityDays: Math.round(num(obj(r.goals).maturityDays, d.goals.maturityDays, 0, 730)),
      ideaAlertDays: Math.round(num(obj(r.goals).ideaAlertDays, d.goals.ideaAlertDays, 0, 365)),
      ideaMinAmount: num(obj(r.goals).ideaMinAmount, d.goals.ideaMinAmount, 0, 100_000_000),
      simRuns: Math.round(num(obj(r.goals).simRuns, d.goals.simRuns, 0, 10_000)),
      simMinMonths: Math.round(num(obj(r.goals).simMinMonths, d.goals.simMinMonths, 6, 240)),
      nearShare: num(obj(r.goals).nearShare, d.goals.nearShare, 0.5, 1),
      onTrackChance: num(obj(r.goals).onTrackChance, d.goals.onTrackChance, 0.5, 1),
      closeChance: num(obj(r.goals).closeChance, d.goals.closeChance, 0, 0.5),
    },
    growth: (() => {
      const g = obj(r.growth);
      const steps = Array.isArray(g.steps)
        ? [
            ...new Set(
              g.steps.filter(
                (x): x is number =>
                  typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= 0.1,
              ),
            ),
          ]
            .sort((a, b) => a - b)
            .slice(0, 3)
        : [];
      return {
        years: Math.round(num(g.years, d.growth.years, 1, 50)),
        goodMargin: num(g.goodMargin, d.growth.goodMargin, 0, 0.2),
        steps: steps.length > 0 ? steps : d.growth.steps,
      };
    })(),
    inbox: {
      trustedForwarders: (() => {
        const raw = obj(r.inbox).trustedForwarders;
        const list = Array.isArray(raw)
          ? raw
              .map((x) => String(x).trim().toLowerCase())
              .filter((x) => /^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(x))
          : [];
        return [...new Set(list)].slice(0, 10);
      })(),
      // whole or half hours (India is 5.5)
      forwardUtcOffsetHours:
        Math.round(
          num(obj(r.inbox).forwardUtcOffsetHours, d.inbox.forwardUtcOffsetHours, -12, 14) * 4,
        ) / 4,
      findBankMailAnywhere: bool(obj(r.inbox).findBankMailAnywhere, d.inbox.findBankMailAnywhere),
    },
    rates: {
      staleDays: Math.round(num(rat.staleDays, d.rates.staleDays, 1, 365)),
      syncDay: Math.round(num(rat.syncDay, d.rates.syncDay, 1, 31)),
      minRateGap: num(rat.minRateGap, d.rates.minRateGap, 0, 0.1),
      minAnnualGain: num(rat.minAnnualGain, d.rates.minAnnualGain, 0, 1e9),
      nroTaxRate: num(rat.nroTaxRate, d.rates.nroTaxRate, 0, 0.6),
      defaultTenureMonths: Math.round(
        num(rat.defaultTenureMonths, d.rates.defaultTenureMonths, 1, 120),
      ),
      fdLookaheadDays: Math.round(num(rat.fdLookaheadDays, d.rates.fdLookaheadDays, 1, 730)),
      savingsBuffer: num(rat.savingsBuffer, d.rates.savingsBuffer, 0, 1e9),
      maxTermMonths: Math.round(num(rat.maxTermMonths, d.rates.maxTermMonths, 1, 120)),
      balancedTermMonths: Math.round(
        num(rat.balancedTermMonths, d.rates.balancedTermMonths, 1, 120),
      ),
      flexibleTermMonths: Math.round(
        num(rat.flexibleTermMonths, d.rates.flexibleTermMonths, 1, 120),
      ),
      ladderTermsMonths: (() => {
        const t = Array.isArray(rat.ladderTermsMonths)
          ? (rat.ladderTermsMonths as unknown[])
              .map(Number)
              .filter((x) => Number.isInteger(x) && x >= 1 && x <= 120)
          : [];
        return t.length > 0 ? [...new Set(t)].sort((a, b) => a - b) : d.rates.ladderTermsMonths;
      })(),
      maxBankShare: num(rat.maxBankShare, d.rates.maxBankShare, 0.05, 1),
      safeBankShare: num(rat.safeBankShare, d.rates.safeBankShare, 0.05, 1),
      liquidShare: num(rat.liquidShare, d.rates.liquidShare, 0, 1),
      flexibleLiquidShare: num(rat.flexibleLiquidShare, d.rates.flexibleLiquidShare, 0, 1),
      insuranceBuffer: num(rat.insuranceBuffer, d.rates.insuranceBuffer, 0, 0.5),
      minPiece: num(rat.minPiece, d.rates.minPiece, 0, 1e9),
      maxAmount: num(rat.maxAmount, d.rates.maxAmount, 100_000, 1e11),
    },
    refunds: {
      incomeLimit: num(ref.incomeLimit, d.refunds.incomeLimit, 0, 1e9),
      otherIncome: num(ref.otherIncome, d.refunds.otherIncome, 0, 1e9),
    },
    incomeTax: {
      nriStcgTds: num(itx.nriStcgTds, d.incomeTax.nriStcgTds, 0, 0.6),
      nriLtcgTds: num(itx.nriLtcgTds, d.incomeTax.nriLtcgTds, 0, 0.6),
      nriOtherGainsTds: num(itx.nriOtherGainsTds, d.incomeTax.nriOtherGainsTds, 0, 0.6),
      residentInterestTds: num(itx.residentInterestTds, d.incomeTax.residentInterestTds, 0, 0.6),
      residentInterestTdsFloor: num(
        itx.residentInterestTdsFloor,
        d.incomeTax.residentInterestTdsFloor,
        0,
        1e9,
      ),
      advanceTaxFloor: num(itx.advanceTaxFloor, d.incomeTax.advanceTaxFloor, 0, 1e9),
      years: incomeYearsFrom(itx.years),
      people: peopleTaxFrom(itx.people),
      treaties: treatiesFrom(itx.treaties, d.incomeTax.treaties),
    },
    liquidity: {
      order: Array.isArray(liq.order)
        ? withRecentDeposits([
            ...new Set(
              liq.order.filter((k): k is LiquidityKind =>
                (LIQUIDITY_KINDS as readonly unknown[]).includes(k),
              ),
            ),
          ])
        : d.liquidity.order,
      mode:
        liq.mode === 'cheapest' || liq.mode === 'fastest' || liq.mode === 'order'
          ? liq.mode
          : d.liquidity.mode,
      keepInBank: num(liq.keepInBank, d.liquidity.keepInBank, 0, 1e9),
      fdPenaltyPoints: num(liq.fdPenaltyPoints, d.liquidity.fdPenaltyPoints, 0, 0.1),
      fdPartialBreak: bool(liq.fdPartialBreak, d.liquidity.fdPartialBreak),
      recentFdDays: Math.round(num(liq.recentFdDays, d.liquidity.recentFdDays, 0, 365)),
      fdBreakDays: Math.round(num(liq.fdBreakDays, d.liquidity.fdBreakDays, 0, 30)),
      mfSettlementDays: Math.round(num(liq.mfSettlementDays, d.liquidity.mfSettlementDays, 0, 30)),
      stockSettlementDays: Math.round(
        num(liq.stockSettlementDays, d.liquidity.stockSettlementDays, 0, 30),
      ),
      foreignCashDays: Math.round(num(liq.foreignCashDays, d.liquidity.foreignCashDays, 0, 30)),
      exitLoadPct: num(liq.exitLoadPct, d.liquidity.exitLoadPct, 0, 0.1),
      assumedGainShare: num(liq.assumedGainShare, d.liquidity.assumedGainShare, 0, 1),
      propertySaleDays: Math.round(
        num(liq.propertySaleDays, d.liquidity.propertySaleDays, 1, 1095),
      ),
      propertyCostPct: num(liq.propertyCostPct, d.liquidity.propertyCostPct, 0, 0.3),
      receivableDays: Math.round(num(liq.receivableDays, d.liquidity.receivableDays, 0, 730)),
      scenarioDays: Array.isArray(liq.scenarioDays)
        ? [
            ...new Set(
              liq.scenarioDays.filter(
                (x): x is number =>
                  typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 1095,
              ),
            ),
          ]
            .sort((a, b) => a - b)
            .slice(0, 8)
        : d.liquidity.scenarioDays,
    },
    harvest: {
      minSellAmount: num(har.minSellAmount, d.harvest.minSellAmount, 0, 1e9),
      holdingMarginMonths: Math.round(
        num(har.holdingMarginMonths, d.harvest.holdingMarginMonths, 0, 12),
      ),
      skipActiveSip: bool(har.skipActiveSip, d.harvest.skipActiveSip),
      nri: bool(har.nri, d.harvest.nri),
      exitLoadPct: num(har.exitLoadPct, d.harvest.exitLoadPct, 0, 0.1),
      exitLoadDays: Math.round(num(har.exitLoadDays, d.harvest.exitLoadDays, 0, 1095)),
      sttPct: num(har.sttPct, d.harvest.sttPct, 0, 0.01),
      stampDutyPct: num(har.stampDutyPct, d.harvest.stampDutyPct, 0, 0.01),
      orderBufferDays: Math.round(num(har.orderBufferDays, d.harvest.orderBufferDays, 0, 60)),
      buyBackDays: Math.round(num(har.buyBackDays, d.harvest.buyBackDays, 0, 15)),
      reinvestDays: Math.round(num(har.reinvestDays, d.harvest.reinvestDays, 1, 60)),
      otherLongMonths: Math.round(num(har.otherLongMonths, d.harvest.otherLongMonths, 1, 120)),
    },
    ai: {
      usdInr: num(aiSec.usdInr, d.ai.usdInr, 1, 1000),
      prices: (() => {
        const lines = Array.isArray(aiSec.prices)
          ? (aiSec.prices as unknown[])
              .filter((x): x is string => typeof x === 'string')
              .map((x) => x.trim())
              .filter((x) => x !== '' && !('error' in parsePriceLine(x)))
          : [];
        return lines.length > 0 ? lines.slice(0, 40) : d.ai.prices;
      })(),
    },
    home: {
      changeDays: Math.round(num(hom.changeDays, d.home.changeDays, 7, 365)),
      upcomingDays: Math.round(num(hom.upcomingDays, d.home.upcomingDays, 7, 730)),
      bankShareWatch: num(hom.bankShareWatch, d.home.bankShareWatch, 0.05, 1),
    },
    digest: {
      aheadMargin: num(dig.aheadMargin, d.digest.aheadMargin, 0, 1),
      needsYouMax: Math.round(num(dig.needsYouMax, d.digest.needsYouMax, 1, 10)),
      changesMax: Math.round(num(dig.changesMax, d.digest.changesMax, 1, 8)),
      monteCarloRuns: Math.round(num(dig.monteCarloRuns, d.digest.monteCarloRuns, 0, 5000)),
      newLinesDays: Math.round(num(dig.newLinesDays, d.digest.newLinesDays, 1, 60)),
      newLinesMax: Math.round(num(dig.newLinesMax, d.digest.newLinesMax, 0, 20)),
      weekDays: Math.round(num(dig.weekDays, d.digest.weekDays, 1, 31)),
      monthDays: Math.round(num(dig.monthDays, d.digest.monthDays, 1, 92)),
    },
    funds: {
      historyFrom: isoDate(fun.historyFrom, d.funds.historyFrom),
      unitTolerance: num(fun.unitTolerance, d.funds.unitTolerance, 0, 1),
      moneyTolerance: num(fun.moneyTolerance, d.funds.moneyTolerance, 0, 1000),
      navStaleDays: Math.round(num(fun.navStaleDays, d.funds.navStaleDays, 1, 60)),
      annualiseAfterMonths: Math.round(
        num(fun.annualiseAfterMonths, d.funds.annualiseAfterMonths, 1, 120),
      ),
      concentrationTop: Math.round(num(fun.concentrationTop, d.funds.concentrationTop, 1, 20)),
      calendarMonths: Math.round(num(fun.calendarMonths, d.funds.calendarMonths, 6, 60)),
      contributionMonths: Math.round(
        num(fun.contributionMonths, d.funds.contributionMonths, 6, 120),
      ),
      maxSlices: Math.round(num(fun.maxSlices, d.funds.maxSlices, 2, 7)),
      navGapDays: Math.round(num(fun.navGapDays, d.funds.navGapDays, 1, 60)),
      outlierPoints: num(fun.outlierPoints, d.funds.outlierPoints, 0, 1),
      riskFreeRate: num(fun.riskFreeRate, d.funds.riskFreeRate, 0, 0.3),
      riskMonths: Math.round(num(fun.riskMonths, d.funds.riskMonths, 6, 120)),
      riskMinMonths: Math.round(num(fun.riskMinMonths, d.funds.riskMinMonths, 6, 120)),
      rollingYears: ints(fun.rollingYears, d.funds.rollingYears, 1, 20, 4),
      rollingMinWindows: Math.round(num(fun.rollingMinWindows, d.funds.rollingMinWindows, 1, 600)),
      portfolioBenchmark: (() => {
        // saved from Settings as a whole number, or as text by older code
        const v =
          typeof fun.portfolioBenchmark === 'number' && Number.isInteger(fun.portfolioBenchmark)
            ? String(fun.portfolioBenchmark)
            : typeof fun.portfolioBenchmark === 'string'
              ? fun.portfolioBenchmark.trim()
              : null;
        return v !== null && /^\d{0,10}$/.test(v)
          ? v === '0'
            ? ''
            : v
          : d.funds.portfolioBenchmark;
      })(),
      projectionYears: ints(fun.projectionYears, d.funds.projectionYears, 1, 40, 6),
      projectionCap: num(fun.projectionCap, d.funds.projectionCap, 0, 0.4),
      projectionSpread: num(fun.projectionSpread, d.funds.projectionSpread, 0, 0.2),
      ageBucketsMonths: ints(fun.ageBucketsMonths, d.funds.ageBucketsMonths, 1, 600, 6),
      ledgerPageSize: Math.round(num(fun.ledgerPageSize, d.funds.ledgerPageSize, 10, 2000)),
      upcomingSips: Math.round(num(fun.upcomingSips, d.funds.upcomingSips, 1, 30)),
      moversShown: Math.round(num(fun.moversShown, d.funds.moversShown, 1, 10)),
      weeksShown: Math.round(num(fun.weeksShown, d.funds.weeksShown, 4, 104)),
      plRows: Math.round(num(fun.plRows, d.funds.plRows, 4, 120)),
      compareFunds: Math.round(num(fun.compareFunds, d.funds.compareFunds, 2, 8)),
      valuationPeriods: Math.round(num(fun.valuationPeriods, d.funds.valuationPeriods, 2, 60)),
      financialQuarters: bool(fun.financialQuarters, d.funds.financialQuarters),
      matchChoices: Math.round(num(fun.matchChoices, d.funds.matchChoices, 2, 6)),
      matchSearchResults: Math.round(
        num(fun.matchSearchResults, d.funds.matchSearchResults, 3, 30),
      ),
      noLedgerNoteAbove: Math.round(num(fun.noLedgerNoteAbove, d.funds.noLedgerNoteAbove, 0, 1000)),
      planTolerance: num(fun.planTolerance, d.funds.planTolerance, 0, 0.5),
      bankSaleDays: Math.round(num(fun.bankSaleDays, d.funds.bankSaleDays, 0, 366)),
      bankSaleFullShare: num(fun.bankSaleFullShare, d.funds.bankSaleFullShare, 0.5, 1),
      saleMoneyDays: Math.round(num(fun.saleMoneyDays, d.funds.saleMoneyDays, 0, 366)),
      saleMoneyGraceDays: Math.round(
        num(fun.saleMoneyGraceDays, d.funds.saleMoneyGraceDays, 0, 60),
      ),
      saleMoneyMinShare: num(fun.saleMoneyMinShare, d.funds.saleMoneyMinShare, 0.3, 1),
      matchPriceTolerance: num(fun.matchPriceTolerance, d.funds.matchPriceTolerance, 0, 0.05),
      matchPriceDays: Math.round(num(fun.matchPriceDays, d.funds.matchPriceDays, 1, 31)),
      platformRules: Array.isArray(fun.platformRules)
        ? (fun.platformRules as unknown[])
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim())
            .filter((x) => x !== '' && !('error' in parsePlatformRule(x)))
            .slice(0, 40)
        : d.funds.platformRules,
      benchmarks: Array.isArray(fun.benchmarks)
        ? (fun.benchmarks as unknown[])
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim())
            .filter((x) => x !== '' && !('error' in parseBenchmarkRule(x)))
            .slice(0, 80)
        : d.funds.benchmarks,
    },
    sheetSync: (() => {
      const first = Math.round(num(sheet.firstRow, d.sheetSync.firstRow, 1, 500));
      return {
        timeZone: zone(sheet.timeZone, d.sheetSync.timeZone),
        firstRow: first,
        lastRow: Math.max(first, Math.round(num(sheet.lastRow, d.sheetSync.lastRow, 1, 2000))),
        backupSuffix: tabSuffix(sheet.backupSuffix, d.sheetSync.backupSuffix),
      };
    })(),
    statementMail: {
      enabled: bool(stm.enabled, d.statementMail.enabled),
      senders: (() => {
        const list = Array.isArray(stm.senders)
          ? [
              ...new Set(
                (stm.senders as unknown[]).map(cleanSender).filter((x): x is string => !!x),
              ),
            ]
          : [];
        return list.length > 0 ? list.slice(0, 40) : d.statementMail.senders;
      })(),
      silentDays: Math.round(num(stm.silentDays, d.statementMail.silentDays, 7, 400)),
      gapDays: Math.round(num(stm.gapDays, d.statementMail.gapDays, 7, 400)),
      firstDays: Math.round(num(stm.firstDays, d.statementMail.firstDays, 1, 1500)),
      regularDays: Math.round(num(stm.regularDays, d.statementMail.regularDays, 1, 400)),
      maxMb: num(stm.maxMb, d.statementMail.maxMb, 1, 40),
      maxPerRun: Math.round(num(stm.maxPerRun, d.statementMail.maxPerRun, 1, 200)),
      minGapHours: Math.round(num(stm.minGapHours, d.statementMail.minGapHours, 1, 168)),
      requestWaitDays: Math.round(num(stm.requestWaitDays, d.statementMail.requestWaitDays, 1, 60)),
    },
  };
}

/** A row of the tax_rules table. */
export interface TaxRuleRow {
  fy: string;
  holding_months_long: number;
  stcg_rate: number;
  ltcg_rate: number;
  ltcg_exemption: number;
  cess: number;
  verified: boolean;
  source_note: string | null;
}

/** Rules from Settings replace the built-in rule for the same year; years only in Settings are added. */
export function mergeRules(rows: TaxRuleRow[], base: TaxRuleSet[] = RULES): TaxRuleSet[] {
  const byFy = new Map(base.map((r) => [r.fy, r]));
  // the slabs and limits are not in the table: a year typed in Settings keeps those of the same built-in year, or the latest before it
  const incomeFor = (fy: string) =>
    base.find((r) => r.fy === fy)?.income ??
    [...base].filter((r) => r.fy < fy && r.income).sort((a, b2) => b2.fy.localeCompare(a.fy))[0]
      ?.income ??
    base.find((r) => r.income)?.income;
  for (const row of rows) {
    const b = fyBoundsOf(row.fy);
    if (!b) continue;
    const income = incomeFor(row.fy);
    byFy.set(row.fy, {
      fy: row.fy,
      from: b.from,
      to: b.to,
      equity: {
        holdingMonthsLong: row.holding_months_long,
        stcgRate: Number(row.stcg_rate),
        ltcgRate: Number(row.ltcg_rate),
        ltcgExemption: Number(row.ltcg_exemption),
      },
      cess: Number(row.cess),
      ...(income ? { income } : {}),
      verification: row.verified ? 'primary' : 'unverified',
      sources: [],
      notes: row.source_note ? [row.source_note] : ['Entered in Settings.'],
    });
  }
  return [...byFy.values()].sort((a, b) => a.fy.localeCompare(b.fy));
}

// ------------------------------------------------------------------------------------------------
// Income tax: the year's slabs typed in Settings, and each person's own details
// ------------------------------------------------------------------------------------------------
/** The slabs and limits of one financial year as typed in Settings. They replace the built-in ones for that year. */
export interface IncomeYearOverride {
  newSlabs: Slab[];
  oldSlabs: Slab[];
  newRebateLimit: number;
  newRebateMax: number;
  oldRebateLimit: number;
  oldRebateMax: number;
  newSurcharge: SurchargeStep[];
  oldSurcharge: SurchargeStep[];
  gainsSurchargeCap: number;
  otherLongMonths: number;
  otherLongRate: number;
}

/** One person's details for one financial year. */
/** What a tax treaty changes for a non-resident who lives in that country. */
export interface TaxTreaty {
  name: string;
  /** the most India may tax interest at, on the gross amount, with no surcharge or cess on top */
  interestRate: number;
  /** the treaty's reading that gains on fund units are taxed only where the seller lives (a claim, never applied unasked) */
  fundGainsAbroad: boolean;
}

/** The treaties saved in Settings over the built-in ones: a rate typed in replaces the built-in one, country by country. */
export function treatiesFrom(
  raw: unknown,
  builtIn: Record<string, TaxTreaty>,
): Record<string, TaxTreaty> {
  const out: Record<string, TaxTreaty> = { ...builtIn };
  for (const [code, v] of Object.entries(obj(raw))) {
    if (!/^[A-Z]{2}$/.test(code)) continue;
    const o = obj(v);
    const base = builtIn[code];
    const name =
      typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 60) : base?.name;
    if (!name) continue;
    out[code] = {
      name,
      interestRate: num(o.interestRate, base?.interestRate ?? 0.15, 0, 0.6),
      fundGainsAbroad:
        typeof o.fundGainsAbroad === 'boolean'
          ? o.fundGainsAbroad
          : (base?.fundGainsAbroad ?? false),
    };
  }
  return out;
}

export interface PersonTaxSettings {
  /** the person's answer for this year: a non-resident or a resident; null = not answered (taken from People) */
  residency: 'nri' | 'resident' | null;
  /** the country the person lives in, when its treaty with India is used ('' = none) */
  treaty: string;
  /** the banks hold the tax residency certificate and the treaty form, so they deduct at the treaty rate */
  treatyTds: boolean;
  /** the person claims that gains on fund units are not taxed in India under the treaty */
  treatyGains: boolean;
  regime: 'new' | 'old';
  /** other taxable income in India in the year (rent, salary, dividends) */
  otherIncome: number;
  /** deductions claimed under the old regime */
  deductions: number;
  /** advance tax already paid for the year */
  advancePaid: number;
  /** tax deducted at source as Form 26AS shows it; null = estimate it from the usual rates */
  tdsActual: number | null;
  /** losses brought forward from earlier years */
  carryStcl: number;
  carryLtcl: number;
}

const slabsFrom = (raw: unknown): Slab[] | null => {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 12) return null;
  const out: Slab[] = [];
  for (const x of raw) {
    const o = obj(x);
    const rate = o.rate;
    const upTo = o.upTo;
    if (typeof rate !== 'number' || !(rate >= 0 && rate < 1)) return null;
    if (upTo !== null && !(typeof upTo === 'number' && upTo > 0 && upTo <= 1e12)) return null;
    out.push({ upTo: upTo as number | null, rate });
  }
  // rising limits, and only the last slab is open-ended
  for (let k = 0; k < out.length; k += 1) {
    const last = k === out.length - 1;
    if ((out[k]!.upTo === null) !== last) return null;
    if (k > 0 && !last && out[k]!.upTo! <= out[k - 1]!.upTo!) return null;
  }
  return out;
};

const stepsFrom = (raw: unknown): SurchargeStep[] | null => {
  if (!Array.isArray(raw) || raw.length > 12) return null;
  const out: SurchargeStep[] = [];
  for (const x of raw) {
    const o = obj(x);
    if (typeof o.above !== 'number' || !(o.above >= 0 && o.above <= 1e12)) return null;
    if (typeof o.rate !== 'number' || !(o.rate >= 0 && o.rate < 1)) return null;
    out.push({ above: o.above, rate: o.rate });
  }
  return out.sort((a, b) => a.above - b.above);
};

/** Saved yearly slabs, checked: a year whose slabs do not read is left out, so the built-in rule applies. */
export function incomeYearsFrom(raw: unknown): Record<string, IncomeYearOverride> {
  const out: Record<string, IncomeYearOverride> = {};
  for (const [fy, v] of Object.entries(obj(raw))) {
    if (!fyBoundsOf(fy)) continue;
    const o = obj(v);
    const newSlabs = slabsFrom(o.newSlabs);
    const oldSlabs = slabsFrom(o.oldSlabs);
    const newSurcharge = stepsFrom(o.newSurcharge);
    const oldSurcharge = stepsFrom(o.oldSurcharge);
    if (!newSlabs || !oldSlabs || !newSurcharge || !oldSurcharge) continue;
    out[fy] = {
      newSlabs,
      oldSlabs,
      newSurcharge,
      oldSurcharge,
      newRebateLimit: num(o.newRebateLimit, 0, 0, 1e12),
      newRebateMax: num(o.newRebateMax, 0, 0, 1e12),
      oldRebateLimit: num(o.oldRebateLimit, 0, 0, 1e12),
      oldRebateMax: num(o.oldRebateMax, 0, 0, 1e12),
      gainsSurchargeCap: num(o.gainsSurchargeCap, 0.15, 0, 1),
      otherLongMonths: Math.round(num(o.otherLongMonths, 24, 1, 120)),
      otherLongRate: num(o.otherLongRate, 0.125, 0, 1),
    };
  }
  return out;
}

/** Saved personal tax details, checked. */
export function peopleTaxFrom(raw: unknown): Record<string, PersonTaxSettings> {
  const out: Record<string, PersonTaxSettings> = {};
  for (const [key, v] of Object.entries(obj(raw))) {
    if (!/^\d{4}-\d{2}:[0-9a-zA-Z-]{1,64}$/.test(key)) continue;
    const o = obj(v);
    out[key] = {
      residency: o.residency === 'nri' || o.residency === 'resident' ? o.residency : null,
      treaty: typeof o.treaty === 'string' && /^[A-Z]{2}$/.test(o.treaty) ? o.treaty : '',
      treatyTds: o.treatyTds === true,
      treatyGains: o.treatyGains === true,
      regime: o.regime === 'old' ? 'old' : 'new',
      otherIncome: num(o.otherIncome, 0, 0, 1e12),
      deductions: num(o.deductions, 0, 0, 1e12),
      advancePaid: num(o.advancePaid, 0, 0, 1e12),
      tdsActual:
        typeof o.tdsActual === 'number' && o.tdsActual >= 0 && o.tdsActual <= 1e12
          ? o.tdsActual
          : null,
      carryStcl: num(o.carryStcl, 0, 0, 1e12),
      carryLtcl: num(o.carryLtcl, 0, 0, 1e12),
    };
  }
  return out;
}

/** A person's details as used for a year: `entered` = saved for this year; `residencyAsked` = residency answered for it. */
export type PersonTaxFor = PersonTaxSettings & { entered: boolean; residencyAsked: boolean };

/**
 * A person's details for a year. Without an entry for that year, the regime, other income, deductions, residency and treaty of
 * the latest earlier year are kept (they rarely change), while what was paid and the losses brought forward start at nothing.
 * `residencyAsked` says whether the person answered the residency question for this very year.
 */
export function personTaxFor(
  people: Record<string, PersonTaxSettings>,
  fy: string,
  ownerId: string,
  defaultOtherIncome = 0,
): PersonTaxFor {
  const exact = people[`${fy}:${ownerId}`];
  const earlier = Object.keys(people)
    .filter((k) => k.endsWith(`:${ownerId}`) && k.slice(0, 7) < fy)
    .sort()
    .pop();
  const base = earlier ? people[earlier]! : null;
  if (exact)
    return {
      ...exact,
      residency: exact.residency ?? base?.residency ?? null,
      entered: true,
      residencyAsked: exact.residency !== null,
    };
  return {
    residency: base?.residency ?? null,
    treaty: base?.treaty ?? '',
    treatyTds: base?.treatyTds ?? false,
    treatyGains: base?.treatyGains ?? false,
    regime: base?.regime ?? 'new',
    otherIncome: base?.otherIncome ?? defaultOtherIncome,
    deductions: base?.deductions ?? 0,
    advancePaid: 0,
    tdsActual: null,
    carryStcl: 0,
    carryLtcl: 0,
    entered: false,
    residencyAsked: false,
  };
}

/** The tax rules with the slabs typed in Settings put over the built-in ones, year by year. */
export function withIncomeYears(
  rules: TaxRuleSet[],
  years: Record<string, IncomeYearOverride>,
): TaxRuleSet[] {
  return rules.map((r) => {
    const o = years[r.fy];
    if (!o || !r.income) return r;
    return {
      ...r,
      income: {
        ...r.income,
        new: {
          ...r.income.new,
          slabs: o.newSlabs,
          rebateLimit: o.newRebateLimit,
          rebateMax: o.newRebateMax,
          surcharge: o.newSurcharge,
        },
        old: {
          ...r.income.old,
          slabs: o.oldSlabs,
          rebateLimit: o.oldRebateLimit,
          rebateMax: o.oldRebateMax,
          surcharge: o.oldSurcharge,
        },
        gainsSurchargeCap: o.gainsSurchargeCap,
        otherLong: { months: o.otherLongMonths, rate: o.otherLongRate },
      },
    };
  });
}

/** "4,00,000 0" or "above 30": one slab per line, the limit in rupees and the rate in per cent. */
export function parseSlabLines(text: string): Slab[] | { error: string } {
  const rows = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: Slab[] = [];
  for (const row of rows) {
    const m = /^(above|[\d,]+)\s*[:\s]\s*(\d+(?:\.\d+)?)\s*%?$/i.exec(row);
    if (!m) return { error: `"${row}" should read like "400000 5" or "above 30"` };
    out.push({
      upTo: /above/i.test(m[1]!) ? null : Number(m[1]!.replace(/,/g, '')),
      rate: Number(m[2]) / 100,
    });
  }
  return slabsFrom(out) ?? { error: 'limits must rise, and the last line starts with "above"' };
}

/** "5000000 10": above this income, this surcharge in per cent. An empty box means no surcharge. */
export function parseSurchargeLines(text: string): SurchargeStep[] | { error: string } {
  const rows = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: SurchargeStep[] = [];
  for (const row of rows) {
    const m = /^([\d,]+)\s*[:\s]\s*(\d+(?:\.\d+)?)\s*%?$/.exec(row);
    if (!m) return { error: `"${row}" should read like "5000000 10"` };
    out.push({ above: Number(m[1]!.replace(/,/g, '')), rate: Number(m[2]) / 100 });
  }
  return stepsFrom(out) ?? { error: 'check the surcharge lines' };
}

const pct = (r: number) => String(Math.round(r * 10000) / 100);
export const slabLines = (slabs: Slab[]) =>
  slabs.map((s) => `${s.upTo === null ? 'above' : s.upTo} ${pct(s.rate)}`).join('\n');
export const surchargeLines = (steps: SurchargeStep[]) =>
  steps.map((s) => `${s.above} ${pct(s.rate)}`).join('\n');
