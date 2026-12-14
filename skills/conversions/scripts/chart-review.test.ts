import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildPayloads, buildReview, compareSaved, createRequest, mergeReview, proposalRequests,
  reviewState, savedAccounts, stateDigest, type ReviewRow,
} from './chart-review.ts';

test('keeps proposal row identity while applying reviewed report placement', () => {
  const name = 'Accumulated depreciation';
  const analysis = { templates: [{ name: 'Company', accounts: [
    { code: '762a', name, type: 'Fixed Asset', taxName: 'No GST', reportCode: 'ASS.FIX' },
  ] }] };
  assert.equal(proposalRequests(analysis, 'NZ').get('t1')?.accounts[0].code, '762a');
  const proposal = { t1: { data: { country: 'NZ' as const, accounts: [
    { row: 1, sourceCode: '762a', code: '10000', name, taxCode: 'NZ_GST_0_NONE', groupKey: 'ass.fixed', categoryKey: null },
  ], exceptions: { accounts: [{ row: 1, reasons: ['REPLACEMENT_CODE'] }] } } } };
  const { tabs, rows } = buildReview(analysis, {
    placement: { Company: { '762a': { categoryKey: 'ass.office.accumdep' } } },
  }, proposal, 'NZ');
  assert.equal(tabs[0].n, 'Company');
  assert.deepEqual(rows[0].slice(2, 9), ['10000', name, 'NZ_GST_0_NONE', 'ass.fixed', 'ass.office.accumdep', '762a', '']);
  proposal.t1.data.accounts[0].sourceCode = 'wrong';
  assert.throws(() => buildReview(analysis, {}, proposal, 'NZ'), /does not match/);
});

test('approval applies to the exact rows, destination, and edits', () => {
  const rows: ReviewRow[] = [['t1', 'r1', '762', 'Original', 'NZ_GST_0_NONE', 'ass.fixed', null, '762', '']];
  const edits = [{ t: 't1', r: 'r1', name: 'Reviewed Café' }];
  const tabs = [{ s: 't1' }];
  const approval = {
    approved: true, reviewState: reviewState(edits), rowsState: stateDigest(rows), tabsState: stateDigest(tabs),
  };
  assert.equal(mergeReview(rows, tabs, edits, approval)[0][3], 'Reviewed Café');
  assert.throws(() => mergeReview(rows, tabs, [{ ...edits[0], name: 'After approval' }], approval), /approval/);
  assert.throws(() => mergeReview(rows, [{ ...tabs[0], workspaceId: 'different' }], edits, approval), /approval/);
});

test('checks the exact UTF-8 request and compares the saved chart', () => {
  const rows: ReviewRow[] = [['t1', 'r1', '10000', 'Café', 'NZ_GST_0_NONE', 'ass.fixed', null, '762a', '', null, 'note']];
  const accounts = buildPayloads(rows, 'NZ').templates.get('t1')!.accounts;
  const request = createRequest('Firm – Company', 'workspace', accounts);
  assert.equal(request.size, Buffer.from(request.envelope).length);
  assert.deepEqual(JSON.parse(request.envelope).params.arguments.accounts, accounts);
  const receipt = { structuredContent: { editable: { accounts: [{ ...accounts[0], id: 'account' }] } } };
  assert.equal(compareSaved(accounts, savedAccounts([receipt])).mismatches, 0);
  receipt.structuredContent.editable.accounts[0].name = 'Other';
  assert.equal(compareSaved(accounts, savedAccounts([receipt])).mismatches, 1);
});

test('regular chart pages require a complete response and use machine tax codes', () => {
  const first = {
    editable: null, pagination: { currentPage: 1, totalCount: 2 }, data: [
      { code: '10', name: 'One', taxCode: 'No GST', taxCodeValue: 'NZ_GST_0_NONE', reportGroupKey: 'ass.fixed', reportCategoryKey: null },
    ],
  };
  assert.throws(() => savedAccounts([first]), /expected 2/);
  const second = {
    ...first, pagination: { ...first.pagination, currentPage: 2 }, data: [{ ...first.data[0], code: '11' }],
  };
  assert.equal(savedAccounts([first, second])[0].taxCode, 'NZ_GST_0_NONE');
});
