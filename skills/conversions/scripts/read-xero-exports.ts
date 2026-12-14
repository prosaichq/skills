import { Decimal } from 'decimal.js';
import ExcelJS from 'exceljs';
import { fromBufferPromise } from 'yauzl';

const ZERO = new Decimal(0);
const PROFIT_AND_LOSS = new Set([
  'sales', 'revenue', 'other income', 'direct costs', 'cost of sales',
  'expense', 'expenses', 'overhead', 'depreciation',
]);
const REQUIRED_TEMPLATE_ROLES = [
  'ACCOUNTS_RECEIVABLE', 'GST', 'HISTORICAL_ADJUSTMENT', 'RETAINED_EARNINGS', 'ROUNDING',
];

export interface TrialBalanceRow {
  row: number;
  key: string;
  code: string;
  name: string;
  type: string;
  debit: string;
  credit: string;
  isBank: boolean;
  isFx: boolean;
}

interface TrialSummary {
  asAt: string;
  rows: TrialBalanceRow[];
  totals: { debit: string; credit: string };
  isBalanced: boolean;
  yearToDateResult: string;
}

export interface TrialBalance extends TrialSummary {
  hasProfitAndLoss: boolean;
  suggestedConversionDate: string;
  layout: 'split' | 'signed';
  signedConvention: 'credit-positive' | 'debit-positive' | null;
  bankRows: string[];
  fxRows: string[];
  fxRates: { date: string | null; currency: string; rate: string }[];
  reportCurrency: string | null;
  periods?: TrialSummary[];
}

export interface LedgerRow {
  code: string;
  name: string;
  type: string;
}

export interface SavedAccount {
  code: string;
  name: string;
  mappedCode?: string | null;
  systemRole?: string | null;
  reportGroupKey?: string | null;
  reportCategoryKey?: string | null;
  reportGroup?: { key: string } | null;
  reportCategory?: { key: string } | null;
}

export function text(value: unknown): string {
  return value == null ? '' : String(value).trim();
}

export function label(value: unknown): string {
  return text(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function money(value: unknown, context: string): Decimal {
  const raw = text(value).replace(/,/g, '');
  if (['', '-', '–'].includes(raw)) return ZERO;
  const amountText = raw.replace(/^\((.*)\)$/, '-$1');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(amountText)) {
    throw new Error(`${context}: invalid amount`);
  }
  const amount = new Decimal(amountText);
  if (!amount.isFinite() || amount.decimalPlaces() > 2) {
    throw new Error(`${context}: expected a finite amount to the cent`);
  }
  return amount.isZero() ? ZERO : amount;
}

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

export function day(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const raw = text(value).replace(/^as\s+(?:at|of)\s*:?\s*/i, '');
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const named = raw.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/i);
  let date: string | undefined;
  if (iso) date = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  if (slash) date = `${slash[3]}-${slash[2].padStart(2, '0')}-${slash[1].padStart(2, '0')}`;
  if (named) {
    const name = named[2].toLowerCase();
    const month = MONTHS.findIndex((entry) => entry === name || entry.slice(0, 3) === name) + 1;
    date = `${named[3]}-${String(month).padStart(2, '0')}-${named[1].padStart(2, '0')}`;
  }
  const parsed = date ? new Date(`${date}T00:00:00.000Z`) : new Date(NaN);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error(`Unrecognised date: "${raw}"`);
  }
  return date!;
}

function dateIfValid(value: unknown): string | null {
  try {
    return day(value);
  } catch {
    return null;
  }
}

export function offsetDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function sideAmounts(net: Decimal): [Decimal, Decimal] {
  return net.isNegative() ? [ZERO, net.negated()] : [net, ZERO];
}

function splitAmounts(debit: unknown, credit: unknown, context: string): [Decimal, Decimal] {
  const debitAmount = money(debit, context);
  const creditAmount = money(credit, context);
  if (debitAmount.isNegative() || creditAmount.isNegative()) {
    throw new Error(`${context}: split debit and credit amounts must be unsigned`);
  }
  return [debitAmount, creditAmount];
}

function sum(values: readonly Decimal[]): Decimal {
  return values.reduce((total, value) => total.plus(value), ZERO);
}

function summariseTrial(rows: TrialBalanceRow[], asAt: string): TrialSummary & { hasProfitAndLoss: boolean } {
  const totals = {
    debit: sum(rows.map((row) => money(row.debit, 'debit'))).toFixed(2),
    credit: sum(rows.map((row) => money(row.credit, 'credit'))).toFixed(2),
  };
  const profitRows = rows.filter((row) => PROFIT_AND_LOSS.has(row.type.toLowerCase()));
  const profit = sum(profitRows.map((row) => money(row.credit, 'credit').minus(money(row.debit, 'debit'))));
  return {
    asAt, rows, totals, isBalanced: totals.debit === totals.credit,
    hasProfitAndLoss: profitRows.length > 0, yearToDateResult: profit.toFixed(2),
  };
}

export function cellValue(cell: ExcelJS.Cell): unknown {
  const value = cell.value;
  if (value && typeof value === 'object' && 'result' in value) return value.result;
  if (value && typeof value === 'object' && 'richText' in value) return value.richText.map(({ text: part }) => part).join('');
  if (value && typeof value === 'object' && 'text' in value) return value.text;
  return value;
}

function accountCode(cell: ExcelJS.Cell, row: number): string {
  const value = cellValue(cell);
  if (typeof value === 'string' || value == null) return text(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    const format = cell.numFmt ?? '';
    return /^0+$/.test(format) ? String(value).padStart(format.length, '0') : String(value);
  }
  throw new Error(`Row ${row}: export account codes as text`);
}

const MAX_WORKBOOK_BYTES = 5 * 1024 * 1024;
const MAX_EXPANDED_WORKBOOK_BYTES = 24 * 1024 * 1024;
const MAX_WORKBOOK_ENTRIES = 128;
const MAX_WORKSHEET_ROWS = 25_000;
const MAX_WORKSHEET_COLUMNS = 128;

export interface WorkbookLimits {
  maxBytes?: number;
  maxExpandedBytes?: number;
  maxEntries?: number;
  maxRows?: number;
  maxColumns?: number;
}

async function validateWorkbookArchive(
  buffer: Buffer,
  limits: { maxExpandedBytes: number; maxEntries: number },
): Promise<void> {
  const zip = await fromBufferPromise(buffer, { strictFileNames: true });
  try {
    if (zip.entryCount > limits.maxEntries) throw new Error('Workbook has too many ZIP entries');
    let total = 0;
    const seen = new Set<string>();
    for await (const entry of zip.eachEntry()) {
      if (seen.has(entry.fileName)) throw new Error('Workbook has duplicate ZIP entries');
      seen.add(entry.fileName);
      total += entry.uncompressedSize;
      if (total > limits.maxExpandedBytes) throw new Error('Workbook exceeds the expanded size limit');
      // Drain each entry. The ZIP reader checks actual versus declared sizes
      // and stops if the decompression output exceeds the declared size.
      const stream = await zip.openReadStreamPromise(entry);
      for await (const _chunk of stream) {
        // Discard the validated bytes.
      }
    }
  } finally {
    zip.close();
  }
}

export async function workbookFromBytes(
  bytes: Uint8Array,
  limits: WorkbookLimits = {},
): Promise<ExcelJS.Workbook> {
  const maxBytes = limits.maxBytes ?? MAX_WORKBOOK_BYTES;
  const maxExpandedBytes = limits.maxExpandedBytes ?? MAX_EXPANDED_WORKBOOK_BYTES;
  const maxEntries = limits.maxEntries ?? MAX_WORKBOOK_ENTRIES;
  const maxRows = limits.maxRows ?? MAX_WORKSHEET_ROWS;
  const maxColumns = limits.maxColumns ?? MAX_WORKSHEET_COLUMNS;
  if (bytes.byteLength > maxBytes) {
    throw new Error(`Workbook exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB file size limit`);
  }
  const buffer = Buffer.from(bytes);
  await validateWorkbookArchive(buffer, { maxExpandedBytes, maxEntries });
  const workbook = new ExcelJS.Workbook();
  const options = {
    ignoreNodes: [
      'mergeCells', 'hyperlinks', 'drawing', 'conditionalFormatting', 'dataValidations', 'tableParts',
    ],
    maxRows,
    maxCols: maxColumns,
  };
  await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer, options);
  if (workbook.worksheets.some((sheet) =>
    sheet.rowCount > maxRows || sheet.columnCount > maxColumns,
  )) {
    throw new Error('Workbook has too many rows or columns');
  }
  return workbook;
}

export async function parseTrialBalance(
  bytes: Uint8Array,
  options: { creditPositive?: boolean } = {},
): Promise<TrialBalance> {
  const { creditPositive = false } = options;
  const workbook = await workbookFromBytes(bytes);
  const matchingSheets = workbook.worksheets.filter((sheet) => label(sheet.name) === 'trialbalance');
  const sheets = !matchingSheets.length && workbook.worksheets.length === 1 ? workbook.worksheets : matchingSheets;
  if (sheets.length !== 1) throw new Error('Supply a workbook with one Trial Balance sheet');
  const [sheet] = sheets;
  let asAt: string | undefined;
  let headerRow = 0;
  let rawHeaders: unknown[] = [];
  let headers: string[] = [];
  for (let index = 1; index <= sheet.rowCount; index++) {
    const current = sheet.getRow(index);
    rawHeaders = Array.from({ length: current.cellCount }, (_, i) => cellValue(current.getCell(i + 1)));
    headers = rawHeaders.map(label);
    for (const value of rawHeaders) {
      if (/^as\s+(?:at|of)\b/i.test(text(value))) asAt = day(value);
    }
    if (headers.includes('accountcode') || (headers.includes('code') && headers.includes('account'))) {
      headerRow = index;
      break;
    }
  }
  if (!headerRow) throw new Error('No Account Code header found in Trial Balance');
  if (!asAt) throw new Error('Trial Balance has no As at date');

  function column(names: string[], required: true): number;
  function column(names: string[], required: false): number | undefined;
  function column(names: string[], required: boolean): number | undefined {
    const indices = headers.flatMap((header, index) => names.includes(header) ? [index] : []);
    if (indices.length > 1 || (required && !indices.length)) {
      throw new Error(`Expected one column for ${names.join(', ')}`);
    }
    return indices[0];
  }

  const codeColumn = column(['accountcode', 'code'], true);
  const nameColumn = column(['account', 'accountname', 'name'], true);
  const typeColumn = column(['accounttype', 'type'], true);
  const debitColumn = column(['debit', 'debityeartodate', 'debitbalance'], false);
  const creditColumn = column(['credit', 'credityeartodate', 'creditbalance'], false);
  const balanceColumn = column(['balance', 'yeartodate', 'balanceyeartodate', 'netbalance', 'signedbalance'], false);
  const used = new Set([codeColumn, nameColumn, typeColumn, debitColumn, creditColumn, balanceColumn]);
  const comparatives: { index: number; date: string }[] = [];
  for (const [index, header] of rawHeaders.entries()) {
    if (used.has(index) || !text(header)) continue;
    const date = dateIfValid(header);
    if (!date) continue;
    if (comparatives.some((column) => column.date === date)) throw new Error('Comparison columns repeat a date');
    if (date >= asAt) throw new Error('Comparison columns must be dated before the As at date');
    used.add(index);
    comparatives.push({ index, date });
  }
  comparatives.sort((a, b) => a.date.localeCompare(b.date));

  const split = debitColumn !== undefined && creditColumn !== undefined && balanceColumn === undefined;
  const signed = balanceColumn !== undefined && debitColumn === undefined && creditColumn === undefined;
  if (!split && !signed) {
    throw new Error('Use a single period with debit/credit columns or one signed balance column');
  }
  if (split && creditPositive && !comparatives.length) {
    throw new Error('--credit-positive applies only to a signed column');
  }
  const allowedNotes = new Set(['', 'fx', 'note', 'notes', 'currency']);
  if (headers.some((header, index) => !used.has(index) && !allowedNotes.has(header))) {
    throw new Error('Extra columns detected. Export the Trial Balance with only dated comparison columns');
  }

  const rows: TrialBalanceRow[] = [];
  const earlier = comparatives.map((): [Decimal, Decimal][] => []);
  const fxRates: TrialBalance['fxRates'] = [];
  let reportCurrency: string | null = null;
  let rateDate: string | null = null;
  let inFooter = false;
  const footerLabels = new Set(['total', 'totals', 'grandtotal']);
  const signedAmounts = (value: unknown, context: string) => {
    const net = money(value, context);
    return sideAmounts(creditPositive ? net.negated() : net);
  };
  for (let row = headerRow + 1; row <= sheet.rowCount; row++) {
    const current = sheet.getRow(row);
    const values = Array.from({ length: current.cellCount }, (_, index) => cellValue(current.getCell(index + 1)));
    if (!values.some(text)) continue;
    const first = text(values[0]);
    if (footerLabels.has(label(first)) || first.startsWith('[FX]')) inFooter = true;
    if (inFooter) {
      const currency = first.match(/convert(?:ed)?\s+(?:foreign currency\s+)?(?:into|to)\s+([A-Z]{3})\b/i);
      if (currency) reportCurrency = currency[1].toUpperCase();
      rateDate = dateIfValid(first) ?? rateDate;
      const rate = first.match(/^(\d+(?:\.\d+)?)\s+([A-Z]{3})\b/);
      if (rate) fxRates.push({ date: rateDate, currency: rate[2], rate: rate[1] });
      continue;
    }

    const code = accountCode(current.getCell(codeColumn + 1), row);
    const name = text(values[nameColumn]);
    const type = text(values[typeColumn]);
    if (footerLabels.has(label(name)) && !type) {
      inFooter = true;
      continue;
    }
    if (!name || !type) throw new Error(`Row ${row}: missing account name or type`);
    const context = `Trial Balance row ${row}`;
    const [debit, credit] = split
      ? splitAmounts(values[debitColumn], values[creditColumn], context)
      : signedAmounts(values[balanceColumn!], context);
    for (const [index, comparison] of comparatives.entries()) {
      earlier[index].push(signedAmounts(values[comparison.index], `${context}, ${comparison.date}`));
    }
    rows.push({
      row, key: code, code, name, type, debit: debit.toFixed(2), credit: credit.toFixed(2),
      isBank: type.toLowerCase() === 'bank',
      isFx: values.some((value) => text(value).toUpperCase().includes('[FX]')),
    });
  }
  if (!rows.length) throw new Error('Trial Balance has no account rows');

  const counts = new Map<string, number>();
  for (const { code } of rows) counts.set(code, (counts.get(code) ?? 0) + 1);
  const reserved = new Set(counts.keys());
  for (const row of rows) {
    if (row.code && counts.get(row.code) === 1) continue;
    let key = `@row-${row.row}`;
    while (reserved.has(key)) key = `@${key}`;
    row.key = key;
    reserved.add(key);
  }
  const latest = summariseTrial(rows, asAt);
  const result: TrialBalance = {
    ...latest, suggestedConversionDate: offsetDate(asAt, 1), layout: split ? 'split' : 'signed',
    signedConvention: signed || comparatives.length ? (creditPositive ? 'credit-positive' : 'debit-positive') : null,
    bankRows: rows.filter((row) => row.isBank).map((row) => row.key),
    fxRows: rows.filter((row) => row.isFx).map((row) => row.key),
    fxRates, reportCurrency,
  };
  if (comparatives.length) {
    const periods = comparatives.map(({ date }, index) => summariseTrial(
      rows.map((row, rowIndex) => {
        const [debit, credit] = earlier[index][rowIndex];
        return { ...row, debit: debit.toFixed(2), credit: credit.toFixed(2) };
      }),
      date,
    ));
    result.periods = [...periods, latest].map(({ asAt, rows, totals, isBalanced, yearToDateResult }) => ({
      asAt, rows, totals, isBalanced, yearToDateResult,
    }));
  }
  return result;
}

interface SourceAccount extends LedgerRow {
  inLedgerOnly: boolean;
}

interface Match extends SourceAccount {
  templateCode: string;
  templateName: string;
  basis: 'code' | 'mappedCode';
}

export interface AccountMatch {
  coverage: { accountsWithBalances: number; matched: number; bankRowsSkipped: number };
  mappingSeed: Record<string, string>;
  matches: Match[];
  suggested: (SourceAccount & { templateCode: string; basis: 'name' })[];
  unmatched: SourceAccount[];
  ambiguous: (SourceAccount & { templateCodes: string[] })[];
  bankRows: { key: string; name: string }[];
  missingRoles: string[];
  wrongTemplate: { stop: boolean; rule: string; accounts: (Match & { templateGroup: string })[] };
}

function addToGroup<K, V>(groups: Map<K, V[]>, key: K, item: V): void {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}

export function matchAccounts(
  trials: readonly Pick<TrialBalance, 'asAt' | 'rows'>[],
  ledger: readonly LedgerRow[],
  saved: readonly SavedAccount[],
): AccountMatch {
  if (!trials.length) throw new Error('Supply at least one Trial Balance');
  const byCode = new Map<string, number[]>();
  const byAlias = new Map<string, number[]>();
  const byName = new Map<string, number[]>();
  for (const [index, account] of saved.entries()) {
    addToGroup(byCode, account.code, index);
    if (account.mappedCode) addToGroup(byAlias, account.mappedCode, index);
    addToGroup(byName, label(account.name), index);
  }

  const sources = new Map<string, SourceAccount & { keys: Set<string> }>();
  const banks = new Map<string, { key: string; name: string }>();
  for (const trial of trials) {
    for (const row of trial.rows) {
      const { code, name, type } = row;
      if (type.toLowerCase() === 'bank' || !code) {
        if (!banks.has(label(name))) banks.set(label(name), { key: row.key, name });
        continue;
      }
      const source = sources.get(code) ?? { code, name, type, keys: new Set<string>(), inLedgerOnly: false };
      const key = trials.length > 1 && row.key.startsWith('@') ? `${trial.asAt}:${row.key}` : row.key;
      source.keys.add(key);
      sources.set(code, source);
    }
  }
  for (const { code, name, type } of ledger) {
    if (!code || type.toLowerCase() === 'bank' || sources.has(code)) continue;
    sources.set(code, { code, name, type, keys: new Set(), inLedgerOnly: true });
  }

  const claims = new Map<number, number>();
  const candidates = new Map<string, number[]>();
  for (const code of sources.keys()) {
    const found = byCode.get(code) ?? byAlias.get(code) ?? [];
    candidates.set(code, found);
    if (found.length === 1) claims.set(found[0], (claims.get(found[0]) ?? 0) + 1);
  }
  const roles = new Set(saved.map(({ systemRole }) => systemRole));
  const mapping = new Map<string, string>();
  const result: AccountMatch = {
    coverage: { accountsWithBalances: sources.size, matched: 0, bankRowsSkipped: banks.size },
    mappingSeed: {}, matches: [], suggested: [], unmatched: [], ambiguous: [],
    bankRows: [...banks.values()],
    missingRoles: REQUIRED_TEMPLATE_ROLES.filter((role) => !roles.has(role)),
    wrongTemplate: { stop: false, rule: '3 or more matched accounts are equity on one side and a liability on the other', accounts: [] },
  };
  for (const { keys, ...source } of sources.values()) {
    const found = candidates.get(source.code)!;
    const [index] = found;
    if (found.length > 1 || (found.length && (claims.get(index) ?? 0) > 1)) {
      result.ambiguous.push({ ...source, templateCodes: found.map((index) => saved[index].code).sort() });
      continue;
    }
    if (!found.length) {
      const named = byName.get(label(source.name)) ?? [];
      if (named.length === 1 && !claims.has(named[0])) {
        result.suggested.push({ ...source, templateCode: saved[named[0]].code, basis: 'name' });
      } else {
        result.unmatched.push(source);
      }
      continue;
    }
    const template = saved[index];
    const match: Match = {
      ...source, templateCode: template.code, templateName: template.name,
      basis: source.code === template.code ? 'code' : 'mappedCode',
    };
    result.matches.push(match);
    for (const key of keys) mapping.set(key, template.code);
    const group = ('reportGroupKey' in template ? template.reportGroupKey : template.reportGroup?.key) ?? '';
    if ((label(source.type) === 'equity' && group.startsWith('lia'))
      || (label(source.type).includes('liabilit') && group.startsWith('equ'))) {
      result.wrongTemplate.accounts.push({ ...match, templateGroup: group });
    }
  }
  result.coverage.matched = result.matches.length;
  result.mappingSeed = Object.fromEntries(mapping);
  result.wrongTemplate.stop = result.wrongTemplate.accounts.length >= 3;
  return result;
}

function mappingTarget(mapping: Record<string, string>, key: string, asAt: string): string | undefined {
  const candidates = key.startsWith('@') && asAt ? [key, `${asAt}:${key}`] : [key];
  for (const candidate of candidates) {
    const value = Object.hasOwn(mapping, candidate) ? mapping[candidate] : undefined;
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  if (!key.startsWith('@')) return undefined;
  const suffix = `:${key}`;
  const found = Object.entries(mapping)
    .filter(([key, value]) => key.endsWith(suffix) && typeof value === 'string' && value.trim())
    .map(([key, value]) => ({ date: key.slice(0, -suffix.length), target: value.trim() }));
  const targets = new Set(found.map(({ target }) => target));
  if (targets.size === 1) return found[0].target;
  return found
    .filter(({ date }) => date && date >= asAt)
    .sort((a, b) => a.date.localeCompare(b.date) || a.target.localeCompare(b.target))[0]?.target;
}

interface Comparison {
  rows: { code: string; debit: string; credit: string }[];
  mapping: Record<string, string>;
}

function prepareMapping(trial: Pick<TrialBalance, 'asAt' | 'rows'>, mapping: Record<string, string>) {
  if (!trial.rows.length || !mapping || typeof mapping !== 'object' || Array.isArray(mapping)) {
    throw new Error('Supply Trial Balance rows and an approved mapping object');
  }
  const mapped = trial.rows.map((row) => ({ row, target: mappingTarget(mapping, row.key, trial.asAt) }));
  const missing = mapped.filter(({ target }) => !target).map(({ row }) => row.key);
  if (missing.length) throw new Error(`Unmapped Xero rows: ${missing.join(', ')}`);
  const lines = mapped.map(({ row, target }) => {
    const [debit, credit] = splitAmounts(row.debit, row.credit, row.key);
    return { row, target: target!, debit, credit };
  });

  const byTarget = new Map<string, typeof lines>();
  for (const line of lines) addToGroup(byTarget, line.target, line);
  const comparisonRows: Comparison['rows'] = [];
  const comparisonMapping = new Map<string, string>();
  const combinations = [];
  for (const [target, group] of byTarget) {
    const [first] = group;
    const code = first.row.key;
    let { debit, credit } = first;
    if (group.length > 1) {
      [debit, credit] = sideAmounts(sum(group.map((line) => line.debit.minus(line.credit))));
      combinations.push({ target, keys: group.map(({ row }) => row.key) });
    }
    comparisonRows.push({ code, debit: debit.toFixed(2), credit: credit.toFixed(2) });
    comparisonMapping.set(code, target);
  }
  return {
    lines, comparison: { rows: comparisonRows, mapping: Object.fromEntries(comparisonMapping) },
    combinations,
  };
}

export interface JournalOptions {
  entityId: string;
  taxRateId: string;
  dimensionOptionIds?: string[];
  narration?: string;
  autoPost?: boolean;
}

interface JournalLine {
  entityAccountCode: string;
  taxRateId: string;
  debit: number;
  credit: number;
  description: string;
  dimensionOptionIds?: string[];
}

export interface JournalBuild {
  journal: {
    entityId: string;
    date: string;
    narration: string;
    autoPost: boolean;
    taxMode: 'NO_TAX';
    lines: JournalLine[];
    fields: string[];
  };
  lineCount: number;
  totals: { debit: string; credit: string };
  comparison: Comparison;
  combinations: { target: string; keys: string[] }[];
}

const JOURNAL_FIELDS = ['id', 'status', 'date', 'lineCount', 'totalDebits', 'totalCredits'];

export function buildJournal(
  trial: Pick<TrialBalance, 'asAt' | 'rows'>,
  mapping: Record<string, string>,
  options: JournalOptions,
): JournalBuild {
  const prepared = prepareMapping(trial, mapping);
  const debitTotal = sum(prepared.lines.map(({ debit }) => debit));
  const creditTotal = sum(prepared.lines.map(({ credit }) => credit));
  if (!debitTotal.equals(creditTotal)) {
    throw new Error(`Journal does not balance: debit ${debitTotal.toFixed(2)}, credit ${creditTotal.toFixed(2)}`);
  }
  const lines = prepared.lines.filter(({ debit, credit }) => !debit.isZero() || !credit.isZero())
    .map(({ row, target, debit, credit }) => ({
      entityAccountCode: target, taxRateId: options.taxRateId,
      debit: debit.toNumber(), credit: credit.toNumber(),
      description: Array.from(`Xero ${row.code} ${row.name}`).slice(0, 200).join(''),
      ...(options.dimensionOptionIds?.length && { dimensionOptionIds: options.dimensionOptionIds }),
    }));
  if (!lines.length) throw new Error('There are no non-zero lines to post');
  return {
    journal: {
      entityId: options.entityId, date: trial.asAt,
      narration: options.narration || `Xero opening balances as at ${trial.asAt}`,
      autoPost: options.autoPost ?? true, taxMode: 'NO_TAX', lines, fields: [...JOURNAL_FIELDS],
    },
    lineCount: lines.length, totals: { debit: debitTotal.toFixed(2), credit: creditTotal.toFixed(2) },
    comparison: prepared.comparison, combinations: prepared.combinations,
  };
}

export function financialYearStart(date: string, startMonth: number): string {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error('--fy-start-month must be 1 to 12');
  }
  const [year, month] = day(date).split('-').map(Number);
  return `${month < startMonth ? year - 1 : year}-${String(startMonth).padStart(2, '0')}-01`;
}

type TrialPeriod = Pick<TrialSummary, 'asAt' | 'rows'> & Partial<Pick<TrialSummary, 'isBalanced'>>;

interface ComparativeOptions extends JournalOptions {
  fyStartMonth?: number;
  cutoffTrial?: TrialPeriod;
  retainedEarnings?: string;
}

function netByTarget(trial: TrialPeriod, mapping: Record<string, string>) {
  const { lines, comparison } = prepareMapping(trial, mapping);
  const nets = new Map<string, Decimal>();
  const kinds = new Map<string, Set<'pl' | 'bs'>>();
  for (const { row, target, debit, credit } of lines) {
    nets.set(target, (nets.get(target) ?? ZERO).plus(debit).minus(credit));
    const seen = kinds.get(target) ?? new Set();
    seen.add(PROFIT_AND_LOSS.has(row.type.toLowerCase()) ? 'pl' : 'bs');
    kinds.set(target, seen);
  }
  return { nets, kinds, comparison };
}

function retainedEarningsTarget(periods: TrialPeriod[], mapping: Record<string, string>, override?: string): string {
  if (override) return override;
  const targets = new Set<string | undefined>();
  for (const period of periods) {
    for (const row of period.rows) {
      if (label(row.name) === 'retainedearnings' && row.type.toLowerCase() === 'equity') {
        targets.add(mappingTarget(mapping, row.key, period.asAt));
      }
    }
  }
  const [target] = targets;
  if (targets.size !== 1 || !target) {
    throw new Error('Could not find one Retained Earnings account. Pass --retained-earnings with its Prosaic code');
  }
  return target;
}

export function buildComparatives(
  trial: { periods?: TrialPeriod[] },
  mapping: Record<string, string>,
  options: ComparativeOptions,
) {
  const { fyStartMonth = 4, cutoffTrial, retainedEarnings } = options;
  const periods = [...(trial.periods ?? [])];
  if (cutoffTrial) {
    if (!cutoffTrial.rows.length) throw new Error('Cutoff Trial Balance has no rows');
    periods.push(cutoffTrial);
  }
  periods.sort((a, b) => a.asAt.localeCompare(b.asAt));
  if (periods.length < 2) {
    throw new Error('Supply a Trial Balance exported with comparison columns, one per earlier year end');
  }
  const unbalanced = periods.filter(({ isBalanced }) => isBalanced === false).map(({ asAt }) => asAt);
  if (unbalanced.length) throw new Error(`Trial Balance does not balance at ${unbalanced.join(', ')}`);
  const dates = periods.map(({ asAt }) => day(asAt));
  const yearEndError = (date: string) => new Error(`${date} is not a financial year end. Export a Trial Balance at the last year end and use separate exports for the comparatives`);
  for (let index = 0; index < dates.length - 1; index++) {
    const earlier = dates[index];
    const later = dates[index + 1];
    const nextYear = offsetDate(earlier, 1);
    const laterDayAfter = offsetDate(later, 1);
    if (financialYearStart(nextYear, fyStartMonth) !== nextYear) throw yearEndError(earlier);
    const laterYear = financialYearStart(later, fyStartMonth);
    const laterIsYearEnd = financialYearStart(laterDayAfter, fyStartMonth) === laterDayAfter;
    if (laterIsYearEnd && laterYear !== nextYear) {
      throw new Error(`${earlier} and ${later} are not one financial year apart`);
    }
    if (!laterIsYearEnd && index !== dates.length - 2) throw yearEndError(later);
    if (!laterIsYearEnd && (later <= earlier || laterYear !== nextYear)) {
      throw new Error(`${later} is not within the financial year after ${earlier}`);
    }
  }

  const retained = retainedEarningsTarget(periods, mapping, retainedEarnings);
  const snapshots = periods.map((period) => netByTarget(period, mapping));
  const mixed = new Set<string>();
  const profitAndLoss = new Set<string>();
  for (const { kinds } of snapshots) {
    for (const [code, kind] of kinds) {
      if (kind.size > 1) mixed.add(code);
      else if (kind.has('pl')) profitAndLoss.add(code);
    }
  }
  if (mixed.size) {
    throw new Error(`Profit and loss and balance sheet rows share a Prosaic account: ${[...mixed].sort().join(', ')}`);
  }
  const journals = [];
  const summary = [];
  for (const [index, { asAt }] of periods.entries()) {
    const { nets } = snapshots[index];
    const kind = index === 0 ? 'opening' : 'movement';
    const narration = kind === 'opening' ? `Xero opening balances as at ${asAt}` : `Xero movement for the year to ${asAt}`;
    const amounts = new Map(nets);
    if (index > 0) {
      const previous = snapshots[index - 1].nets;
      const lastProfit = sum([...profitAndLoss].map((code) => previous.get(code) ?? ZERO)).negated();
      for (const code of new Set([...nets.keys(), ...previous.keys()])) {
        const net = nets.get(code) ?? ZERO;
        const amount = profitAndLoss.has(code)
          ? net
          : net.minus(previous.get(code) ?? ZERO).plus(code === retained ? lastProfit : ZERO);
        amounts.set(code, amount);
      }
    }
    let debitTotal = ZERO;
    let creditTotal = ZERO;
    const lines: JournalLine[] = [];
    for (const code of [...amounts.keys()].sort()) {
      const amount = amounts.get(code)!;
      if (amount.isZero()) continue;
      const [debit, credit] = sideAmounts(amount);
      debitTotal = debitTotal.plus(debit);
      creditTotal = creditTotal.plus(credit);
      lines.push({
        entityAccountCode: code, taxRateId: options.taxRateId, debit: debit.toNumber(), credit: credit.toNumber(),
        description: `Xero ${kind} ${code} to ${asAt}`.slice(0, 200),
        ...(options.dimensionOptionIds?.length && { dimensionOptionIds: options.dimensionOptionIds }),
      });
    }
    if (!debitTotal.equals(creditTotal)) {
      throw new Error(`Journal at ${asAt} does not balance: debit ${debitTotal.toFixed(2)}, credit ${creditTotal.toFixed(2)}`);
    }
    if (lines.length) journals.push({ narration, date: asAt, taxMode: 'NO_TAX' as const, lines });
    summary.push({
      asAt, kind, lineCount: lines.length,
      totals: { debit: debitTotal.toFixed(2), credit: creditTotal.toFixed(2) },
    });
  }
  const lineCount = journals.reduce((total, { lines }) => total + lines.length, 0);
  if (journals.length > 100 || lineCount > 1000) {
    throw new Error('More than 100 journals or 1,000 lines. Split the set by year');
  }
  return {
    createJournals: {
      entityId: options.entityId, autoPost: options.autoPost ?? true,
      idempotencyKey: `xero-comparatives-${options.entityId}-${dates[0]}-${dates[dates.length - 1]}`,
      journals, fields: [...JOURNAL_FIELDS],
    },
    journals: summary, lineCount, retainedEarnings: retained,
    comparisons: periods.map(({ asAt }, index) => ({ asAt, comparison: snapshots[index].comparison })),
  };
}

interface BalanceReport {
  metadata?: unknown;
  accountGroups: { accounts: { accountCode: string; debitBalance: string | number; creditBalance: string | number }[] }[];
}

export function compareBalances(comparison: Comparison, input: BalanceReport | { data: BalanceReport }, tolerance = '0.00') {
  const threshold = money(tolerance, 'Tolerance');
  if (threshold.isNegative()) throw new Error('Tolerance must be non-negative');
  const report = 'data' in input ? input.data : input;
  const actual = new Map<string, [Decimal, Decimal]>();
  for (const group of report.accountGroups) {
    for (const row of group.accounts) {
      const { accountCode } = row;
      if (typeof accountCode !== 'string' || actual.has(accountCode)) {
        throw new Error(`Prosaic account codes must be unique strings: ${accountCode}`);
      }
      actual.set(accountCode, splitAmounts(row.debitBalance, row.creditBalance, `Account ${accountCode}`));
    }
  }

  const differences = [];
  const missingInProsaic = [];
  const extraInProsaic = [];
  const used = new Set<string>();
  const xeroTotals = { debit: ZERO, credit: ZERO };
  const prosaicTotals = { debit: ZERO, credit: ZERO };
  for (const row of comparison.rows) {
    const xeroCode = row.code;
    const prosaicCode = comparison.mapping[xeroCode];
    const [debit, credit] = splitAmounts(row.debit, row.credit, `Xero row ${xeroCode}`);
    xeroTotals.debit = xeroTotals.debit.plus(debit);
    xeroTotals.credit = xeroTotals.credit.plus(credit);
    const balance = debit.minus(credit);
    const posted = actual.get(prosaicCode);
    if (!posted) {
      missingInProsaic.push({ xeroCode, prosaicCode, xeroBalance: balance.toFixed(2) });
      continue;
    }
    if (used.has(prosaicCode)) throw new Error(`Ambiguous target "${prosaicCode}": combine approved source rows first`);
    used.add(prosaicCode);
    const postedBalance = posted[0].minus(posted[1]);
    const difference = balance.minus(postedBalance);
    if (difference.abs().greaterThan(threshold)) {
      differences.push({
        xeroCode, prosaicCode, xeroBalance: balance.toFixed(2), prosaicBalance: postedBalance.toFixed(2),
        difference: difference.toFixed(2),
      });
    }
  }
  for (const [prosaicCode, [debit, credit]] of actual) {
    prosaicTotals.debit = prosaicTotals.debit.plus(debit);
    prosaicTotals.credit = prosaicTotals.credit.plus(credit);
    if (!used.has(prosaicCode) && !debit.equals(credit)) {
      extraInProsaic.push({ prosaicCode, prosaicBalance: debit.minus(credit).toFixed(2) });
    }
  }
  const debitDifference = xeroTotals.debit.minus(prosaicTotals.debit);
  const creditDifference = xeroTotals.credit.minus(prosaicTotals.credit);
  return {
    metadata: report.metadata ?? null, matched: used.size,
    isTied: !differences.length && !missingInProsaic.length && !extraInProsaic.length
      && debitDifference.abs().lessThanOrEqualTo(threshold) && creditDifference.abs().lessThanOrEqualTo(threshold),
    differences, missingInProsaic, extraInProsaic,
    totals: {
      xero: { debit: xeroTotals.debit.toFixed(2), credit: xeroTotals.credit.toFixed(2) },
      prosaic: { debit: prosaicTotals.debit.toFixed(2), credit: prosaicTotals.credit.toFixed(2) },
      difference: { debit: debitDifference.toFixed(2), credit: creditDifference.toFixed(2) },
    },
  };
}

export function comparisonFromTrial(trial: TrialPeriod, mapping: Record<string, string>): Comparison {
  return prepareMapping(trial, mapping).comparison;
}
