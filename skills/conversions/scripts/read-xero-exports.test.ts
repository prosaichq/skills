import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { buildComparatives, buildJournal, compareBalances, matchAccounts, parseTrialBalance } from './read-xero-exports.ts';

async function xeroWorkbook() {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet('Trial Balance');
  worksheet.addRow(['Trial Balance']);
  worksheet.addRow(['As at 31 March 2026']);
  worksheet.addRow(['Account Code', 'Account', 'Account Type', 'Debit', 'Credit', new Date('2025-03-31')]);
  worksheet.addRow([10, 'Bank', 'Bank', 740, null, 660]).getCell(1).numFmt = '000';
  worksheet.addRow(['200', 'Sales', 'Revenue', null, 100, -60]);
  worksheet.addRow(['401', 'Wages', 'Expense', 20, null, 0]);
  worksheet.addRow(['500', 'Capital', 'Equity', null, 600, -600]);
  worksheet.addRow(['501', 'Retained Earnings', 'Equity', null, 60, 0]);
  worksheet.addRow(['Total', null, null, 760, 760]);
  worksheet.addRow(['[FX] Converted foreign currency to NZD']);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

test('Xero workbook preserves account codes, dated comparisons, and base currency', async () => {
  const trial = await parseTrialBalance(await xeroWorkbook());
  assert.equal(trial.asAt, '2026-03-31');
  assert.equal(trial.suggestedConversionDate, '2026-04-01');
  assert.deepEqual(trial.bankRows, ['010']);
  assert.equal(trial.reportCurrency, 'NZD');
  assert.deepEqual(trial.totals, { debit: '760.00', credit: '760.00' });
  assert.deepEqual(trial.periods?.map(({ asAt, isBalanced, yearToDateResult }) => ({ asAt, isBalanced, yearToDateResult })), [
    { asAt: '2025-03-31', isBalanced: true, yearToDateResult: '60.00' },
    { asAt: '2026-03-31', isBalanced: true, yearToDateResult: '80.00' },
  ]);
});

test('matches coded accounts, leaves same-name suggestions and banks to the accountant', async () => {
  const trial = await parseTrialBalance(await xeroWorkbook());
  const result = matchAccounts([trial], [], [
    { code: '200', name: 'Sales' },
    { code: '400', mappedCode: '401', name: 'Wages' },
    { code: '502', name: 'Capital' },
  ]);
  assert.deepEqual(result.mappingSeed, { '200': '200', '401': '400' });
  assert.deepEqual(result.suggested.map(({ templateCode }) => templateCode), ['502']);
  assert.deepEqual(result.unmatched.map(({ code }) => code), ['501']);
  assert.deepEqual(result.bankRows, [{ key: '010', name: 'Bank' }]);
});

test('builds the exact approved opening journal and compares the result by code', async () => {
  const trial = await parseTrialBalance(await xeroWorkbook());
  const mapping = { '010': '080', '200': '200', '401': '400', '500': '500', '501': '501' };
  assert.throws(() => buildJournal(trial, {}, { entityId: 'entity', taxRateId: 'none' }), /Unmapped Xero rows/);
  const { journal, comparison, totals } = buildJournal(trial, mapping, {
    entityId: 'entity', taxRateId: 'none', autoPost: false,
  });
  assert.equal(journal.autoPost, false);
  assert.equal(journal.lines[0].entityAccountCode, '080');
  assert.deepEqual(totals, { debit: '760.00', credit: '760.00' });
  const report = { accountGroups: [{ accounts: journal.lines.map((line) => ({
    accountCode: line.entityAccountCode, debitBalance: line.debit, creditBalance: line.credit,
  })) }] };
  assert.equal(compareBalances(comparison, report).isTied, true);
  report.accountGroups[0].accounts[0].debitBalance = 739.99;
  assert.deepEqual(compareBalances(comparison, report).differences, [{
    xeroCode: '010', prosaicCode: '080', xeroBalance: '740.00',
    prosaicBalance: '739.99', difference: '0.01',
  }]);
});

test('builds comparative movements without posting the profit rollover twice', async () => {
  const trial = await parseTrialBalance(await xeroWorkbook());
  const mapping = { '010': '080', '200': '200', '401': '400', '500': '500', '501': '501' };
  const result = buildComparatives(trial, mapping, { entityId: 'entity', taxRateId: 'none' });
  const [opening, movement] = result.createJournals.journals;
  assert.equal(opening.date, '2025-03-31');
  assert.equal(movement.date, '2026-03-31');
  assert.deepEqual(movement.lines.map(({ entityAccountCode, debit, credit }) => [entityAccountCode, debit, credit]), [
    ['080', 80, 0], ['200', 0, 100], ['400', 20, 0],
  ]);
  assert.deepEqual(result.comparisons.map(({ asAt }) => asAt), ['2025-03-31', '2026-03-31']);
});

test('bounds the size of uploaded workbooks before reading their contents', async () => {
  await assert.rejects(parseTrialBalance(new Uint8Array(5 * 1024 * 1024 + 1)), /5 MB file size limit/);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Trial Balance');
  const content = '0'.repeat(32_000);
  for (let index = 0; index < 850; index++) sheet.addRow([`${index}${content}`]);
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  assert.ok(bytes.length < 5 * 1024 * 1024);
  await assert.rejects(parseTrialBalance(bytes), /expanded size limit/);
});

test('rejects a sheet with a sparse used range beyond the row limit', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Trial Balance').getCell('A25001').value = 'Example';
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  await assert.rejects(parseTrialBalance(bytes), /too many rows or columns/);
});
