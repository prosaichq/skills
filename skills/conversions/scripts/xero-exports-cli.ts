import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildComparatives,
  buildJournal,
  compareBalances,
  comparisonFromTrial,
  day,
  matchAccounts,
  parseTrialBalance,
} from './read-xero-exports.ts';
import {
  chartAccounts, checkChartTemplate, checkCodeMap, parseAssetRegister, parseChart, reportCategories,
  templateAccounts, validateCodeMap,
} from './xero-chart.ts';
import { checkLedger, readLedger } from './xero-ledger.ts';

const usage = `Usage: node scripts/xero-exports-cli.ts <command> <files> [options]

trial-balance      XLSX [--credit-positive]
build-journal      TRIAL MAPPING --entity-id ID --tax-rate-id ID
build-comparatives TRIAL MAPPING --entity-id ID --tax-rate-id ID [--cutoff TRIAL]
compare            OPENING REPORT [--tolerance AMOUNT]
compare            TRIAL REPORT --mapping MAPPING [--tolerance AMOUNT]
chart              CSV
register           CSV --balance-date DATE
match-accounts     TRIAL [--trial TRIAL] [--ledger LEDGER] (--template-pages PAGE ... | --chart-accounts PAGE ...)
check-chart-template CHART PROPOSAL PAGE ... [--report-mappings MAPPINGS] [--code-map MAP]
code-map           MAP --entity NAME [--chart CHART] [--template-pages PAGE ...] [--trial TRIAL]
gl-check           LEDGER [--opening-tb TRIAL] [--final-tb TRIAL] [--chart CHART] [--mapping MAP]
categories         REPORT [--group GROUP] [--find WORDS]

Use --out FILE to write the result privately and print a short receipt.`;

const outputOption = { out: { type: 'string' } } as const;
const journalOptions = {
  ...outputOption,
  'entity-id': { type: 'string' },
  'tax-rate-id': { type: 'string' },
  'dimension-option-id': { type: 'string', multiple: true },
} as const;

async function readJson(path: string) {
  return JSON.parse(await readFile(path, 'utf8'));
}

function requireFiles(positionals: string[], count: number): string[] {
  if (positionals.length !== count) throw new Error(usage);
  return positionals;
}

async function show(result: object, path?: string): Promise<void> {
  if (!path) {
    console.log(JSON.stringify(result));
    return;
  }
  await writeFile(path, `${JSON.stringify(result)}\n`, { flag: 'wx', mode: 0o600 });
  const receipt: Record<string, unknown> = { output: path };
  for (const key of [
    'asAt', 'layout', 'isBalanced', 'lineCount', 'matched', 'totals', 'isTied',
    'isTrusted', 'codeMapUsed', 'fallback', 'counts', 'hasReportCodeColumn', 'coverage',
  ] as const) {
    if (key in result) receipt[key] = (result as Record<string, unknown>)[key];
  }
  if ('wrongTemplate' in result) receipt.wrongTemplateStop = (result.wrongTemplate as { stop: boolean }).stop;
  for (const key of [
    'rows', 'accounts', 'bankRows', 'fxRows', 'journals', 'differences', 'excluded', 'warnings', 'missing', 'ambiguous',
    'extra', 'placementDiffs', 'placementUnverified', 'taxMismatches', 'taxUnverified', 'missingRoles', 'newInXero',
    'expectedCustom', 'expectedCheck', 'matches', 'unresolvedRows', 'suggested', 'unmatched', 'customRows', 'checkRows',
  ] as const) {
    const value = (result as Record<string, unknown>)[key];
    if (Array.isArray(value)) receipt[`${key}Count`] = value.length;
  }
  if ('mappingSeed' in result) receipt.mappingSeedCount = Object.keys(result.mappingSeed as object).length;
  console.log(JSON.stringify(receipt));
}

// Node's argument parser takes one value per option. Expand the published CLI's
// list-valued options into repeatable single-value options before parsing.
function expandPageArguments(args: string[]): string[] {
  const expanded = [];
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    expanded.push(argument);
    if (argument !== '--template-pages' && argument !== '--chart-accounts') continue;
    if (!args[index + 1] || args[index + 1].startsWith('--')) continue;
    expanded.push(args[++index]);
    while (args[index + 1] && !args[index + 1].startsWith('--')) expanded.push(argument, args[++index]);
  }
  return expanded;
}

async function pages(paths: string[]) {
  return Promise.all(paths.map(readJson));
}

async function ledger(path: string) {
  const format = extname(path).toLowerCase() === '.csv' ? 'csv' : 'xlsx';
  return readLedger(await readFile(path), format);
}

const fileOption = { type: 'string' } as const;
const multipleFiles = { type: 'string', multiple: true } as const;

async function otherExport(command: string, input: string[]): Promise<boolean> {
  const args = expandPageArguments(input);
  const common = { args, allowPositionals: true } as const;
  if (command === 'chart' || command === 'register') {
    const { positionals, values } = parseArgs({
      ...common,
      options: { ...outputOption, ...(command === 'register' ? { 'balance-date': fileOption } : {}) },
    });
    const [file] = requireFiles(positionals, 1);
    const balanceDate = typeof values['balance-date'] === 'string' ? values['balance-date'] : undefined;
    if (command === 'register' && !balanceDate) throw new Error('Supply --balance-date');
    const bytes = await readFile(file);
    const result = balanceDate ? parseAssetRegister(bytes, balanceDate, basename(file)) : parseChart(bytes, basename(file));
    await show(result, values.out);
    return true;
  }
  if (command === 'match-accounts') {
    const { positionals, values } = parseArgs({
      ...common,
      options: {
        ...outputOption, trial: multipleFiles, ledger: fileOption,
        'template-pages': multipleFiles, 'chart-accounts': multipleFiles,
      },
    });
    const [file] = requireFiles(positionals, 1);
    const template = values['template-pages'];
    const chart = values['chart-accounts'];
    if (Boolean(template) === Boolean(chart)) throw new Error('Supply --template-pages or --chart-accounts');
    const [trials, lines, saved] = await Promise.all([
      pages([file, ...(values.trial ?? [])]), values.ledger ? ledger(values.ledger) : [],
      template ? pages(template).then(templateAccounts) : pages(chart!).then(chartAccounts),
    ]);
    await show(matchAccounts(trials, lines, saved), values.out);
    return true;
  }
  if (command === 'check-chart-template') {
    const { positionals, values } = parseArgs({
      ...common,
      options: { ...outputOption, 'report-mappings': fileOption, 'code-map': fileOption },
    });
    const [file, proposalFile, ...pageFiles] = positionals;
    if (!file || !proposalFile || !pageFiles.length) throw new Error(usage);
    const [chart, proposal, saved, mappings, codeMap] = await Promise.all([
      readJson(file), readJson(proposalFile), pages(pageFiles).then(templateAccounts),
      values['report-mappings'] ? readJson(values['report-mappings']) : null,
      values['code-map'] ? readJson(values['code-map']).then(validateCodeMap) : null,
    ]);
    await show(checkChartTemplate(chart, proposal, saved, mappings, codeMap), values.out);
    return true;
  }
  if (command === 'code-map') {
    const { positionals, values } = parseArgs({
      ...common,
      options: { ...outputOption, entity: fileOption, chart: fileOption, 'template-pages': multipleFiles, trial: fileOption },
    });
    const [file] = requireFiles(positionals, 1);
    if (!values.entity) throw new Error('Supply --entity');
    const [map, chart, saved, trial] = await Promise.all([
      readJson(file).then(validateCodeMap), values.chart ? readJson(values.chart) : null,
      values['template-pages'] ? pages(values['template-pages']).then(templateAccounts) : null,
      values.trial ? readJson(values.trial) : null,
    ]);
    await show(checkCodeMap(map, values.entity, chart, saved, trial), values.out);
    return true;
  }
  if (command === 'gl-check') {
    const { positionals, values } = parseArgs({
      ...common,
      options: {
        ...outputOption, 'opening-tb': fileOption, 'final-tb': fileOption, chart: fileOption,
        mapping: fileOption, 'conversion-date': fileOption, 'fy-start-month': fileOption,
      },
    });
    const [file] = requireFiles(positionals, 1);
    const [lines, opening, final, chart, mapping] = await Promise.all([
      ledger(file), values['opening-tb'] ? readJson(values['opening-tb']) : null,
      values['final-tb'] ? readJson(values['final-tb']) : null,
      values.chart ? readJson(values.chart) : null, values.mapping ? readJson(values.mapping) : null,
    ]);
    await show(checkLedger(lines, {
      opening, final, chart, mapping,
      conversion: values['conversion-date'] && day(values['conversion-date']),
      startMonth: values['fy-start-month'] ? Number(values['fy-start-month']) : undefined,
    }), values.out);
    return true;
  }
  if (command === 'categories') {
    const { positionals, values } = parseArgs({
      ...common, options: { ...outputOption, group: fileOption, find: fileOption },
    });
    const [file] = requireFiles(positionals, 1);
    await show(reportCategories(await readJson(file), values.group, values.find), values.out);
    return true;
  }
  return false;
}

async function main([command, ...args]: string[]): Promise<void> {
  if (command === '--help' || command === '-h') {
    console.log(usage);
    return;
  }
  if (command === 'trial-balance') {
    const { positionals, values } = parseArgs({
      args, allowPositionals: true,
      options: { ...outputOption, 'credit-positive': { type: 'boolean' } },
    });
    const [file] = requireFiles(positionals, 1);
    const trial = await parseTrialBalance(await readFile(file), { creditPositive: values['credit-positive'] });
    await show(trial, values.out);
    return;
  }

  if (command === 'build-journal' || command === 'build-comparatives') {
    const common = { args, allowPositionals: true } as const;
    const parsed = command === 'build-journal'
      ? parseArgs({ ...common, options: { ...journalOptions, narration: { type: 'string' } } })
      : parseArgs({
        ...common,
        options: {
          ...journalOptions, 'retained-earnings': { type: 'string' },
          'fy-start-month': { type: 'string' }, cutoff: { type: 'string' },
        },
      });
    const [trialFile, mappingFile] = requireFiles(parsed.positionals, 2);
    const { values } = parsed;
    const entityId = values['entity-id'];
    const taxRateId = values['tax-rate-id'];
    if (!entityId || !taxRateId) throw new Error('Supply --entity-id and --tax-rate-id');
    const [trial, mapping] = await Promise.all([readJson(trialFile), readJson(mappingFile)]);
    const options = { entityId, taxRateId, dimensionOptionIds: values['dimension-option-id'] };
    const result = command === 'build-journal'
      ? buildJournal(trial, mapping, { ...options, narration: 'narration' in values ? values.narration : undefined })
      : buildComparatives(trial, mapping, {
        ...options,
        retainedEarnings: 'retained-earnings' in values ? values['retained-earnings'] : undefined,
        fyStartMonth: 'fy-start-month' in values && values['fy-start-month'] != null
          ? Number(values['fy-start-month']) : undefined,
        cutoffTrial: 'cutoff' in values && values.cutoff ? await readJson(values.cutoff) : undefined,
      });
    await show(result, values.out);
    return;
  }

  if (command === 'compare') {
    const { positionals, values } = parseArgs({
      args, allowPositionals: true,
      options: { ...outputOption, mapping: { type: 'string' }, tolerance: { type: 'string' } },
    });
    const [sourceFile, reportFile] = requireFiles(positionals, 2);
    const [source, report] = await Promise.all([readJson(sourceFile), readJson(reportFile)]);
    const comparison = values.mapping ? comparisonFromTrial(source, await readJson(values.mapping)) : source.comparison;
    await show(compareBalances(comparison, report, values.tolerance), values.out);
    return;
  }
  if (!(await otherExport(command, args))) throw new Error(usage);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
