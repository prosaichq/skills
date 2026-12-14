import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  buildComparatives,
  buildJournal,
  compareBalances,
  comparisonFromTrial,
  parseTrialBalance,
} from './read-xero-exports.ts';

const usage = `Usage: node scripts/xero-balances-cli.ts <command> <files> [options]

trial-balance      XLSX [--credit-positive]
build-journal      TRIAL MAPPING --entity-id ID --tax-rate-id ID
build-comparatives TRIAL MAPPING --entity-id ID --tax-rate-id ID [--cutoff TRIAL]
compare            OPENING REPORT [--tolerance AMOUNT]
compare            TRIAL REPORT --mapping MAPPING [--tolerance AMOUNT]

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
  for (const key of ['asAt', 'layout', 'isBalanced', 'lineCount', 'matched', 'totals', 'isTied'] as const) {
    if (key in result) receipt[key] = (result as Record<string, unknown>)[key];
  }
  for (const key of ['rows', 'bankRows', 'fxRows', 'journals', 'differences'] as const) {
    const value = (result as Record<string, unknown>)[key];
    if (Array.isArray(value)) receipt[`${key}Count`] = value.length;
  }
  console.log(JSON.stringify(receipt));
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
  throw new Error(usage);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
