import { parse } from 'csv-parse/sync';
import { Decimal } from 'decimal.js';
import {
  cellValue, day, financialYearStart, label, money, text, workbookFromBytes,
  type LedgerRow, type TrialBalanceRow,
} from './read-xero-exports.ts';
import type { ChartExport } from './xero-chart.ts';

const ZERO = new Decimal(0);
const LEDGER_WORKBOOK_LIMITS = {
  maxBytes: 25 * 1024 * 1024,
  maxExpandedBytes: 128 * 1024 * 1024,
  maxRows: 100_000,
};
const PROFIT_AND_LOSS = new Set([
  'sales', 'revenue', 'other income', 'direct costs', 'cost of sales',
  'expense', 'expenses', 'overhead', 'depreciation', 'bank revaluations',
  'unrealised currency gains', 'realised currency gains',
]);

export interface LedgerLine extends LedgerRow {
  row: number;
  date: string;
  journal: string;
  debit: Decimal;
  credit: Decimal;
  gst: Decimal;
}

interface Trial {
  asAt: string;
  rows: TrialBalanceRow[];
}

export async function readLedger(bytes: Uint8Array, format: 'xlsx' | 'csv'): Promise<LedgerLine[]> {
  let rows: unknown[][];
  if (format === 'csv') {
    rows = parse(Buffer.from(bytes), { bom: true, relax_column_count: true });
  } else {
    const [sheet] = (await workbookFromBytes(bytes, LEDGER_WORKBOOK_LIMITS)).worksheets;
    rows = Array.from({ length: sheet.rowCount }, (_, index) => {
      const row = sheet.getRow(index + 1);
      return Array.from({ length: row.cellCount }, (_, index) => cellValue(row.getCell(index + 1)));
    });
  }
  const headerAt = rows.findIndex((row) => {
    const names = row.map(label);
    return ['date', 'accountcode', 'debit', 'credit'].every((name) => names.includes(name));
  });
  if (headerAt === -1) throw new Error('General Ledger Detail needs Date, Account Code, Debit and Credit columns');
  const headers = rows[headerAt].map(label);
  const nameColumn = headers.indexOf('account') >= 0 ? headers.indexOf('account') : headers.indexOf('accountname');
  if (nameColumn < 0) throw new Error('General Ledger Detail is missing the account column');
  const dateColumn = headers.indexOf('date');
  const codeColumn = headers.indexOf('accountcode');
  const typeColumn = headers.indexOf('accounttype');
  const journalColumn = headers.indexOf('journalid');
  const debitColumn = headers.indexOf('debit');
  const creditColumn = headers.indexOf('credit');
  const gstColumn = headers.indexOf('gst');
  const totals = new Set(['total', 'totals', 'netmovement']);
  const lines: LedgerLine[] = [];
  for (let index = headerAt + 1; index < rows.length; index++) {
    const row = rows[index];
    const rawDate = row[dateColumn];
    if (totals.has(label(row[0])) || !text(rawDate)) continue;
    const rowNumber = index + 1;
    const context = `General Ledger row ${rowNumber}`;
    let date;
    try {
      date = day(rawDate);
    } catch {
      throw new Error(`${context}: unreadable date "${text(rawDate)}"`);
    }
    const amount = (column: number) => {
      const value = row[column];
      return money(typeof value === 'number' ? new Decimal(value).toDecimalPlaces(2).toFixed(2) : value, context);
    };
    lines.push({
      row: rowNumber, date, code: text(row[codeColumn]), name: text(row[nameColumn]), type: text(row[typeColumn]),
      journal: text(row[journalColumn]), debit: amount(debitColumn), credit: amount(creditColumn), gst: amount(gstColumn),
    });
  }
  if (!lines.length) throw new Error('General Ledger Detail has no dated lines');
  return lines;
}

function accountKey({ code, name }: LedgerRow): string {
  return code || name;
}

function addToBalance(map: Map<string, Decimal>, key: string, value: Decimal): void {
  map.set(key, (map.get(key) ?? ZERO).plus(value));
}

function net(amounts: { debit: string | Decimal; credit: string | Decimal }): Decimal {
  return new Decimal(amounts.debit).minus(amounts.credit);
}

function trialNet(trial?: Trial | null) {
  const accounts = new Map<string, { balance: Decimal; row: TrialBalanceRow }>();
  for (const row of trial?.rows ?? []) {
    const key = accountKey(row);
    const balance = (accounts.get(key)?.balance ?? ZERO).plus(net(row));
    accounts.set(key, { balance, row });
  }
  return accounts;
}

export function checkLedger(
  lines: LedgerLine[],
  options: {
    opening?: Trial | null;
    final?: Trial | null;
    chart?: ChartExport | null;
    mapping?: Record<string, string> | null;
    conversion?: string;
    startMonth?: number;
  } = {},
) {
  const { opening, final, chart, mapping, conversion, startMonth = 4 } = options;
  if (!lines.length) throw new Error('General Ledger Detail has no dated lines');
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error('--fy-start-month must be 1 to 12');
  }
  const dates = lines.map(({ date }) => date).sort();
  const byJournal = new Map<string, Decimal>();
  const movements = new Map<string, Decimal>();
  const counts = new Map<string, number>();
  const kinds = new Map<string, string>();
  const names = new Map<string, string>();
  const coded = new Set<string>();
  for (const line of lines) {
    const key = accountKey(line);
    const movement = net(line);
    addToBalance(byJournal, line.journal || `@row-${line.row}`, movement);
    addToBalance(movements, key, movement);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!kinds.has(key)) kinds.set(key, line.type);
    if (!names.has(key)) names.set(key, line.name);
    if (line.code) coded.add(key);
  }
  const chartCodes = new Set(chart?.accounts.map(({ code }) => code).filter(Boolean));
  const chartNames = new Set(chart?.accounts.map(({ name }) => label(name)));
  const keys = [...movements.keys()].sort();
  const start = trialNet(opening);
  const end = trialNet(final);
  for (const [key, { row }] of new Map([...start, ...end])) {
    if (!kinds.has(key)) kinds.set(key, row.type);
    if (!names.has(key)) names.set(key, row.name);
  }

  const targets = new Map(Object.entries(mapping ?? {}));
  for (const { row } of [...start.values(), ...end.values()]) {
    const target = targets.get(row.key);
    if (target && row.key !== accountKey(row) && !targets.has(row.name)) targets.set(row.name, target);
  }
  const importAccounts = keys.map((key) => {
    const name = names.get(key)!;
    return {
      glKey: key, name, type: kinds.get(key)!, lines: counts.get(key)!,
      net: movements.get(key)!.toFixed(2), target: targets.get(key) || targets.get(name) || null,
    };
  });
  const result = {
    from: dates[0], to: dates.at(-1), lineCount: lines.length, journalCount: byJournal.size,
    unbalancedJournals: [...byJournal].filter(([, amount]) => !amount.isZero()).map(([id]) => id).sort(),
    linesWithoutJournalId: lines.filter(({ journal }) => !journal).length,
    importLimits: {
      maxLines: 20_000, withinLineLimit: lines.length <= 20_000,
      note: 'Split by financial year if over 20,000 lines or 10 MB.',
    },
    accountsNotInChart: chart
      ? keys.filter((key) => coded.has(key) ? !chartCodes.has(key) : !chartNames.has(label(key)))
      : [],
    bankAccounts: [...new Set(importAccounts.filter(({ type }) => type.toLowerCase() === 'bank').map(({ name }) => name))].sort(),
    trackingTransferLines: lines.filter(({ name }) => label(name).includes('trackingtransfer')).length,
    ...(conversion ? {
      linesOnOrAfterConversion: lines.filter(({ date }) => date >= conversion).length,
      gstLinesOnOrAfterConversion: lines.filter(({ date, gst }) => date >= conversion && !gst.isZero()).length,
    } : {}),
    importAccounts,
    accountsWithoutTarget: targets.size ? importAccounts.filter(({ target }) => !target).map(({ glKey }) => glKey) : null,
  };
  if (!opening || !final) return { ...result, rollForward: null };

  const openingDate = day(opening.asAt);
  const finalDate = day(final.asAt);
  const yearStart = financialYearStart(finalDate, startMonth);
  const sameYear = openingDate >= yearStart;
  const isProfitAndLoss = (key: string) => PROFIT_AND_LOSS.has(kinds.get(key)?.toLowerCase() ?? '');
  const explicit = chart?.accounts.filter(({ type }) => type.toLowerCase() === 'retained earnings').at(-1);
  const retained = explicit ? accountKey(explicit) : [...new Set([...start.keys(), ...end.keys()])]
    .find((key) => label(names.get(key)).includes('retainedearnings'));
  const currentYearMovements = new Map<string, Decimal>();
  for (const line of lines) {
    if (line.date >= yearStart) addToBalance(currentYearMovements, accountKey(line), net(line));
  }
  const expected = new Map<string, Decimal>();
  for (const key of new Set([...start.keys(), ...end.keys(), ...movements.keys()])) {
    if (key === retained) continue;
    const amount = !sameYear && isProfitAndLoss(key)
      ? currentYearMovements.get(key) ?? ZERO
      : (start.get(key)?.balance ?? ZERO).plus(movements.get(key) ?? ZERO);
    expected.set(key, amount);
  }
  if (retained) {
    let amount = (start.get(retained)?.balance ?? ZERO).plus(movements.get(retained) ?? ZERO);
    if (!sameYear) {
      // The closed years' profit and loss rolls into retained earnings.
      for (const [key, { balance }] of start) if (isProfitAndLoss(key)) amount = amount.plus(balance);
      for (const [key, movement] of movements) if (isProfitAndLoss(key)) amount = amount.plus(movement);
      for (const [key, future] of expected) if (isProfitAndLoss(key)) amount = amount.minus(future);
    }
    expected.set(retained, amount);
  }

  let moved = ZERO;
  const differences = [...expected.keys()].sort().flatMap((key) => {
    const balance = expected.get(key)!;
    const actual = end.get(key)?.balance ?? ZERO;
    const delta = actual.minus(balance);
    if (delta.isZero()) return [];
    moved = moved.plus(delta);
    const kind = key === retained ? 'retained earnings' : isProfitAndLoss(key) ? 'profit and loss' : 'balance sheet';
    return [{
      glKey: key, name: names.get(key), kind, expected: balance.toFixed(2), finalTrialBalance: actual.toFixed(2),
      difference: delta.toFixed(2),
    }];
  });
  const profitOnly = differences.length && differences.every(({ kind }) => kind !== 'balance sheet');
  return {
    ...result,
    rollForward: {
      openingDate, finalDate, financialYearStart: yearStart, retainedEarningsKey: retained ?? null,
      accountsCompared: expected.size, differences, isTied: !differences.length,
      note: profitOnly && moved.isZero()
        ? 'Differences only move amounts between profit and loss and retained earnings. Check year-end currency revaluations or closed-year adjustments.'
        : null,
    },
  };
}
