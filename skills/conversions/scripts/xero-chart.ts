import { parse } from 'csv-parse/sync';
import { Decimal } from 'decimal.js';
import { day, label, money, text, type SavedAccount, type TrialBalanceRow } from './read-xero-exports.ts';

export type Country = 'NZ' | 'AU';

export interface SourceAccount {
  code: string;
  name: string;
  type: string;
  reportCode?: string;
  taxName?: string;
  description?: string;
}

export interface ChartExport {
  accounts: SourceAccount[];
  hasReportCodeColumn: boolean;
}

export interface TemplateAccount extends SavedAccount {
  id?: string;
  isIncluded?: boolean;
  isSystem?: boolean;
  taxCodeValue?: string | null;
}

interface Pagination {
  currentPage: number;
  pageSize: number;
  totalPages: number;
  totalCount: number;
}

export interface TemplatePage {
  templateUpdatedAt: string;
  pagination: Pagination;
  data: TemplateAccount[];
}

export interface ChartPage {
  pagination: Pagination;
  data?: TemplateAccount[] | { accounts?: TemplateAccount[] };
  accounts?: TemplateAccount[];
}

interface ReportPlacement {
  groupKey?: string | null;
  categoryKey?: string | null;
}

interface ProposalAccount extends ReportPlacement {
  row: number;
  sourceCode?: string | null;
  name: string;
  source: string;
  taxCode?: string | null;
}

export interface ChartProposal {
  country: Country;
  accounts: ProposalAccount[];
}

export interface ReportMappings {
  country: Country;
  mappings: Record<string, ReportPlacement>;
}

export interface CodeMap {
  version: number;
  entity?: string;
  template?: { id?: string | null; name?: string | null } | null;
  tier?: string;
  legalFormUnclear?: boolean;
  likelyNotGstRegistered?: boolean;
  map: Record<string, string>;
  check?: { code: string }[];
  custom?: { code: string }[];
  unused?: unknown[];
  names?: unknown[];
  mappedCodes?: { fitsMappedCode?: boolean }[];
}

type Envelope<T> = T | { data: T };

const REQUIRED_ROLES = ['ACCOUNTS_RECEIVABLE', 'GST', 'HISTORICAL_ADJUSTMENT', 'RETAINED_EARNINGS', 'ROUNDING'];
const ZERO = new Decimal(0);

export function unwrapData<T extends object>(value: Envelope<T>): T {
  return 'data' in value ? value.data : value;
}

export function countBy<T>(items: Iterable<T>): Map<T, number> {
  const tally = new Map<T, number>();
  for (const item of items) tally.set(item, (tally.get(item) ?? 0) + 1);
  return tally;
}

function csvRecords(
  content: string | Uint8Array,
  aliases: Record<string, readonly [readonly string[], boolean]>,
  source: string,
) {
  const [headers = [], ...rows]: string[][] = parse(
    typeof content === 'string' ? content : Buffer.from(content),
    { bom: true, relax_column_count: true },
  );
  const normalized = new Map(headers.map((name, index) => [label(name), index]));
  const columns = new Map<string, number>();
  for (const [key, [names, required]] of Object.entries(aliases)) {
    const columnsFound = names.filter((name) => normalized.has(name));
    if (!columnsFound.length && required) throw new Error(`${source}: missing ${key} column`);
    if (columnsFound.length) columns.set(key, normalized.get(columnsFound[0])!);
  }
  return {
    columns,
    rows: rows.map((row) => Object.fromEntries([...columns].map(([key, index]) => [key, text(row[index])]))),
  };
}

export function parseChart(content: string | Uint8Array, source = 'Chart export') {
  const { columns, rows } = csvRecords(content, {
    code: [['code', 'accountcode'], true],
    reportCode: [['reportcode', 'reportingcode'], false],
    name: [['name', 'accountname'], true],
    type: [['type', 'accounttype'], true],
    taxName: [['taxcode', 'taxname', 'taxrate'], false],
    description: [['description'], false],
  }, source);
  const accounts = rows.filter((row) => Object.values(row).some(Boolean)) as unknown as SourceAccount[];
  if (!accounts.length || accounts.some(({ name, type }) => !name || !type)) {
    throw new Error('Supply a non-empty chart export with an account name and type on every row');
  }
  const numbersWhere = (predicate: (row: SourceAccount) => boolean) => accounts.flatMap((row, index) =>
    predicate(row) ? [index + 1] : [],
  );
  const counts = countBy(accounts.map(({ code }) => code).filter(Boolean));
  const hasReportCodeColumn = columns.has('reportCode');
  return {
    hasReportCodeColumn, accounts,
    countsByType: Object.fromEntries(countBy(accounts.map(({ type }) => type))),
    bankRows: numbersWhere(({ type }) => type.toLowerCase() === 'bank'),
    blankCodeRows: numbersWhere(({ code }) => !code),
    nonNumericCodeRows: numbersWhere(({ code }) => Boolean(code) && !/^[0-9.]+$/.test(code)),
    duplicateCodes: [...counts].filter(([, count]) => count > 1).map(([code]) => code).sort(),
    blankReportCodeRows: hasReportCodeColumn ? numbersWhere(({ reportCode }) => !reportCode) : [],
  };
}

const ASSET_FIELDS = [
  'AssetName', 'AssetNumber', 'AssetStatus', 'PurchaseDate', 'PurchasePrice',
  'AssetType', 'Description', 'Book_DepreciationMethod', 'Book_Rate',
  'Book_EffectiveLife', 'Book_ResidualValue', 'Book_CostLimit',
  'AccumulatedDepreciation', 'DepreciationToDate', 'Book_BookValue',
];
const REQUIRED_ASSET_FIELDS = new Set([
  'AssetName', 'AssetNumber', 'AssetStatus', 'PurchaseDate', 'PurchasePrice',
  'AssetType', 'Book_DepreciationMethod', 'AccumulatedDepreciation', 'DepreciationToDate',
]);
const REGULAR_DEPRECIATION = new Set(['straight line', 'diminishing value']);
const NO_DEPRECIATION = new Set(['none', 'no depreciation']);
const FULL_DEPRECIATION = new Set(['full depreciation at purchase', 'full depreciation', 'full']);

export function parseAssetRegister(content: string | Uint8Array, asAt: string, source = 'Fixed asset register') {
  asAt = day(asAt);
  const aliases = Object.fromEntries(ASSET_FIELDS.map((field) => [field, [[label(field)], REQUIRED_ASSET_FIELDS.has(field)] as const]));
  const { rows } = csvRecords(content, aliases, source);
  const included = [];
  const excluded = [];
  const warnings = [];
  const types = new Map<string, Map<string, { method: string; rate: string; life: string }>>();
  let cost = ZERO;
  let accumulated = ZERO;
  let openingValue = ZERO;
  for (const [index, row] of rows.entries()) {
    if (!Object.values(row).some(Boolean)) continue;
    const number = index + 1;
    const context = `Register row ${number}`;
    if (row.PurchaseDate) row.PurchaseDate = day(row.PurchaseDate);
    if (row.DepreciationToDate) row.DepreciationToDate = day(row.DepreciationToDate);
    const reasons = [];
    if (row.AssetStatus.toLowerCase() !== 'registered') reasons.push(row.AssetStatus || 'Missing status');
    if (row.PurchaseDate > asAt) reasons.push('Purchased after balance date');
    if (reasons.length) {
      excluded.push({ row: number, reasons, ...row });
      continue;
    }

    const issues = [];
    const method = row.Book_DepreciationMethod.toLowerCase();
    if (FULL_DEPRECIATION.has(method)) issues.push('Fully depreciated at purchase is unsupported');
    else if (!REGULAR_DEPRECIATION.has(method) && !NO_DEPRECIATION.has(method)) {
      issues.push('Unknown or unsupported depreciation method');
    }
    if (!NO_DEPRECIATION.has(method) && row.DepreciationToDate !== asAt) {
      issues.push('DepreciationToDate differs from the balance date');
    }
    if (!row.PurchaseDate || !row.AssetNumber || !row.AssetType || !row.PurchasePrice) {
      issues.push('Missing purchase date, asset number, asset type or cost');
    }
    const original = money(row.PurchasePrice, context);
    const claimed = money(row.AccumulatedDepreciation, context);
    const opening = original.minus(claimed);
    if (row.Book_BookValue && !money(row.Book_BookValue, context).equals(opening)) {
      issues.push('Exported book value differs from cost less accumulated depreciation');
    }
    const life = row.Book_EffectiveLife ?? '';
    const rate = row.Book_Rate ?? '';
    if (life && !new Decimal(life).isInteger()) issues.push('Fractional or invalid useful life');
    if (REGULAR_DEPRECIATION.has(method) && Boolean(rate) === Boolean(life)) {
      issues.push('Expected exactly one depreciation rate or useful life');
    }
    if (row.Book_CostLimit && !money(row.Book_CostLimit, context).isZero()) {
      issues.push('Cost limit needs review before import');
    }
    if (original.isNegative() || claimed.isNegative() || opening.isNegative()) {
      issues.push('Invalid cost or accumulated depreciation');
    }
    if (issues.length) warnings.push({ row: number, assetNumber: row.AssetNumber, issues });
    const settings = types.get(row.AssetType) ?? new Map();
    const setting = { method: row.Book_DepreciationMethod, rate, life };
    settings.set(JSON.stringify(Object.values(setting)), setting);
    types.set(row.AssetType, settings);
    included.push({ row: number, ...row, openingValue: opening.toFixed(2) });
    cost = cost.plus(original);
    accumulated = accumulated.plus(claimed);
    openingValue = openingValue.plus(opening);
  }
  return {
    asAt, rows: included, excluded, warnings,
    assetTypes: [...types.keys()].sort().map((name) => ({
      name,
      settings: [...types.get(name)!.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        .map(([, setting]) => setting),
    })),
    totals: {
      cost: cost.toFixed(2), accumulatedDepreciation: accumulated.toFixed(2), openingValue: openingValue.toFixed(2),
    },
  };
}

function checkPages(pages: Pagination[], count: number, name: string): void {
  const expected = pages[0];
  const numbers = pages.map((page) => page.currentPage).sort((a, b) => a - b);
  if (numbers.length !== Math.max(1, expected.totalPages)
    || numbers.some((page, index) => page !== index + 1)
    || count !== expected.totalCount
    || pages.some((page) => page.pageSize !== expected.pageSize || page.totalCount !== expected.totalCount
      || page.totalPages !== expected.totalPages)) {
    throw new Error(`Supply all ${name} pages once, using the same page size`);
  }
}

export function templateAccounts(pages: TemplatePage[]): TemplateAccount[] {
  if (!pages.length) throw new Error('Supply saved get_chart_template pages');
  if (pages.some((page) => page.templateUpdatedAt !== pages[0].templateUpdatedAt)) {
    throw new Error('Read all pages again from the same template version');
  }
  const accounts = pages.flatMap((page) => page.data);
  checkPages(pages.map((page) => page.pagination), accounts.length, 'template');
  return accounts.filter(({ isIncluded }) => isIncluded !== false);
}

export function chartAccounts(pages: ChartPage[]): TemplateAccount[] {
  if (!pages.length || pages.some((page) => !page?.pagination)) {
    throw new Error('Supply saved list_chart_accounts pages with pagination');
  }
  const rows = pages.flatMap((page) => Array.isArray(page.data) ? page.data : page.data?.accounts ?? page.accounts ?? []);
  if (!rows.length) throw new Error('Supply the saved chart accounts');
  checkPages(pages.map((page) => page.pagination), rows.length, 'chart account');
  const accounts = new Map<string, TemplateAccount>();
  for (const row of rows) {
    const key = row.id || row.code;
    if (!accounts.has(key)) accounts.set(key, row);
  }
  return [...accounts.values()];
}

export function validateCodeMap(value: unknown): CodeMap {
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1
    || !('map' in value) || !value.map || typeof value.map !== 'object' || Array.isArray(value.map)) {
    throw new Error('The code map must be a version 1 file with a map object');
  }
  return value as CodeMap;
}

function indexedAccounts(saved: TemplateAccount[], field: 'code' | 'mappedCode') {
  const index = new Map<string, number[]>();
  for (const [number, account] of saved.entries()) {
    const key = account[field];
    if (!key) continue;
    const numbers = index.get(key) ?? [];
    numbers.push(number);
    index.set(key, numbers);
  }
  return index;
}

export function savedPlacement(account: TemplateAccount) {
  return 'reportGroupKey' in account
    ? { groupKey: account.reportGroupKey ?? null, categoryKey: account.reportCategoryKey ?? null }
    : { groupKey: account.reportGroup?.key ?? null, categoryKey: account.reportCategory?.key ?? null };
}

export function checkChartTemplate(
  chart: ChartExport,
  proposalInput: Envelope<ChartProposal>,
  saved: TemplateAccount[],
  mappingsInput?: Envelope<ReportMappings> | null,
  codeMap?: CodeMap | null,
) {
  if (!chart.hasReportCodeColumn) throw new Error('Supply a Chart of Accounts export with the Report Code column');
  const proposal = unwrapData(proposalInput);
  const mappings = mappingsInput ? unwrapData(mappingsInput) : null;
  if (!chart.accounts.length || chart.accounts.length !== proposal.accounts.length) {
    throw new Error('The proposal does not match the chart export');
  }
  if (mappings && mappings.country !== proposal.country) {
    throw new Error('Use report mappings from the same country as the chart proposal');
  }

  const byCode = indexedAccounts(saved, 'code');
  const byAlias = indexedAccounts(saved, 'mappedCode');
  const mapping = new Map(Object.entries(codeMap?.map ?? {}));
  const reserved = new Set(mapping.values());
  const custom = new Set((codeMap?.custom ?? []).map(({ code }) => code));
  const review = new Set((codeMap?.check ?? []).map(({ code }) => code));
  let bankRowsSkipped = 0;
  const candidates = chart.accounts.flatMap((row, index) => {
    const proposed = proposal.accounts[index];
    const { code, name, type } = row;
    if (proposed.row !== index + 1 || (proposed.sourceCode || '') !== code || proposed.name !== name) {
      throw new Error(`Row ${index + 1}: the proposal does not match the chart export`);
    }
    if (type.toLowerCase() === 'bank') {
      bankRowsSkipped += 1;
      return [];
    }
    let found: number[] = [];
    const mappedCode = mapping.get(code);
    if (code && mappedCode !== undefined) found = byCode.get(mappedCode) ?? [];
    else if (code && codeMap?.tier !== 'xero-default' && !custom.has(code) && !review.has(code)) {
      found = (byCode.get(code) ?? byAlias.get(code) ?? []).filter((index) => !reserved.has(saved[index].code));
    }
    return [{ row, proposed, found }];
  });
  const sourceCounts = countBy(candidates.map(({ row }) => row.code));
  const claims = countBy(candidates.flatMap(({ found }) => found));
  const roles = new Set(saved.map(({ systemRole }) => systemRole));
  const missing = [];
  const ambiguous = [];
  const expectedCustom = [];
  const expectedCheck = [];
  const placementDiffs = [];
  const placementUnverified = [];
  const taxMismatches = [];
  const taxUnverified = [];
  const ownerMismatches = [];
  let matched = 0;
  for (const { row, proposed, found } of candidates) {
    const { code, type } = row;
    const source = { row: proposed.row, code, name: row.name };
    if (found.length > 1 || (code && (sourceCounts.get(code) ?? 0) > 1)
      || found.some((index) => (claims.get(index) ?? 0) > 1)) {
      ambiguous.push({ ...source, templateCodes: found.map((index) => saved[index].code) });
      continue;
    }
    if (!found.length) {
      if (mapping.has(code)) missing.push({ ...source, expectedTemplateCode: mapping.get(code) });
      else if (custom.has(code)) expectedCustom.push(source);
      else if (review.has(code)) expectedCheck.push(source);
      else missing.push(source);
      continue;
    }

    matched += 1;
    const template = saved[found[0]];
    const match = { ...source, templateCode: template.code };
    const templatePlacement = savedPlacement(template);
    const templateGroup = templatePlacement.groupKey ?? '';
    if ((label(type) === 'equity' && templateGroup.startsWith('lia'))
      || (label(type).includes('liabilit') && templateGroup.startsWith('equ'))) {
      ownerMismatches.push({ ...match, xeroType: type, templateGroup });
    }
    const tax = { ...match, xeroTax: row.taxName ?? null, expected: proposed.taxCode ?? null, template: template.taxCodeValue ?? null };
    if (!tax.expected) taxUnverified.push(tax);
    else if (tax.expected !== tax.template) taxMismatches.push(tax);

    const reportCode = row.reportCode || '';
    const reportMapping = mappings?.mappings[reportCode.toUpperCase()];
    const placement = reportMapping ?? proposed;
    const report = {
      ...match, xeroReportCode: reportCode || null,
      expected: { groupKey: placement.groupKey ?? null, categoryKey: placement.categoryKey ?? null },
      template: templatePlacement, source: reportMapping ? 'reportCode' : proposed.source,
    };
    if (report.source === 'fallback' || report.source === 'none') placementUnverified.push(report);
    if (placement.groupKey && (report.expected.groupKey !== templatePlacement.groupKey
      || report.expected.categoryKey !== templatePlacement.categoryKey)) placementDiffs.push(report);
  }
  return {
    coverage: { xeroAccounts: candidates.length, matched, bankRowsSkipped },
    missing, ambiguous, expectedCustom, expectedCheck,
    extra: saved.flatMap(({ code, name, systemRole, isSystem }, index) =>
      !claims.has(index) && !systemRole && !isSystem ? [{ code, name }] : [],
    ),
    placementDiffs, placementUnverified, taxMismatches, taxUnverified,
    missingRoles: REQUIRED_ROLES.filter((role) => !roles.has(role)),
    codeMapUsed: Boolean(codeMap),
    wrongTemplate: {
      stop: ownerMismatches.length >= 3,
      rule: '3 or more matched accounts are equity on one side and a liability on the other',
      accounts: ownerMismatches,
    },
  };
}

export function checkCodeMap(
  codeMap: CodeMap,
  entity: string,
  chart?: ChartExport | null,
  saved?: TemplateAccount[] | null,
  trial?: { rows: TrialBalanceRow[] } | null,
) {
  const mapping = new Map(Object.entries(codeMap.map));
  const check = new Set((codeMap.check ?? []).map(({ code }) => code));
  const custom = new Set((codeMap.custom ?? []).map(({ code }) => code));
  const checks = {
    versionOk: codeMap.version === 1,
    entityOk: Boolean(entity) && label(codeMap.entity) === label(entity),
    templateId: codeMap.template?.id ?? null, templateName: codeMap.template?.name ?? null,
    tier: codeMap.tier ?? null, legalFormUnclear: Boolean(codeMap.legalFormUnclear),
    likelyNotGstRegistered: Boolean(codeMap.likelyNotGstRegistered),
  };
  const fallback = [];
  if (!checks.entityOk) fallback.push('entity name does not match this client');
  if (!checks.templateId) fallback.push('template id is null: find the template by name and confirm it with the accountant');
  const counts = countBy(mapping.values());
  const repeated = [...counts].filter(([, count]) => count > 1).map(([code]) => code).sort();
  if (repeated.length) fallback.push('multiple Xero codes claim the same template code');
  const seen = new Set(saved?.map(({ code }) => code));
  const missing = saved ? [...counts.keys()].filter((code) => !seen.has(code)).sort() : [];
  if (missing.length) fallback.push('template changed after the file was written');
  const newInXero = chart?.accounts.flatMap(({ code, name, type }) =>
    type.toLowerCase() !== 'bank' && code && !mapping.has(code) && !check.has(code) && !custom.has(code)
      ? [{ code, name, type }] : [],
  );
  const unavailable = new Set([...missing, ...repeated]);
  const eligible = new Map([...mapping].filter(([, target]) => checks.entityOk && !unavailable.has(target)));
  const sources = countBy((trial?.rows ?? []).filter(({ type }) => type.toLowerCase() !== 'bank').map(({ code }) => code));
  const mappingSeed = new Map<string, string>();
  const customRows = [];
  const checkRows = [];
  const bankRows = [];
  const unresolvedRows = [];
  for (const { key, code, name, type } of trial?.rows ?? []) {
    const expected = eligible.get(code);
    if (type.toLowerCase() === 'bank' || !code) bankRows.push({ key, name });
    else if (expected !== undefined && sources.get(code) === 1) mappingSeed.set(key, expected);
    else if (checks.entityOk && custom.has(code) && !mapping.has(code)) customRows.push({ key, code, name });
    else if (checks.entityOk && check.has(code)) checkRows.push({ key, code, name });
    else unresolvedRows.push({ key, code, name });
  }
  return {
    checks: {
      ...checks,
      ...(repeated.length ? { templateCodesClaimedTwice: repeated } : {}),
      ...(saved ? { templateCodesMissing: missing } : {}),
    },
    fallback, ...(chart ? { newInXero } : {}),
    counts: {
      linked: mapping.size, check: check.size, custom: custom.size, unused: codeMap.unused?.length ?? 0,
      names: codeMap.names?.length ?? 0, mappedCodes: codeMap.mappedCodes?.length ?? 0,
      mappedCodesThatDoNotFit: codeMap.mappedCodes?.filter(({ fitsMappedCode }) => !fitsMappedCode).length ?? 0,
    },
    ...(trial ? { mappingSeed: Object.fromEntries(mappingSeed), customRows, checkRows, bankRows, unresolvedRows } : {}),
    isTrusted: !fallback.length && !newInXero?.length,
  };
}

interface CategoryResult {
  groups: { id: string; key: string; name: string; isAssignable?: boolean; allowGroupOnly?: boolean }[];
  categories: { key: string; name: string; allowedGroupIds?: string[]; defaultGroupId?: string }[];
}

export function reportCategories(input: Envelope<CategoryResult>, group?: string, find?: string) {
  const report = unwrapData(input);
  const groups = new Map(report.groups.map((entry) => [entry.id, entry]));
  const words = find?.toLowerCase().trim().split(/\s+/).filter(Boolean) ?? [];
  const categories = report.categories.map((category) => ({
    key: category.key, name: category.name,
    groups: (category.allowedGroupIds ?? []).flatMap((id) => groups.get(id)?.key ?? []),
    defaultGroup: (category.defaultGroupId && groups.get(category.defaultGroupId)?.key) || null,
  })).filter((category) => (!group || category.groups.includes(group))
    && words.every((word) => category.name.toLowerCase().includes(word) || category.key.includes(word)));
  return {
    groups: report.groups.map(({ key, name, isAssignable, allowGroupOnly }) => ({
      key, name, assignable: isAssignable ?? null, groupOnly: allowGroupOnly ?? null,
    })),
    categoryCount: categories.length,
    categories: group || find ? categories : [],
  };
}
