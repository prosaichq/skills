import { Decimal } from 'decimal.js';
import { ACCOUNT_CODE, MAPPED_CODE } from './chart-review.ts';
import { countBy } from './xero-chart.ts';

const XERO_DEFAULT = new Map(Object.entries({
  '260': 'other revenue', '270': 'interest income', '310': 'cost of goods sold', '400': 'advertising',
  '404': 'bank fees', '408': 'cleaning', '412': 'consulting and accounting', '416': 'depreciation',
  '420': 'entertainment', '425': 'freight and courier', '429': 'general expenses', '433': 'insurance',
  '437': 'interest expense', '441': 'legal expenses', '445': 'light power heating',
  '449': 'motor vehicle expenses', '453': 'office expenses', '461': 'printing and stationery', '469': 'rent',
  '473': 'repairs and maintenance', '477': 'salaries', '485': 'subscriptions', '489': 'telephone and internet',
  '493': 'travel national', '494': 'travel international', '505': 'income tax expense',
}));

const TYPE_ROOT = new Map(Object.entries({
  sales: 'REV', revenue: 'REV', 'other income': 'REV', 'direct costs': 'EXP', expense: 'EXP', overhead: 'EXP', equity: 'EQU',
}));

const FORM_HINTS = new Map([
  ['Trust', /beneficiar|settl|trustee/g],
  ['Company', /shareholder|dividend|ordinary shares|share capital/g],
  ['Sole trader / partnership', /proprietor|partner|drawings|funds introduced/g],
]);

const ENTITY_HINTS = new Map([['Company', /\b(ltd|limited)\b/], ['Trust', /\btrust\b/]]);
const LISTED_FORMS = new Map(Object.entries({ company: 'compan', 'sole trader': 'sole', partnership: 'partner', trust: 'trust' }));
const STOP = new Set([
  'the', 'of', 'on', 'and', 'less', 'for', 'to', 'a', 'in', 'at', 'account', 'accounts', 'expense', 'expenses',
  'costs', 'cost', 'fees', 'fee', 'paid', 'received', 'xero',
]);

export interface SourceRow {
  row: number;
  code: string;
  name: string;
  type: string;
  tax: string;
  report: string;
  description: string;
}

interface AccountFields {
  code: string;
  name: string;
  type: string;
  taxName: string;
  reportCode: string;
  description: string;
}

interface TemplateAccount extends AccountFields {
  root: string;
  members?: number;
  share?: number;
  names?: number;
  addedFrom?: string;
  reviewedChanges?: string[];
  savedCode?: string;
}

interface VerifiedAccount extends AccountFields {
  sourceCode: string | null;
}

interface Client {
  legalForm: string | null;
  industry: string | null;
  gstRegistered: boolean | null;
}

interface Group {
  key: string;
  family: number;
  members: string[];
  clashCodes: string[];
  suggestedName: string;
  nameEvidence: Record<string, number>;
}

interface Template {
  group: string;
  block: string | null;
  accounts: Map<string, TemplateAccount>;
}

interface ReviewedPair {
  sourceName: string;
  targetCode: string;
}

type PairReview = { sourceCode: string; expectedName: string; actualNames: string[]; targetCode: string };

export interface Decisions {
  match?: Record<string, Record<string, string>>;
  assign?: Record<string, string>;
  templateNames?: Record<string, string>;
  blockNames?: Record<string, string>;
  include?: Record<string, string[]>;
  exclude?: Record<string, string[]>;
  add?: Record<string, (Pick<AccountFields, 'code' | 'name' | 'type'> & Partial<AccountFields>)[]>;
  rename?: Record<string, Record<string, string>>;
  override?: Record<string, Record<string, Partial<Pick<AccountFields, 'description' | 'reportCode' | 'taxName' | 'type'>>>>;
  xeroDefaultMap?: Record<string, Record<string, ReviewedPair>>;
  approvedAccounts?: Record<string, VerifiedAccount[]>;
  codes?: Record<string, Record<string, string>>;
  savedTemplateNames?: Record<string, string>;
  templateIds?: Record<string, string>;
}

export interface Options {
  familyThreshold: number;
  minFamily: number;
  blockMin: number;
  repeatMin: number;
}

export const DEFAULT_OPTIONS: Options = { familyThreshold: 0.45, minFamily: 3, blockMin: 20, repeatMin: 3 };

export function entityName(value: string): string {
  return value.trim().normalize('NFC');
}

function folded(value: string): string {
  return value.toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ');
}

function norm(value: string): string {
  return value.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokens(name: string): Set<string> {
  const words = name.toLowerCase().replace(/\(\d+\)/g, ' ').match(/[a-z]+/g) ?? [];
  return new Set(words.filter((word) => !STOP.has(word))
    .map((word) => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word));
}

function root(type: string, report: string): string {
  if (report) return report.split('.')[0];
  const kind = type.toLowerCase();
  return TYPE_ROOT.get(kind) ?? (kind.includes('asset') || kind === 'bank' ? 'ASS' : 'LIA');
}

function intersection<T>(a: Set<T>, b: Set<T>): T[] {
  return [...a].filter((item) => b.has(item));
}

function groupAt<K, V>(map: Map<K, V[]>, key: K, item: V): void {
  const rows = map.get(key) ?? [];
  rows.push(item);
  map.set(key, rows);
}

function top<K>(counts: Map<K, number>): K | undefined {
  let result: K | undefined;
  let max = -1;
  for (const [item, count] of counts) {
    if (count > max) {
      result = item;
      max = count;
    }
  }
  return result;
}

function clampedRatio(value: number, total: number): number {
  return new Decimal(value).dividedBy(Math.max(1, total)).toDecimalPlaces(3, Decimal.ROUND_HALF_EVEN).toNumber();
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return Boolean(input) && typeof input === 'object' && !Array.isArray(input);
}

function requireKnownKeys<T>(name: string, entries: Iterable<string>, reference: Map<string, T>, label: string) {
  const missing = [...entries].filter((entry) => !reference.has(entry)).sort();
  if (missing.length) throw new Error(`${name} refers to unknown ${label} "${missing[0]}"`);
}

function entityDecisions<T>(value: Record<string, T> | undefined, key: string): Map<string, T> {
  const entries = new Map<string, T>();
  for (const [name, decision] of Object.entries(value ?? {})) {
    const canonical = entityName(name);
    if (entries.has(canonical)) throw new Error(`${key} contains entity names that normalise to "${canonical}"`);
    entries.set(canonical, decision);
  }
  return entries;
}

function families(charts: Map<string, SourceRow[]>, threshold: number): string[][] {
  const pairs = new Map([...charts].map(([name, rows]) => [
    name, new Set(rows.filter(({ code }) => code).map(({ code, name }) => JSON.stringify([code, norm(name)]))),
  ]));
  const names = [...charts.keys()].sort();
  const parent = new Map(names.map((name) => [name, name]));
  function find(start: string): string {
    let name = start;
    while (parent.get(name) !== name) {
      const next = parent.get(parent.get(name)!)!;
      parent.set(name, next);
      name = next;
    }
    return name;
  }
  for (const [index, first] of names.entries()) {
    for (const second of names.slice(index + 1)) {
      const a = pairs.get(first)!;
      const b = pairs.get(second)!;
      const overlap = intersection(a, b).length;
      const union = a.size + b.size - overlap;
      if (union && overlap / union >= threshold) parent.set(find(first), find(second));
    }
  }
  const grouped = new Map<string, string[]>();
  for (const name of names) groupAt(grouped, find(name), name);
  return [...grouped.values()].sort((a, b) => b.length - a.length || compareText(a[0], b[0]));
}

function consensus(charts: Map<string, SourceRow[]>, members: string[], unregistered = new Set<string>()) {
  const byCode = new Map<string, { entity: string; row: SourceRow }[]>();
  for (const entity of members) {
    for (const row of charts.get(entity)!) {
      if (row.code) groupAt(byCode, row.code, { entity, row });
    }
  }
  const out = new Map<string, TemplateAccount>();
  for (const [code, pairs] of byCode) {
    const rows = pairs.map(({ row }) => row);
    const taxed = pairs.filter(({ entity }) => !unregistered.has(entity)).map(({ row }) => row);
    const count = new Set(pairs.map(({ entity }) => entity)).size;
    const mostCommon = (field: keyof SourceRow) => top(countBy(rows.map((row) => String(row[field]))))!;
    out.set(code, {
      code, name: mostCommon('name'), type: mostCommon('type'), reportCode: mostCommon('report'),
      taxName: top(countBy((taxed.length ? taxed : rows).map(({ tax }) => tax)))!,
      root: top(countBy(rows.map(({ type, report }) => root(type, report))))!,
      members: count, share: clampedRatio(count, members.length), names: new Set(rows.map(({ name }) => norm(name))).size,
      description: rows.find(({ description }) => description)?.description ?? '',
    });
  }
  return out;
}

function checkPairTargets(pairs: Record<string, string>, accounts: Map<string, TemplateAccount>, context: string) {
  const claimed = new Map<string, string>();
  for (const [source, target] of Object.entries(pairs)) {
    if (!accounts.has(target)) throw new Error(`${context}: source "${source}" has missing target code "${target}"`);
    const previous = claimed.get(target);
    if (previous) throw new Error(`${context}: source codes "${previous}" and "${source}" both claim "${target}"`);
    claimed.set(target, source);
  }
}

function defaultPairs(
  rowsByCode: Map<string, SourceRow[]>,
  reviewed: Record<string, ReviewedPair>,
  overrides: Record<string, string>,
) {
  const pairs = new Map<string, string>();
  const review: PairReview[] = [];
  for (const [source, pair] of Object.entries(reviewed)) {
    const rows = rowsByCode.get(source) ?? [];
    if (Object.hasOwn(overrides, source) || !rows.length) continue;
    if (rows.length === 1 && folded(entityName(rows[0].name)) === folded(entityName(pair.sourceName))) {
      pairs.set(source, pair.targetCode);
    } else {
      review.push({ sourceCode: source, expectedName: pair.sourceName, actualNames: rows.map(({ name }) => name), targetCode: pair.targetCode });
    }
  }
  return { pairs: Object.fromEntries(pairs), review };
}

function applyAccountEdits(accounts: Map<string, TemplateAccount>, template: string, decisions: Decisions): void {
  const renamed = decisions.rename?.[template] ?? {};
  const overridden = decisions.override?.[template] ?? {};
  const codes = [...new Set([...Object.keys(renamed), ...Object.keys(overridden)])].sort();
  const allowed = ['description', 'reportCode', 'taxName', 'type'];
  for (const code of codes) {
    const account = accounts.get(code);
    if (!account) throw new Error(`"${template}" has no row for missing source code "${code}"`);
    const edits = Object.hasOwn(overridden, code) ? overridden[code] : {};
    if (!isRecord(edits) || Object.entries(edits).some(([key, value]) => !allowed.includes(key) || typeof value !== 'string')) {
      throw new Error(`override for "${template}" code "${code}" must use text fields ${allowed.join(', ')}`);
    }
    const changes: Partial<AccountFields> = { ...edits };
    if (changes.reportCode !== undefined) changes.reportCode = changes.reportCode.trim().toUpperCase();
    if (changes.type !== undefined) {
      changes.type = changes.type.trim();
      if (!changes.type) throw new Error(`override for "${template}" code "${code}" needs a type`);
    }
    if (Object.hasOwn(renamed, code)) {
      const name = renamed[code];
      if (typeof name !== 'string' || !name.trim()) throw new Error(`rename for "${template}" code "${code}" needs a name`);
      changes.name = name.trim();
    }
    const updated = { ...account, ...changes };
    if ('type' in changes || 'reportCode' in changes) updated.root = root(updated.type, updated.reportCode);
    updated.reviewedChanges = [...new Set([...(account.reviewedChanges ?? []), ...Object.keys(changes)])].sort();
    accounts.set(code, updated);
  }
}

function verifiedAccounts(sourceAccounts: Map<string, TemplateAccount>, rows: VerifiedAccount[], context: string) {
  if (!Array.isArray(rows) || !rows.length) throw new Error(`${context} needs at least one verified account`);
  const accounts = new Map<string, TemplateAccount>();
  const savedCodes = new Set<string>();
  const fields = ['code', 'name', 'type', 'taxName', 'reportCode', 'description'] as const;
  for (const [index, row] of rows.entries()) {
    const where = `${context} row ${index + 1}`;
    if (!isRecord(row) || !Object.hasOwn(row, 'sourceCode') || fields.some((field) => typeof row[field] !== 'string')) {
      throw new Error(`${where} needs sourceCode and text fields ${fields.join(', ')}`);
    }
    const { sourceCode: source, code, name, type, taxName, reportCode, description } = row;
    if (!ACCOUNT_CODE.test(code) || !name.trim() || !type.trim()) {
      throw new Error(`${where} needs a valid saved code, name and type`);
    }
    if (source !== null && (typeof source !== 'string' || !sourceAccounts.has(source))) {
      throw new Error(`${where} refers to missing source code "${source}"`);
    }
    if (savedCodes.has(code)) throw new Error(`${where} contains duplicate saved code "${code}"`);
    const key = source ?? code;
    if (accounts.has(key)) throw new Error(`${where} contains duplicate source code "${key}"`);
    savedCodes.add(code);
    accounts.set(key, {
      ...(source === null ? { addedFrom: 'review' } : sourceAccounts.get(source)),
      code: key, name, type, taxName, reportCode, description, savedCode: code, root: root(type, reportCode),
    });
  }
  return accounts;
}

interface ReviewAccount {
  code: string;
  name: string;
  reportCode: string;
  type: string;
  tax: string;
}

interface CheckAccount extends ReviewAccount {
  candidate: { code: string; name: string };
  basis: 'report code' | 'name';
}

function fit(rows: SourceRow[], template: Map<string, TemplateAccount>, trustCodes: boolean, approved: Record<string, string>, review: Set<string>) {
  const byName = new Map<string, TemplateAccount[]>();
  const byReport = new Map<string, TemplateAccount[]>();
  const tokenIndex = [...template.values()].map((account) => ({ account, words: tokens(account.name) }));
  for (const account of template.values()) {
    groupAt(byName, norm(account.name), account);
    groupAt(byReport, account.reportCode, account);
  }
  const used = new Set<string>();
  const mapping = new Map<string, string>();
  const links: { row: SourceRow; account: TemplateAccount }[] = [];
  const checkAccounts: CheckAccount[] = [];
  const customAccounts: ReviewAccount[] = [];
  const sourceCounts = countBy(rows.map(({ code }) => code));
  const pending: SourceRow[] = [];
  const later: SourceRow[] = [];
  const result = { same: 0, renamed: 0, recoded: 0 };
  function link(row: SourceRow, account: TemplateAccount, kind: keyof typeof result): void {
    result[kind] += 1;
    used.add(account.code);
    if (row.code) mapping.set(row.code, account.code);
    links.push({ row, account });
  }

  // Reviewed pairs reserve their target accounts before any automatic links.
  for (const row of rows) {
    const target = Object.hasOwn(approved, row.code) ? template.get(approved[row.code]) : undefined;
    if (target && sourceCounts.get(row.code) === 1 && !used.has(target.code)) link(row, target, 'recoded');
    else pending.push(row);
  }
  for (const row of pending) {
    const account = trustCodes && sourceCounts.get(row.code) === 1 ? template.get(row.code) : undefined;
    if (account && account.addedFrom !== 'review' && !used.has(account.code) && account.root === root(row.type, row.report)) {
      link(row, account, norm(account.name) === norm(row.name) ? 'same' : 'renamed');
    } else {
      later.push(row);
    }
  }
  for (const row of later) {
    const kind = root(row.type, row.report);
    const names = (byName.get(norm(row.name)) ?? []).filter((account) => account.root === kind && !used.has(account.code));
    if (names.length === 1 && !review.has(row.code) && (!row.code || sourceCounts.get(row.code) === 1)) {
      link(row, names[0], 'recoded');
      continue;
    }
    const words = tokens(row.name);
    let best: TemplateAccount | undefined;
    let score = 0;
    for (const { account, words: accountWords } of tokenIndex) {
      if (used.has(account.code) || account.root !== kind || !words.size || !accountWords.size) continue;
      const overlap = intersection(words, accountWords).length;
      const similarity = overlap / (words.size + accountWords.size - overlap);
      if (similarity > score) {
        best = account;
        score = similarity;
      }
    }
    const twins = row.report.split('.').length >= 3
      ? (byReport.get(row.report) ?? []).filter((account) => !used.has(account.code))
      : [];
    const match = twins.length === 1 ? twins[0] : score >= 0.45 ? best : undefined;
    const entry = { code: row.code, name: row.name, type: row.type, tax: row.tax, reportCode: row.report };
    if (match) {
      checkAccounts.push({
        ...entry, candidate: { code: match.code, name: match.name },
        basis: twins.length === 1 ? 'report code' : 'name',
      });
    } else {
      customAccounts.push(entry);
    }
  }
  const unusedCodes = [...template.keys()].filter((code) => !used.has(code)).sort();
  return {
    accounts: rows.length, ...result, check: checkAccounts.length, custom: customAccounts.length,
    linkedShare: clampedRatio(result.same + result.renamed + result.recoded, rows.length),
    templateUnused: unusedCodes.length, checkAccounts, customAccounts, map: Object.fromEntries(mapping), links, unusedCodes,
  };
}

function groupTemplates(
  charts: Map<string, SourceRow[]>, options: Options, decisions: Decisions,
  standard: Set<string>, unregistered: Set<string>,
) {
  const allFamilies = families(charts, options.familyThreshold);
  const main = allFamilies.filter((family) => family.length >= options.minFamily
    && family.filter((entity) => standard.has(entity)).length < family.length / 2);
  const core = (members: string[]) => new Set([...consensus(charts, members)]
    .filter(([, account]) => account.share! >= 0.5).map(([code]) => code));

  // Fold a family with a shared base and a distinct set of extra accounts into its base family.
  const blocks = new Map<string, string[]>();
  const tags = new Map<string, string[]>();
  const folded = new Set<string[]>();
  for (const small of [...main].sort((a, b) => a.length - b.length)) {
    for (const big of [...main].sort((a, b) => b.length - a.length)) {
      if (big === small || big.length < small.length || folded.has(small) || folded.has(big)) continue;
      const bigAll = consensus(charts, big);
      const bigCore = core(big);
      const smallCore = core(small);
      if (intersection(bigCore, smallCore).length / Math.max(bigCore.size, 1) < 0.75) continue;
      const extra = [...smallCore].filter((code) => (bigAll.get(code)?.share ?? 0) < 0.1).sort();
      if (extra.length >= options.blockMin) {
        const key = `block-${blocks.size + 1}`;
        const codes = new Set(extra);
        blocks.set(key, extra);
        for (const entity of small) {
          if (charts.get(entity)!.filter(({ code }) => codes.has(code)).length >= 0.5 * extra.length) {
            groupAt(tags, entity, key);
          }
        }
      }
      big.push(...small);
      folded.add(small);
      break;
    }
  }

  const activeFamilies = main.filter((family) => !folded.has(family));
  const groups = new Map<string, Group>();
  const native = new Map<string, string>();
  for (const [index, family] of activeFamilies.entries()) {
    const familyCore = core(family);
    const members = family.filter((entity) =>
      intersection(familyCore, new Set(charts.get(entity)!.map(({ code }) => code))).length >= 0.5 * familyCore.size,
    );
    const roots = new Map<string, string[]>();
    for (const entity of members) {
      for (const row of charts.get(entity)!) {
        if (familyCore.has(row.code)) groupAt(roots, row.code, root(row.type, row.report));
      }
    }
    const floor = Math.max(2, new Decimal(members.length).times('0.05').toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).toNumber());
    const clashCodes = [...roots].filter(([, rows]) =>
      [...countBy(rows).values()].filter((count) => count >= floor).length >= 2,
    ).map(([code]) => code).sort();
    const clashes = new Set(clashCodes);
    const split = new Map<string, string[]>();
    for (const entity of members) {
      const votes = countBy(charts.get(entity)!.filter(({ code }) => clashes.has(code)).map(({ type, report }) => root(type, report)));
      groupAt(split, top(votes) ?? '-', entity);
    }
    if (clashCodes.length) split.delete('-');
    for (const [side, groupMembers] of [...split].sort(([, a], [, b]) => b.length - a.length)) {
      const owner = groupMembers.flatMap((entity) => charts.get(entity)!.flatMap(({ code, name, type, report }) =>
        clashes.has(code) || root(type, report) === 'EQU' ? [name.toLowerCase()] : [],
      )).join(' ');
      const hits = new Map([...FORM_HINTS].map(([name, pattern]) => [name, owner.match(pattern)?.length ?? 0]));
      const guess = clashCodes.length && [...hits.values()].some(Boolean) ? top(hits)! : 'Standard';
      const key = `family${index + 1}-${side}`.toLowerCase().replace(/-+$/, '');
      groups.set(key, {
        key, family: index + 1, members: groupMembers, clashCodes,
        suggestedName: decisions.templateNames?.[key] ?? guess, nameEvidence: Object.fromEntries(hits),
      });
      for (const entity of groupMembers) native.set(entity, key);
    }
  }

  const full = new Map([...groups].map(([key, group]) => [key, consensus(charts, group.members, unregistered)]));
  const base = new Map([...full].map(([key, accounts]) => [
    key, new Map([...accounts].filter(([, account]) => account.share! >= 0.5)),
  ]));
  for (const [key, group] of groups) {
    const accounts = base.get(key)!;
    for (const [other, sibling] of groups) {
      if (other === key || sibling.family !== group.family) continue;
      for (const [code, account] of base.get(other)!) {
        const mine = full.get(key)!.get(code);
        if (mine && !accounts.has(code) && mine.members! >= 2 && norm(mine.name) === norm(account.name)) {
          accounts.set(code, { ...mine, addedFrom: sibling.suggestedName });
        }
      }
    }
  }
  for (const [key, { suggestedName: name }] of groups) {
    const accounts = base.get(key)!;
    for (const code of decisions.include?.[name] ?? []) {
      const account = full.get(key)!.get(code);
      if (account) accounts.set(code, account);
    }
    for (const code of decisions.exclude?.[name] ?? []) accounts.delete(code);
    for (const extra of decisions.add?.[name] ?? []) {
      const { code, type } = extra;
      if (accounts.has(code)) throw new Error(`code ${code} is already in ${name}; choose a free code`);
      const reportCode = extra.reportCode ?? '';
      accounts.set(code, {
        code, name: extra.name, type, taxName: extra.taxName ?? '', reportCode, root: root(type, reportCode),
        members: 0, share: 0, names: 0, description: extra.description ?? '', addedFrom: 'decision',
      });
    }
  }

  const taken = new Set([...base.values()].flatMap((accounts) => [...accounts.keys()]));
  const blockRows = new Map<string, Map<string, TemplateAccount>>();
  const blockName = (key: string) => decisions.blockNames?.[key] ?? key;
  for (const [key, codes] of blocks) {
    const tagged = [...tags].filter(([, entries]) => entries.includes(key)).map(([entity]) => entity);
    const every = consensus(charts, tagged, unregistered);
    blockRows.set(key, new Map(codes.flatMap((code) => every.has(code) && !taken.has(code) ? [[code, every.get(code)!]] : [])));
  }

  const templates = new Map<string, Template>();
  for (const [key, { suggestedName }] of groups) {
    const accounts = base.get(key)!;
    applyAccountEdits(accounts, suggestedName, decisions);
    templates.set(suggestedName, { group: key, block: null, accounts });
    for (const [block, rows] of blockRows) {
      const name = `${suggestedName} – ${blockName(block)}`;
      const combined = new Map([...accounts, ...rows]);
      applyAccountEdits(combined, name, decisions);
      templates.set(name, { group: key, block, accounts: combined });
    }
  }
  return {
    groups, native, tags, templates, full, base, blockRows, blockName, blocks,
    families: allFamilies.filter((family) => !folded.has(family)).map((members) => ({
      members,
      kind: members.filter((entity) => standard.has(entity)).length >= members.length / 2
        ? 'xero-default' : activeFamilies.includes(members) ? 'template' : 'other',
    })),
  };
}

function approvedTemplateRows(templates: Map<string, Template>, decisions: Decisions): void {
  const { approvedAccounts } = decisions;
  if (approvedAccounts != null && !isRecord(approvedAccounts)) throw new Error('approvedAccounts must contain rows by template');
  for (const key of ['rename', 'override', 'xeroDefaultMap', 'approvedAccounts'] as const) {
    requireKnownKeys(key, Object.keys(decisions[key] ?? {}), templates, 'template');
  }
  for (const [name, rows] of Object.entries(approvedAccounts ?? {})) {
    const template = templates.get(name)!;
    template.accounts = verifiedAccounts(template.accounts, rows, `approvedAccounts for "${name}"`);
  }
  for (const [name, matches] of Object.entries(decisions.xeroDefaultMap ?? {})) {
    if (!isRecord(matches)) throw new Error(`xeroDefaultMap for "${name}" must contain pairs by source code`);
    for (const [source, pair] of Object.entries(matches)) {
      if (!source.trim() || !isRecord(pair) || Object.keys(pair).length !== 2
        || typeof pair.sourceName !== 'string' || !pair.sourceName.trim()
        || typeof pair.targetCode !== 'string' || !pair.targetCode.trim()) {
        throw new Error(`xeroDefaultMap for "${name}" needs sourceName and targetCode for "${source}"`);
      }
    }
    const pairs = Object.fromEntries(Object.entries(matches).map(([source, { targetCode }]) => [source, targetCode]));
    checkPairTargets(pairs, templates.get(name)!.accounts, `xeroDefaultMap for "${name}"`);
  }
}

function legalFormVotes(entity: string, rows: SourceRow[], groups: Map<string, Group>) {
  const votes = new Map<string, number>();
  for (const [key, { suggestedName }] of groups) {
    const pattern = FORM_HINTS.get(suggestedName);
    if (!pattern) continue;
    const count = rows.filter(({ name, type, report }) =>
      ['EQU', 'LIA'].includes(root(type, report)) && name.toLowerCase().match(pattern),
    ).length;
    const entityHint = ENTITY_HINTS.get(suggestedName)?.test(entity.toLowerCase()) ? 100 : 0;
    votes.set(key, count + entityHint);
  }
  return votes;
}

function chosenListedGroup(client: Client | undefined, groups: Map<string, Group>): string | undefined {
  const expected = LISTED_FORMS.get(client?.legalForm ?? '');
  return expected ? [...groups.values()].find(({ suggestedName }) => suggestedName.toLowerCase().includes(expected))?.key : undefined;
}

function decideTemplates(
  charts: Map<string, SourceRow[]>, banks: Map<string, number>, decisions: Decisions,
  clients: Map<string, Client>, standard: Set<string>, unregistered: Set<string>,
  structure: ReturnType<typeof groupTemplates>,
) {
  const { groups, native, tags, templates, blockName, blocks } = structure;
  const names = new Map([...groups].map(([key, { suggestedName }]) => [key, suggestedName]));
  const matches = entityDecisions(decisions.match, 'match');
  const assignments = entityDecisions(decisions.assign, 'assign');
  requireKnownKeys('match', matches.keys(), charts, 'chart');
  requireKnownKeys('assign', assignments.keys(), charts, 'chart');
  const report = [];
  for (const entity of [...charts.keys()].sort()) {
    const rows = charts.get(entity)!;
    const reviewed = matches.get(entity) ?? {};
    if (!isRecord(reviewed) || Object.entries(reviewed)
      .some(([source, target]) => !source || typeof target !== 'string' || !target)) {
      throw new Error(`match for "${entity}" needs a non-empty source and target code for each pair`);
    }
    const byCode = new Map<string, SourceRow[]>();
    for (const row of rows) groupAt(byCode, row.code, row);
    const scores = new Map<string, { fit: ReturnType<typeof fit>; reviewed: Record<string, string>; review: PairReview[] }>();
    for (const [name, template] of templates) {
      const firmMatches = decisions.xeroDefaultMap;
      const defaultMap = firmMatches?.[name] ?? firmMatches?.[names.get(template.group)!] ?? {};
      const { pairs, review } = standard.has(entity) ? defaultPairs(byCode, defaultMap, reviewed) : { pairs: {}, review: [] };
      const approved = { ...pairs, ...reviewed };
      const trust = !standard.has(entity) && native.get(entity) === template.group;
      scores.set(name, {
        fit: fit(rows, template.accounts, trust, approved, new Set(review.map(({ sourceCode }) => sourceCode))),
        reviewed: approved, review,
      });
    }

    const client = clients.get(entity);
    const listed = chosenListedGroup(client, groups);
    const entityTags = tags.get(entity) ?? [];
    const votes = legalFormVotes(entity, rows, groups);
    const effective = listed ? new Map([[listed, 1000]]) : votes;
    const highestVote = Math.max(0, ...effective.values());
    const ranked = [...scores].sort(([, a], [, b]) => b.fit.linkedShare - a.fit.linkedShare);
    let choice = assignments.get(entity);
    if (choice === undefined) {
      const expected = native.get(entity);
      if (expected) {
        choice = [...templates].find(([, { group, block }]) => group === expected && block === (entityTags[0] ?? null))?.[0];
      } else {
        choice = ranked.find(([name]) => {
          const { group, block } = templates.get(name)!;
          return (!block || entityTags.includes(block)) && (!highestVote || effective.get(group) === highestVote);
        })?.[0];
      }
    }
    if (choice === undefined) throw new Error(`No suitable template for "${entity}". Review the chart groups or assign a template.`);
    const template = templates.get(choice);
    if (!template) throw new Error(`assign for "${entity}" refers to unknown template "${choice}"`);
    if (decisions.approvedAccounts && !Object.hasOwn(decisions.approvedAccounts, choice)) {
      throw new Error(`assigned template "${choice}" for "${entity}" needs verified rows in approvedAccounts`);
    }
    const score = scores.get(choice)!;
    checkPairTargets(score.reviewed, template.accounts, `match for "${entity}" on "${choice}"`);
    for (const source of Object.keys(reviewed)) {
      if (byCode.get(source)?.length !== 1) throw new Error(`match for "${entity}" needs one source row with code "${source}"`);
    }
    const tier = standard.has(entity) ? 'xero-default' : native.has(entity) ? 'native' : score.fit.linkedShare >= 0.7 ? 'recoded' : 'other';
    const partial = new Map<string, number>();
    for (const [block, codes] of blocks) {
      if (entityTags.includes(block)) continue;
      const set = new Set(codes);
      const count = rows.filter(({ code }) => set.has(code)).length;
      if (count >= 5) partial.set(blockName(block), count);
    }
    const runner = ranked.find(([name]) => name !== choice);
    report.push({
      entity, template: choice, tier, bankAccounts: banks.get(entity) ?? 0, likelyNotGstRegistered: unregistered.has(entity),
      ...score.fit,
      ...(score.review.length ? { xeroDefaultMapReview: score.review } : {}),
      runnerUp: runner ? { template: runner[0], linkedShare: runner[1].fit.linkedShare } : null,
      formEvidence: native.has(entity) ? null : Object.fromEntries([...votes].map(([key, value]) => [names.get(key)!, value])),
      formUnclear: !native.has(entity) && groups.size > 1 && !listed && (!highestVote
        || [...votes.values()].filter((count) => count === highestVote).length > 1),
      listed: client ?? null,
      formConflict: Boolean(client?.legalForm) && listed !== template.group,
      gstConflict: client?.gstRegistered != null && client.gstRegistered === unregistered.has(entity),
      partialBlocks: Object.fromEntries(partial),
    });
  }
  return report;
}

function listAccounts(accounts: Map<string, TemplateAccount>) {
  return [...accounts.values()].sort((a, b) => compareText(a.code, b.code)).map(({ root: _root, savedCode: _savedCode, ...account }) => account);
}

function siblingRelations(groups: Map<string, Group>, base: Map<string, Map<string, TemplateAccount>>) {
  const relations = [];
  const keys = [...groups.keys()].sort();
  for (const [index, first] of keys.entries()) {
    for (const second of keys.slice(index + 1)) {
      const a = groups.get(first)!;
      const b = groups.get(second)!;
      const firstRows = base.get(first)!;
      const secondRows = base.get(second)!;
      const shared = [...firstRows.keys()].filter((code) => secondRows.has(code)).sort();
      const same = shared.filter((code) => firstRows.get(code)!.root === secondRows.get(code)!.root);
      const drift = [];
      for (const code of same) {
        for (const field of ['name', 'type', 'taxName', 'reportCode'] as const) {
          const left = firstRows.get(code)![field];
          const right = secondRows.get(code)![field];
          if (field === 'name' ? norm(left) !== norm(right) : left !== right) {
            drift.push({ code, field, [a.suggestedName]: left, [b.suggestedName]: right });
          }
        }
      }
      relations.push({
        a: a.suggestedName, b: b.suggestedName, sameFamily: a.family === b.family,
        shared: same.length, clash: shared.filter((code) => !same.includes(code)),
        onlyA: firstRows.size - shared.length, onlyB: secondRows.size - shared.length, drift,
      });
    }
  }
  return relations;
}

export function analyseCharts(
  charts: Map<string, SourceRow[]>,
  banks: Map<string, number>,
  options: Options,
  decisions: Decisions,
  clients = new Map<string, Client>(),
) {
  if (!Number.isFinite(options.familyThreshold) || options.familyThreshold < 0 || options.familyThreshold > 1
    || [options.minFamily, options.blockMin, options.repeatMin].some((count) => !Number.isInteger(count) || count < 1)) {
    throw new Error('Use a family threshold from 0 to 1 and positive whole-number counts');
  }
  const unregistered = new Set<string>();
  const standard = new Set<string>();
  for (const [entity, rows] of charts) {
    const profitRows = rows.filter(({ type, report }) => ['REV', 'EXP'].includes(root(type, report)));
    if (profitRows.length && profitRows.filter(({ tax }) => tax.toLowerCase() === 'no gst').length / profitRows.length > 0.9) {
      unregistered.add(entity);
    }
    if (rows.filter(({ code, name }) => norm(name) === XERO_DEFAULT.get(code)).length >= 0.6 * XERO_DEFAULT.size) {
      standard.add(entity);
    }
  }
  const structure = groupTemplates(charts, options, decisions, standard, unregistered);
  const { groups, templates, full, base, tags, blocks, blockRows, blockName } = structure;
  approvedTemplateRows(templates, decisions);
  const report = decideTemplates(charts, banks, decisions, clients, standard, unregistered, structure);
  const assigned = countBy(report.map(({ template }) => template));

  const repeats = new Map<string, { entity: string; template: string; account: ReviewAccount }[]>();
  for (const { entity, template, customAccounts } of report) {
    for (const account of customAccounts) {
      const key = `${[...tokens(account.name)].sort().join(' ')}|${account.reportCode.split('.')[0]}`;
      groupAt(repeats, key, { entity, template, account });
    }
  }
  const recurringCustom = [...repeats.values()].flatMap((rows) => {
    const unique = new Set(rows.map(({ entity }) => entity));
    if (unique.size < options.repeatMin) return [];
    const first = new Map(rows.map(({ entity, template }) => [entity, template]));
    return [{
      name: top(countBy(rows.map(({ account }) => account.name))), entities: unique.size,
      codes: [...new Set(rows.map(({ account }) => account.code))].sort(),
      reportCode: top(countBy(rows.map(({ account }) => account.reportCode))),
      byTemplate: Object.fromEntries(countBy(first.values())),
    }];
  }).sort((a, b) => b.entities - a.entities);

  const savedCodes = new Map([...templates].map(([name, { accounts, group }]) => [
    name,
    decisions.approvedAccounts && Object.hasOwn(decisions.approvedAccounts, name)
      ? Object.fromEntries([...accounts].map(([code, { savedCode }]) => [code, savedCode!]))
      : decisions.codes?.[name] ?? decisions.codes?.[groups.get(group)!.suggestedName] ?? {},
  ]));
  const entityReport = report.map(({ links, ...item }) => {
    const table = savedCodes.get(item.template)!;
    const saved = (code: string) => Object.hasOwn(table, code) ? table[code] : code;
    const map = Object.fromEntries(Object.entries(item.map).map(([source, target]) => [source, saved(target)]));
    const unusedCodes = item.unusedCodes.map(saved);
    const checkAccounts = item.checkAccounts.map((account) => ({
      ...account, candidate: { ...account.candidate, code: saved(account.candidate.code) },
    }));
    return {
      ...item, map, unusedCodes, checkAccounts,
      codeMap: {
        version: 1, entity: item.entity,
        template: {
          name: decisions.savedTemplateNames?.[item.template] ?? item.template,
          id: decisions.templateIds?.[item.template] ?? null,
        },
        tier: item.tier, legalFormUnclear: item.formUnclear, likelyNotGstRegistered: item.likelyNotGstRegistered,
        map, names: links.flatMap(({ row, account }) => norm(row.name) !== norm(account.name)
          ? [{ code: saved(account.code), templateName: account.name, xeroName: row.name }] : []),
        mappedCodes: links.flatMap(({ row, account }) => row.code && row.code !== saved(account.code)
          ? [{ code: saved(account.code), xeroCode: row.code, fitsMappedCode: MAPPED_CODE.test(row.code) }] : []),
        check: checkAccounts, custom: item.customAccounts, unused: unusedCodes,
      },
    };
  });

  const total = report.reduce((sum, { accounts }) => sum + accounts, 0);
  const linked = report.reduce((sum, { same, renamed, recoded }) => sum + same + renamed + recoded, 0);
  return {
    summary: {
      entities: charts.size, accounts: total, bankAccounts: [...banks.values()].reduce((sum, n) => sum + n, 0),
      linkedShare: clampedRatio(linked, total),
      check: report.reduce((sum, { check }) => sum + check, 0), custom: report.reduce((sum, { custom }) => sum + custom, 0),
      templatesUsed: Object.fromEntries(assigned), tiers: Object.fromEntries(countBy(report.map(({ tier }) => tier))),
    },
    families: structure.families, groups: [...groups.values()],
    blocks: [...blocks.keys()].map((key) => ({
      key, name: blockName(key), accounts: blockRows.get(key)!.size,
      entities: [...tags].filter(([, entries]) => entries.includes(key)).map(([entity]) => entity).sort(),
      sample: [...blockRows.get(key)!.values()].slice(0, 12).map(({ name }) => name),
    })),
    templates: [...templates].flatMap(([name, { group, block, accounts }]) => {
      if (!assigned.has(name)) return [];
      const members = report.filter(({ template }) => template === name);
      return [{
        name, group, block: block && blockName(block), entities: assigned.get(name), accountCount: accounts.size,
        listedForms: Object.fromEntries(countBy(members.flatMap(({ listed }) => listed?.legalForm || []))),
        listedIndustries: Object.fromEntries(countBy(members.flatMap(({ listed }) => listed?.industry || []))),
        accounts: listAccounts(accounts),
      }];
    }),
    blockAccounts: Object.fromEntries([...blockRows].map(([key, rows]) => [blockName(key), listAccounts(rows)])),
    codesProsaicWillReplace: Object.fromEntries([...templates].flatMap(([name, { accounts }]) =>
      assigned.has(name) ? [[name, [...accounts.keys()].filter((code) => !/^[0-9.]+$/.test(code)).sort()]] : [],
    )),
    minorityAccounts: Object.fromEntries([...groups].map(([key, { suggestedName }]) => [
      suggestedName, [...full.get(key)!.values()].filter(({ code, members }) => !base.get(key)!.has(code) && members! >= 2)
        .sort((a, b) => compareText(a.code, b.code)),
    ])),
    relations: siblingRelations(groups, base), recurringCustom, entityReport,
  };
}
