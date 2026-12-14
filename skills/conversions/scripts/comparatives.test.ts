import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Decimal } from 'decimal.js';
import { buildComparatives, comparisonFromTrial, matchAccounts, type TrialBalanceRow } from './read-xero-exports.ts';

function row(key: string, name: string, type: string, net: number, code = key): TrialBalanceRow {
  const amount = new Decimal(net);
  return {
    row: 1, key, code, name, type, isBank: type === 'Bank', isFx: false,
    debit: Decimal.max(0, amount).toFixed(2), credit: Decimal.max(0, amount.negated()).toFixed(2),
  };
}

function period(asAt: string, sales: number, wages: number, bank: number, capital: number, retained: number) {
  return { asAt, rows: [
    row('200', 'Sales', 'Revenue', sales),
    row('477', 'Wages', 'Expense', wages),
    row('@row-6', 'Cheque Account', 'Bank', bank, ''),
    row('970', 'Owner Capital', 'Equity', capital),
    row('960', 'Retained Earnings', 'Equity', retained),
  ] };
}

const periods = [
  period('2024-03-31', -1000, 400, 1100, -500, 0),
  period('2025-03-31', -1200, 500, 1800, -500, -600),
  period('2026-03-31', -1500, 600, 2700, -500, -1300),
];
const mapping = { '200': '200', '477': '477', '@row-6': '090', '970': '970', '960': '960' };
const options = { entityId: 'entity', taxRateId: 'no-gst' };

function byCode({ lines }: { lines: { entityAccountCode: string; debit: number; credit: number }[] }) {
  return Object.fromEntries(lines.map(({ entityAccountCode, debit, credit }) => [
    entityAccountCode, new Decimal(debit).minus(credit).toNumber(),
  ]));
}

test('preserves adjustments posted directly to retained earnings', () => {
  const second = period('2025-03-31', -1200, 500, 1850, -500, -650);
  const result = buildComparatives({ periods: [periods[0], second] }, mapping, options);
  assert.equal(byCode(result.createJournals.journals[1])['960'], -50);
});

test('includes a mid-year cutoff and rejects unsuitable comparison dates', () => {
  const cutoff = period('2026-09-30', -800, 300, 2300, -500, -1300);
  const result = buildComparatives({ periods }, mapping, { ...options, cutoffTrial: cutoff });
  assert.deepEqual(result.comparisons.map(({ asAt }) => asAt), [...periods, cutoff].map(({ asAt }) => asAt));
  assert.deepEqual(byCode(result.createJournals.journals[3]), { '200': -800, '477': 300, '090': -400, '960': 900 });
  assert.throws(() => buildComparatives({ periods }, mapping, {
    ...options, cutoffTrial: { ...cutoff, asAt: '2027-09-30' },
  }), /not within the financial year after/);
  assert.throws(() => buildComparatives({ periods: [periods[0], periods[2]] }, mapping, options), /not one financial year apart/);
  assert.throws(() => buildComparatives({
    periods: [{ ...periods[0], asAt: '2024-09-30' }, periods[1]],
  }, mapping, options), /not a financial year end/);
  assert.throws(() => buildComparatives({ periods: [periods[0]] }, mapping, options), /comparison/);
});

test('keeps comparative row keys tied to their export even when other exports reuse them', () => {
  const { '@row-6': _bank, ...otherRows } = mapping;
  const dated = {
    ...otherRows, '2023-03-31:@row-6': '080', '2026-03-31:@row-6': '090', '2026-09-30:@row-6': '091',
  };
  const result = buildComparatives({ periods }, dated, options);
  assert.equal(byCode(result.createJournals.journals[0])['090'], 1100);
  assert.equal(byCode(result.createJournals.journals[1])['090'], 700);
  assert.equal(byCode(result.createJournals.journals[0])['080'], undefined);
  assert.equal(comparisonFromTrial({ asAt: '2026-09-30', rows: periods[0].rows }, dated).mapping['@row-6'], '091');
});

test('uses the reviewed retained-earnings code when the chart uses a different name', () => {
  const renamed = periods.map((period) => ({
    ...period, rows: period.rows.map((row) => row.key === '960' ? { ...row, name: 'Accumulated Funds' } : row),
  }));
  assert.throws(() => buildComparatives({ periods: renamed }, mapping, options), /--retained-earnings/);
  const verified = buildComparatives({ periods: renamed }, mapping, { ...options, retainedEarnings: '960' });
  assert.equal(verified.retainedEarnings, '960');
});

test('qualifies duplicate row keys and leaves collisions for review', () => {
  const trials = [
    { asAt: '2024-03-31', rows: [
      row('@row-10', 'Advertising A', 'Expense', 10, '400'),
      row('@row-11', 'Advertising B', 'Expense', 10, '400'),
    ] },
    { asAt: '2025-03-31', rows: [
      row('@row-10', 'Freight A', 'Expense', 10, '500'),
      row('@row-11', 'Freight B', 'Expense', 10, '500'),
    ] },
  ];
  const result = matchAccounts(trials, [{ code: '460', name: 'Office', type: 'Expense' }], [
    { code: '400', name: 'Advertising' }, { code: '500', name: 'Freight' }, { code: '600', name: 'Unused' },
  ]);
  assert.deepEqual(result.mappingSeed, {
    '2024-03-31:@row-10': '400', '2024-03-31:@row-11': '400',
    '2025-03-31:@row-10': '500', '2025-03-31:@row-11': '500',
  });
  assert.deepEqual(result.unmatched, [{ code: '460', name: 'Office', type: 'Expense', inLedgerOnly: true }]);
  const collision = matchAccounts([{ asAt: '2026-03-31', rows: [
    row('400', 'Advertising', 'Expense', 10), row('ADV', 'Advertising (old)', 'Expense', 10),
  ] }], [], [{ code: '400', name: 'Advertising', mappedCode: 'ADV' }]);
  assert.equal(collision.ambiguous.length, 2);
  assert.deepEqual(collision.mappingSeed, {});
});

test('holds a template with too many equity and liability conflicts', () => {
  const codes = ['510', '511', '512'];
  const result = matchAccounts([{ asAt: '2026-03-31', rows: codes.map((code) =>
    row(code, `Drawings ${code}`, 'Equity', 10),
  ) }], [], codes.map((code) => ({ code, name: 'Shareholder loan', reportGroupKey: 'lia.noncurrent' })));
  assert.equal(result.wrongTemplate.stop, true);
});
