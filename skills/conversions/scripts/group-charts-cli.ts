import { mkdir, opendir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parse } from 'csv-parse/sync';
import { analyseCharts, DEFAULT_OPTIONS, entityName, type Decisions, type SourceRow } from './group-charts.ts';
import { label, text } from './read-xero-exports.ts';
import { countBy } from './xero-chart.ts';

const SYSTEM_TYPES = new Map(Object.entries({
  'accounts receivable': 'Current Asset', prepayment: 'Current Asset', inventory: 'Current Asset',
  'accounts payable': 'Current Liability', 'unpaid expense claims': 'Current Liability',
  'wages payable': 'Current Liability', gst: 'Current Liability', historical: 'Current Liability',
  rounding: 'Current Liability', tracking: 'Current Liability', 'retained earnings': 'Equity',
  depreciation: 'Expense', 'non-current asset': 'Non-current Asset',
}));

const usage = `Usage: node scripts/group-charts-cli.ts CHARTS_FOLDER --out ANALYSIS
       [--clients CLIENT_LIST] [--decisions DECISIONS] [--maps-dir DIRECTORY]`;

const fileOption = { type: 'string' } as const;

function collapse(value: unknown): string {
  return text(value).replace(/\s+/g, ' ');
}

async function chartFiles(folder: string): Promise<string[]> {
  const results = [];
  for await (const entry of await opendir(folder)) {
    if (entry.name.startsWith('.') || entry.name === '__MACOSX') continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) results.push(...await chartFiles(path));
    if (entry.isFile() && extname(entry.name) === '.csv') results.push(path);
  }
  return results;
}

async function readCsv(file: string) {
  const [headers = [], ...rows]: string[][] = parse(await readFile(file), { bom: true, relax_column_count: true });
  const columns = new Map(headers.map((name, index) => [label(name), index]));
  const pick = (row: string[], ...aliases: string[]) => {
    const alias = aliases.find((name) => columns.has(name));
    return alias ? row[columns.get(alias)!] ?? '' : '';
  };
  return { columns, rows, pick };
}

async function loadCharts(directory: string) {
  const folder = resolve(directory);
  const files = (await chartFiles(folder)).sort((a, b) => {
    // Match path-part order so consensus keeps the same tie-breaking order.
    const first = relative(folder, a).split('/');
    const second = relative(folder, b).split('/');
    const mismatch = first.findIndex((part, index) => part !== second[index]);
    if (mismatch < 0) return first.length - second.length;
    if (second[mismatch] === undefined) return 1;
    return first[mismatch] < second[mismatch] ? -1 : 1;
  });
  const counts = countBy(files.map(dirname));
  const charts = new Map<string, SourceRow[]>();
  const banks = new Map<string, number>();
  for (const path of files) {
    const parent = dirname(path);
    const stem = basename(path, '.csv').replace(/\s*-\s*chart of accounts.*$/i, '');
    const entity = entityName(counts.get(parent) === 1 && parent !== folder ? basename(parent) : stem);
    if (charts.has(entity)) throw new Error(`two chart names normalise to "${entity}"; keep one chart per entity`);
    const csv = await readCsv(path);
    if (!csv.columns.has('reportcode')) throw new Error(`${basename(path)} has no Report Code column; ask for the practice export`);
    const rows = csv.rows.flatMap((raw, index) => {
      const nameCell = csv.pick(raw, 'accountname', 'name');
      const breakAt = nameCell.indexOf('\n');
      const name = collapse(breakAt < 0 ? nameCell : nameCell.slice(0, breakAt));
      if (!name) return [];
      const type = collapse(csv.pick(raw, 'type', 'accounttype'));
      return [{
        row: index + 2, code: collapse(csv.pick(raw, 'accountcode', 'code')), name,
        type: SYSTEM_TYPES.get(type.toLowerCase()) ?? type,
        tax: collapse(csv.pick(raw, 'taxrate', 'taxcode')),
        report: collapse(csv.pick(raw, 'reportcode')).toUpperCase(),
        description: collapse(csv.pick(raw, 'description') || (breakAt < 0 ? '' : nameCell.slice(breakAt + 1))),
      }];
    });
    banks.set(entity, rows.filter(({ type }) => type.toLowerCase() === 'bank').length);
    charts.set(entity, rows.filter(({ type }) => type.toLowerCase() !== 'bank'));
  }
  if (charts.size < 2) throw new Error('supply a folder with at least two chart exports');
  return { charts, banks };
}

async function loadClients(file: string, entities: Set<string>) {
  const { rows, pick } = await readCsv(file);
  const known = new Map<string, string[]>();
  for (const entity of entities) {
    const name = label(entity);
    const group = known.get(name) ?? [];
    group.push(entity);
    known.set(name, group);
  }
  const listed = new Map<string, { legalForm: string | null; industry: string | null; gstRegistered: boolean | null }>();
  const unknown = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const name = entityName(pick(row, 'entity', 'client', 'name', 'clientname', 'entityname'));
    if (!name) continue;
    if (seen.has(name)) throw new Error(`client list contains names that normalise to "${name}"`);
    seen.add(name);
    const form = collapse(pick(row, 'legalform', 'form', 'businessstructure', 'structure', 'entitytype', 'type')).toLowerCase();
    const legalForm = /compan|limited|\bltd\b/.test(form) ? 'company'
      : form.includes('trust') ? 'trust' : form.includes('partner') ? 'partnership'
        : /sole|individual/.test(form) ? 'sole trader' : form || null;
    const gst = collapse(pick(row, 'gstregistered', 'gst')).toLowerCase();
    const entry = {
      legalForm, industry: collapse(pick(row, 'industry', 'industrycode', 'bic')) || null,
      gstRegistered: ['yes', 'y', 'true', '1'].includes(gst) ? true : ['no', 'n', 'false', '0'].includes(gst) ? false : null,
    };
    const matches = entities.has(name) ? [name] : known.get(label(name)) ?? [];
    if (matches.length > 1) throw new Error(`client name "${name}" matches more than one chart; use the exact name`);
    const [match] = matches;
    if (match) {
      if (listed.has(match)) throw new Error(`two client list rows match "${match}"`);
      listed.set(match, entry);
    } else {
      unknown.push(name);
    }
  }
  return { listed, unknown };
}

async function main(args: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, out: fileOption, clients: fileOption, decisions: fileOption,
      'maps-dir': fileOption, 'family-threshold': fileOption, 'min-family': fileOption,
      'block-min': fileOption, 'repeat-min': fileOption,
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1 || !values.out) throw new Error(usage);
  const options = {
    familyThreshold: Number(values['family-threshold'] ?? DEFAULT_OPTIONS.familyThreshold),
    minFamily: Number(values['min-family'] ?? DEFAULT_OPTIONS.minFamily),
    blockMin: Number(values['block-min'] ?? DEFAULT_OPTIONS.blockMin),
    repeatMin: Number(values['repeat-min'] ?? DEFAULT_OPTIONS.repeatMin),
  };
  const decisions: Decisions = values.decisions ? JSON.parse(await readFile(values.decisions, 'utf8')) : {};
  const { charts, banks } = await loadCharts(positionals[0]);
  const clients = values.clients ? await loadClients(values.clients, new Set(charts.keys())) : null;
  const result = analyseCharts(charts, banks, options, decisions, clients?.listed);
  const maps = new Map<string, typeof result.entityReport[number]['codeMap']>();
  const names = new Set<string>();
  const entityReport = result.entityReport.map(({ codeMap, ...item }) => {
    if (values['maps-dir']) {
      const name = `${codeMap.entity.replace(/[^\p{L}\p{N}_.-]+/gu, '_')}.json`;
      const normalized = name.toLowerCase();
      if (names.has(normalized)) throw new Error(`more than one entity has map filename "${name}"`);
      maps.set(name, codeMap);
      names.add(normalized);
    }
    return item;
  });
  const clientList = clients ? {
    matched: clients.listed.size, chartsNotOnList: [...charts.keys()].filter((name) => !clients.listed.has(name)).sort(),
    listedWithoutChart: clients.unknown,
  } : null;
  await writeFile(values.out, JSON.stringify({
    ...result, entityReport, summary: { ...result.summary, ...(clientList ? { clientList } : {}) },
  }), { flag: 'wx', mode: 0o600 });
  if (values['maps-dir']) {
    const folder = values['maps-dir'];
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const [name, payload] of maps) {
      await writeFile(join(folder, name), JSON.stringify(payload, null, 1), { mode: 0o600 });
    }
  }
  console.log(JSON.stringify({
    output: basename(values.out), ...result.summary, ...(clientList ? { clientList: {
      matched: clientList.matched, chartsNotOnList: clientList.chartsNotOnList.length,
      listedWithoutChart: clientList.listedWithoutChart.length,
    } } : {}),
    groups: result.groups.map(({ key, suggestedName, members, clashCodes }) => ({
      key, suggestedName, members: members.length, clashCodes: clashCodes.length,
    })),
    blocks: result.blocks.map(({ key, name, accounts, entities }) => ({ key, name, accounts, entityCount: entities.length })),
    recurringCustom: result.recurringCustom.length,
    codesProsaicWillReplace: Object.fromEntries(Object.entries(result.codesProsaicWillReplace).map(([key, codes]) =>
      [key, (codes as string[]).length],
    )),
  }, null, 1));
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
