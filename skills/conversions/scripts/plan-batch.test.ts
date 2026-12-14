import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { assessTemplate, buildPlan, renderPlan } from './plan-batch.ts';
import type { ChartProposal, SourceAccount, TemplateAccount } from './xero-chart.ts';

function proposalFor(rows: SourceAccount[], groupKey = 'exp'): { data: ChartProposal } {
  return {
    data: {
      country: 'NZ',
      accounts: rows.map(({ code, name }, index) => ({
        row: index + 1, sourceCode: code, name, groupKey, categoryKey: null,
        taxCode: 'NZ_GST_0_NONE', source: 'endpoint',
      })),
    },
  };
}

function savedAccount(code: string, name: string, reportGroupKey = 'exp', systemRole: string | null = null): TemplateAccount {
  return { code, name, reportGroupKey, systemRole, taxCodeValue: 'NZ_GST_0_NONE' };
}

const salaried = { code: '477', name: 'Salaries', type: 'Expense', taxName: 'No GST' };
const chart = { hasReportCodeColumn: true, accounts: [salaried] };

test('matching account codes need compatible names or an explicit mapping', () => {
  const saved = [savedAccount('477', 'Depreciation')];
  const live = [{ ...salaried, key: '477' }];
  const unmatched = assessTemplate(chart, proposalFor([salaried]), saved, live);
  assert.equal(unmatched.matched, 0);
  assert.deepEqual(unmatched.liveExceptions, ['477 Salaries']);
  const reviewed = assessTemplate(chart, proposalFor([salaried]), saved, live, { version: 1, map: { '477': '477' } });
  assert.equal(reviewed.matched, 1);
  assert.deepEqual(reviewed.liveExceptions, []);
});

test('a conflicting owner balance is held in review', () => {
  const owner = { code: '510', name: 'Owner balance', type: 'Equity' };
  const result = assessTemplate(
    { hasReportCodeColumn: true, accounts: [owner] }, proposalFor([owner], 'equ'),
    [savedAccount('510', 'Owner balance', 'lia.current')], [{ ...owner, key: '510' }],
  );
  assert.deepEqual(result.typeConflicts, ['510']);
  assert.deepEqual(result.liveExceptions, ['510 Owner balance']);
});

test('ranks saved templates and keeps incomplete clients in the private plan', async (context) => {
  const folder = await mkdtemp(join(tmpdir(), 'conversion-plan-'));
  context.after(() => rm(folder, { recursive: true, force: true }));
  async function save(file: string, value: unknown): Promise<string> {
    await writeFile(join(folder, file), JSON.stringify(value));
    return file;
  }
  async function template(id: string, name: string, row: TemplateAccount) {
    const roles = ['ACCOUNTS_RECEIVABLE', 'GST', 'HISTORICAL_ADJUSTMENT', 'RETAINED_EARNINGS', 'ROUNDING'];
    const accounts = [row, ...roles.map((role) => savedAccount(role, role, 'lia.current', role))];
    return {
      id, name, pages: [await save(`${id}.json`, {
        templateUpdatedAt: 'revision-one',
        pagination: { currentPage: 1, pageSize: 50, totalPages: 1, totalCount: accounts.length },
        data: accounts,
      })],
    };
  }
  const trial = {
    asAt: '2026-03-31', suggestedConversionDate: '2026-04-01', isBalanced: true,
    rows: [{ ...salaried, key: '477', isBank: false, debit: '150', credit: '0' }],
  };
  const manifest = {
    workspace: { id: 'workspace', name: 'Example Practice', country: 'NZ' as const },
    templates: [
      await template('a', 'Company', savedAccount('6500', 'Salaries')),
      await template('b', 'Other', savedAccount('477', 'Depreciation')),
    ],
    entities: [{
      key: 'E01', name: '<Example Company>', chart: await save('chart.json', chart),
      proposal: await save('proposal.json', proposalFor([salaried])), trial: await save('trial.json', trial),
      candidateTemplateIds: undefined as string[] | undefined,
    }, { key: 'E02', name: 'Example Trust' }],
  };
  const plan = await buildPlan(manifest, folder);
  assert.equal(plan.entities[0].suggestedTemplateId, 'a');
  assert.deepEqual(plan.entities[0].candidates[1].liveExceptions, ['477 Salaries']);
  assert.ok(plan.entities[1].issues.includes('Trial balance missing'));
  assert.match(renderPlan(plan), /&lt;Example Company&gt;/);
  assert.equal((await buildPlan(manifest, folder)).planId, plan.planId);

  manifest.templates.push(await template('c', 'Another Company', savedAccount('51', 'Salaries')));
  const tied = await buildPlan(manifest, folder);
  assert.equal(tied.entities[0].suggestedTemplateId, null);
  assert.ok(tied.entities[0].issues.includes('Two or more saved templates fit equally well'));
  manifest.entities[0].candidateTemplateIds = ['a', 'b'];
  assert.equal((await buildPlan(manifest, folder)).planId, plan.planId);
  trial.rows[0].debit = '250';
  await save('trial.json', trial);
  assert.notEqual((await buildPlan(manifest, folder)).planId, plan.planId);
});
