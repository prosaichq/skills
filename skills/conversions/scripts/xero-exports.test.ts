import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import type { TrialBalanceRow } from './read-xero-exports.ts';
import { chartAccounts, checkChartTemplate, checkCodeMap, parseAssetRegister, parseChart, templateAccounts } from './xero-chart.ts';
import { checkLedger, readLedger } from './xero-ledger.ts';

test('chart parsing preserves source codes and review issues', () => {
  const result = parseChart('\uFEFFCode,Name,Type,Report Code,Tax Code\n010,Operating,Bank,,No GST\n010,Duplicate,Expense,X100,15%\nS-3,Sales,Revenue,S100,15%');
  assert.deepEqual(result.accounts.map(({ code }) => code), ['010', '010', 'S-3']);
  assert.deepEqual(result.duplicateCodes, ['010']);
  assert.deepEqual(result.bankRows, [1]);
  assert.deepEqual(result.blankReportCodeRows, [1]);
  assert.deepEqual(result.nonNumericCodeRows, [3]);
});

test('asset register applies the cutoff and reports book value discrepancies', () => {
  const header = 'AssetName,AssetNumber,AssetStatus,PurchaseDate,PurchasePrice,AssetType,Book_DepreciationMethod,AccumulatedDepreciation,DepreciationToDate,Book_BookValue,Book_Rate';
  const values = [
    header,
    'Laptop,001,Registered,2024-04-01,1100,Computer,Straight Line,100,2026-03-31,950,20',
    'Phone,002,Registered,2026-04-01,300,Computer,Straight Line,0,2026-03-31,300,20',
    'Desk,003,Draft,2024-04-02,20,Furniture,None,0,,20,',
  ];
  const result = parseAssetRegister(values.join('\n'), '2026-03-31');
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.totals, { cost: '1100.00', accumulatedDepreciation: '100.00', openingValue: '1000.00' });
  assert.deepEqual(result.excluded.map(({ reasons }) => reasons), [['Purchased after balance date'], ['Draft']]);
  assert.deepEqual(result.warnings.map(({ assetNumber }) => assetNumber), ['001']);
});

test('saved chart pages guard pagination and keep the included rows', () => {
  const pagination = { currentPage: 1, pageSize: 1, totalCount: 2, totalPages: 2 };
  const version = { templateUpdatedAt: 'v1' };
  const accounts = [{ code: '010', name: 'Bank' }, { code: '020', name: 'Cash', isIncluded: false }];
  const first = { ...version, pagination, data: [accounts[0]] };
  const second = { ...version, pagination: { ...pagination, currentPage: 2 }, data: [accounts[1]] };
  assert.throws(() => templateAccounts([first]), /Supply all template pages/);
  assert.throws(() => templateAccounts([first, { ...second, templateUpdatedAt: 'v2' }]), /same template version/);
  assert.deepEqual(templateAccounts([second, first]), [accounts[0]]);
  assert.deepEqual(chartAccounts([first, { ...second, data: { accounts: second.data } }]), accounts);
});

test('chart comparison uses reviewed mappings and flags report and tax differences', () => {
  const chart = parseChart('Code,Name,Type,Report Code,Tax Code\n500,Sales,Revenue,S001,15%');
  const proposal = { country: 'NZ' as const, accounts: [
    { row: 1, sourceCode: '500', name: 'Sales', taxCode: 'NZ_GST_15_INC', groupKey: 'inc', categoryKey: 'sale', source: 'fallback' },
  ] };
  const saved = [
    { code: '200', name: 'Sales', reportGroupKey: 'inc', reportCategoryKey: 'sale', taxCodeValue: 'NZ_GST_0_NONE' },
    { code: '500', name: 'Another account', reportGroupKey: 'inc', reportCategoryKey: 'sale' },
  ];
  const map = { version: 1, entity: 'Example Entity', template: { id: 'template' }, map: { '500': '200' } };
  const result = checkChartTemplate(chart, proposal, saved, {
    country: 'NZ', mappings: { S001: { groupKey: 'inc', categoryKey: 'online' } },
  }, map);
  assert.equal(result.coverage.matched, 1);
  assert.equal(result.taxMismatches[0].templateCode, '200');
  assert.equal(result.placementDiffs[0].source, 'reportCode');
  assert.deepEqual(result.extra, [{ code: '500', name: 'Another account' }]);
  assert.equal(checkCodeMap(map, 'Example Entity', chart, saved).isTrusted, true);
  assert.equal(checkCodeMap(map, 'Different Entity', chart, saved).isTrusted, false);
});

function balanceRow(code: string, name: string, type: string, debit: string, credit: string): TrialBalanceRow {
  return { row: 1, key: code, code, name, type, debit, credit, isBank: type === 'Bank', isFx: false };
}

test('ledger rolls a prior year forward and reports tracking and GST cutoff rows', async () => {
  const csv = [
    'Date,Account Code,Account,Account Type,Journal ID,Debit,Credit,GST',
    '01/04/2025,010,Bank,Bank,J1,25,,',
    '01/04/2025,200,Sales,Revenue,J1,,25,2',
    '30/09/2025,010,Bank,Bank,J2,5,,',
    '30/09/2025,200,Tracking Transfer,Revenue,J2,,5,',
  ].join('\n');
  const lines = await readLedger(Buffer.from(csv), 'csv');
  const opening = { asAt: '2025-03-31', rows: [
    balanceRow('010', 'Bank', 'Bank', '100.00', '0.00'),
    balanceRow('200', 'Sales', 'Revenue', '0.00', '100.00'),
  ] };
  const final = { asAt: '2025-09-30', rows: [
    balanceRow('010', 'Bank', 'Bank', '130.00', '0.00'),
    balanceRow('200', 'Sales', 'Revenue', '0.00', '30.00'),
    balanceRow('500', 'Retained Earnings', 'Equity', '0.00', '100.00'),
  ] };
  const result = checkLedger(lines, { opening, final, conversion: '2025-04-01', mapping: { '010': '080' } });
  assert.deepEqual(result.accountsWithoutTarget, ['200']);
  assert.equal(result.trackingTransferLines, 1);
  assert.equal(result.gstLinesOnOrAfterConversion, 1);
  assert.deepEqual(result.unbalancedJournals, []);
  assert.equal(result.rollForward?.isTied, true);
});

test('ledger XLSX reader allows workbooks above the trial-balance limits while keeping bounds', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('General Ledger Detail');
  sheet.addRow(['Date', 'Account Code', 'Account', 'Account Type', 'Journal ID', 'Debit', 'Credit', 'GST']);
  sheet.getRow(25_001).values = ['2025-04-01', '010', 'Bank', 'Bank', 'J1', 10, null, null];
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  const lines = await readLedger(bytes, 'xlsx');
  assert.equal(lines.length, 1);
  assert.equal(lines[0].row, 25_001);
  await assert.rejects(readLedger(new Uint8Array(25 * 1024 * 1024 + 1), 'xlsx'), /25 MB file size limit/);
});

test('keeps code-map rows marked for review separate from new source accounts', () => {
  const map = {
    version: 1, entity: 'Example Entity', template: { id: 't1' }, map: { '400': '400' }, check: [{ code: '477' }],
  };
  const trial = { rows: [
    balanceRow('400', 'Advertising', 'Expense', '10.00', '0.00'),
    balanceRow('477', 'Salaries', 'Expense', '10.00', '0.00'),
    balanceRow('999', 'New account', 'Expense', '10.00', '0.00'),
  ] };
  const result = checkCodeMap(map, 'Example Entity', null, [{ code: '400', name: 'Advertising' }], trial);
  assert.deepEqual(result.mappingSeed, { '400': '400' });
  assert.deepEqual(result.checkRows, [{ key: '477', code: '477', name: 'Salaries' }]);
  assert.deepEqual(result.unresolvedRows, [{ key: '999', code: '999', name: 'New account' }]);
});
