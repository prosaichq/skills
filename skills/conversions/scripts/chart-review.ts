import { createHash } from 'node:crypto';
import type { Country } from './xero-chart.ts';

export type ReviewRow = [
  tab: string, rowId: string, code: string, name: string, taxCode: string | null, groupKey: string | null,
  categoryKey: string | null, sourceCode: string, note: string, systemRole?: string | null, description?: string | null,
];

export interface ReviewTab {
  s: string;
  n?: string;
  country?: Country;
  workspaceId?: string | null;
}

interface Account {
  code: string;
  name: string;
  type: string;
  taxName?: string | null;
  reportCode?: string;
  description?: string;
  addedFrom?: string;
  reviewedChanges?: string[];
}

interface Analysis {
  templates: { name: string; accounts: Account[] }[];
  entityReport?: { entity: string; template: string }[];
}

interface Decisions {
  savedTemplateNames?: Record<string, string>;
  rename?: Record<string, Record<string, string>>;
  placement?: Record<string, Record<string, Partial<Record<keyof typeof PLACEMENT_FIELDS, string | null>>>>;
}

export interface TaxonomyGroup {
  k: string;
  n: string;
  t: string;
  o: boolean;
  c: [string, string][];
}

interface TaxonomyResult {
  workspaceId: string;
  country: Country;
  groups: { key: string; name: string; accountType: string; allowGroupOnly: boolean; status: string; isAssignable: boolean; id: string }[];
  categories: { key: string; name: string; status: string; allowedGroupIds: string[] }[];
}

interface ProposalResult {
  country: Country;
  accounts: {
    row: number; sourceCode: string | null; name: string; isBank?: boolean; code?: string | null;
    taxCode?: string | null; groupKey?: string | null; categoryKey?: string | null; systemRole?: string | null;
  }[];
  exceptions: { accounts: { row: number; reasons: string[] }[] };
}

type ToolValue<T extends object> = T | { data: T } | { result: object } | { structuredContent: object } | { content: object[] };

const ROW_FIELDS = { code: 2, name: 3, tax: 4, g: 5, k: 6 } as const;
const PLACEMENT_FIELDS = { groupKey: 5, categoryKey: 6, taxCode: 4, systemRole: 9, description: 10 } as const;
const REVIEW_REASONS = new Map([
  ['NO_REPORT_PLACEMENT', 'Choose a report group'],
  ['FALLBACK_PLACEMENT', 'Check the type-based report group'],
  ['UNKNOWN_TAX', 'Choose a tax code'],
  ['BLANK_CODE', 'Choose a saved account code'],
  ['DUPLICATE_CODE', 'Check the duplicate source code'],
]);

export const ACCOUNT_CODE = /^[0-9]+(?:\.[0-9]+)*$/;
export const MAPPED_CODE = /^[A-Za-z0-9./-]{1,10}$/;
export const REQUEST_LIMIT = 256 * 1024;
const REQUIRED_ROLES = ['ACCOUNTS_RECEIVABLE', 'GST', 'HISTORICAL_ADJUSTMENT', 'RETAINED_EARNINGS', 'ROUNDING'];
const TAX_CODES = {
  NZ: new Set(['NZ_GST_15_INC', 'NZ_GST_15_EXP', 'NZ_GST_0_NONE', 'NZ_GST_0_ZERO']),
  AU: new Set(['AU_GST_10_INC', 'AU_GST_10_EXP', 'AU_GST_0_NONE', 'AU_GST_0_INPUT', 'AU_GST_0_EXPORT']),
};

export function toolResult<T extends object>(input: ToolValue<T>): T {
  const value = unwrappedToolResult(input);
  return ('data' in value ? value.data : value) as T;
}

export function keyedTemplates(analysis: Analysis) {
  return new Map(analysis.templates.map((template, index) => [`t${index + 1}`, template]));
}

export function proposalRequests(analysis: Analysis, country: Country) {
  return new Map([...keyedTemplates(analysis)].map(([tab, template]) => [
    tab,
    { country, accounts: template.accounts.map(({ code, name, type, taxName, reportCode, description }) => ({
      code, name, type, taxName, reportCode, description,
    })) },
  ]));
}

export function buildReview(
  analysis: Analysis,
  decisions: Decisions,
  inputs: Record<string, ToolValue<ProposalResult>> | null,
  country: Country,
  workspaceId: string | null = null,
) {
  const tabs: ReviewTab[] = [];
  const rows: ReviewRow[] = [];
  for (const [tab, { name, accounts }] of keyedTemplates(analysis)) {
    tabs.push({ s: tab, n: decisions.savedTemplateNames?.[name] ?? name, country, workspaceId });
    const overrides = decisions.placement?.[name] ?? {};
    const codes = new Set(accounts.map(({ code }) => code));
    const unknown = Object.keys(overrides).filter((code) => !codes.has(code)).sort();
    if (unknown.length) throw new Error(`${name}: placement decisions refer to missing codes ${unknown.join(', ')}.`);
    const proposal = inputs ? toolResult<ProposalResult>(inputs[tab]) : null;
    if (proposal && (proposal.country !== country || proposal.accounts.length !== accounts.length)) {
      throw new Error(`${name}: the proposal does not match the country or account count.`);
    }
    const exceptions = new Map(proposal?.exceptions.accounts.map(({ row, reasons }) => [row, reasons]));
    for (const [index, account] of accounts.entries()) {
      const number = index + 1;
      const { code } = account;
      const proposed = proposal?.accounts[index];
      if (proposed && (proposed.row !== number || proposed.sourceCode !== (code.trim() || null)
        || proposed.name !== account.name.trim() || proposed.isBank)) {
        throw new Error(`${name} row ${number}: the proposal does not match the source account.`);
      }
      let notes = proposed
        ? (exceptions.get(number) ?? []).flatMap((reason) => REVIEW_REASONS.get(reason) ?? [])
        : ['Choose report placement and tax code'];
      const savedCode = proposed ? proposed.code || '' : ACCOUNT_CODE.test(code) ? code : '';
      const row: ReviewRow = [
        tab, `r${number}`, savedCode, account.name, proposed?.taxCode ?? null, proposed?.groupKey ?? null,
        proposed?.categoryKey ?? null, code, '', proposed?.systemRole ?? null, account.description || null,
      ];
      const patch = overrides[code] ?? {};
      const invalid = Object.keys(patch).filter((key) => !Object.hasOwn(PLACEMENT_FIELDS, key)).sort();
      if (invalid.length) throw new Error(`${name} code ${code}: unknown placement fields ${invalid.join(', ')}.`);
      for (const [key, value] of Object.entries(patch)) {
        row[PLACEMENT_FIELDS[key as keyof typeof PLACEMENT_FIELDS]] = value;
      }
      if ('groupKey' in patch || 'categoryKey' in patch) notes = notes.filter((note) => !note.includes('report group'));
      if ('taxCode' in patch) notes = notes.filter((note) => note !== 'Choose a tax code');
      if (account.addedFrom === 'decision') notes.push('New account');
      if (account.reviewedChanges?.includes('name') || Object.hasOwn(decisions.rename?.[name] ?? {}, code)) {
        notes.push('Renamed account');
      }
      if (!row[5] && !notes.some((note) => note.includes('report'))) notes.push('Choose a report group');
      if (!row[4] && !notes.some((note) => note.includes('tax'))) notes.push('Choose a tax code');
      row[8] = notes.join('. ');
      rows.push(row);
    }
  }
  return { tabs, rows };
}

export function reviewTaxonomy(input: ToolValue<TaxonomyResult>, country: Country, workspaceId?: string) {
  const data = toolResult<TaxonomyResult>(input);
  if (data.country !== country || (workspaceId && data.workspaceId !== workspaceId)) {
    throw new Error('The live taxonomy does not match the selected workspace.');
  }
  return data.groups.filter((group) => group.status === 'ACTIVE' && group.isAssignable)
    .map((group): TaxonomyGroup => ({
      k: group.key, n: group.name, t: group.accountType, o: group.allowGroupOnly,
      c: data.categories.flatMap((category) => category.status === 'ACTIVE' && category.allowedGroupIds.includes(group.id)
        ? [[category.key, category.name]] : []),
    }));
}

interface Edit {
  t: string;
  r: string;
  isNew?: boolean;
  rm?: boolean;
  seq?: number;
  after?: string;
  code?: string;
  name?: string;
  tax?: string | null;
  g?: string | null;
  k?: string | null;
}

interface Approval {
  approved: boolean;
  reviewState: string;
  rowsState: string;
  tabsState: string;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, item]) => [key, canonical(item)]));
}

export function stateDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export function reviewState(edits: Edit[]): string {
  const rowKey = ({ t, r }: Edit) => `${t}\u0000${r}`;
  return stateDigest([...edits].sort((a, b) => rowKey(a) < rowKey(b) ? -1 : rowKey(a) > rowKey(b) ? 1 : 0));
}

export function mergeReview(rows: ReviewRow[], tabs: ReviewTab[], edits: Edit[], approval: Approval): ReviewRow[] {
  if (!approval.approved || approval.reviewState !== reviewState(edits)
    || approval.rowsState !== stateDigest(rows) || approval.tabsState !== stateDigest(tabs)) {
    throw new Error('The artifact approval does not match these rows, tabs and edits.');
  }
  const key = (tab: string, row: string) => JSON.stringify([tab, row]);
  const tabIds = new Set(tabs.map(({ s }) => s));
  const existing = new Set(rows.map(([tab, row]) => key(tab, row)));
  const positions = new Map<string, Edit[]>();
  const changes = new Map<string, Edit>();
  for (const edit of edits) {
    const pair = key(edit.t, edit.r);
    if (!tabIds.has(edit.t) || changes.has(pair) || Boolean(edit.isNew) === existing.has(pair)) {
      throw new Error(`An artifact edit points to an invalid or duplicate row: ${pair}.`);
    }
    changes.set(pair, edit);
    if (edit.isNew) {
      const position = key(edit.t, edit.after || '__top');
      const siblings = positions.get(position) ?? [];
      siblings.push(edit);
      positions.set(position, siblings);
    }
  }
  for (const siblings of positions.values()) siblings.sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0));
  const merged: ReviewRow[] = [];
  const seen = new Set<string>();
  const newRow = ({ t, r }: Edit): ReviewRow => [t, r, '', '', null, null, null, '', '', null, null];
  function add(row: ReviewRow): void {
    const pair = key(row[0], row[1]);
    if (seen.has(pair)) return;
    seen.add(pair);
    const edit = changes.get(pair);
    if (!edit?.rm) {
      const updated = [...row] as ReviewRow;
      for (const [field, column] of Object.entries(ROW_FIELDS)) {
        if (edit && Object.hasOwn(edit, field)) {
          // Tax and placement may be null. Codes and names are checked before making a payload.
          (updated as (string | null | undefined)[])[column] = edit[field as keyof typeof ROW_FIELDS];
        }
      }
      merged.push(updated);
    }
    for (const child of positions.get(pair) ?? []) add(newRow(child));
  }
  for (const tab of new Set(rows.map(([tab]) => tab))) {
    for (const edit of positions.get(key(tab, '__top')) ?? []) add(newRow(edit));
    for (const row of rows) if (row[0] === tab) add(row);
  }
  for (const edit of edits) if (edit.isNew) add(newRow(edit));
  return merged;
}

export function buildHandover(
  analysis: Analysis, decisions: Decisions, rows: ReviewRow[], verified: Record<string, string>, taxonomy: TaxonomyGroup[],
) {
  const templates = keyedTemplates(analysis);
  if (templates.size !== Object.keys(verified).length || [...templates.keys()].some((tab) => !verified[tab])) {
    throw new Error('Record a verified saved chart ID for each template.');
  }
  const types = new Map([
    ['Asset', 'Current Asset'], ['Liability', 'Current Liability'], ['Revenue', 'Revenue'],
    ['Expense', 'Expense'], ['Equity', 'Equity'],
  ]);
  const groups = new Map(taxonomy.map(({ k, t }) => [k, types.get(t)]));
  const approved = new Map<string, (Account & { sourceCode: string | null })[]>();
  for (const [tab, rowId, code, name, taxName, group, , , , , description] of rows) {
    const template = templates.get(tab);
    if (!template) throw new Error(`Unknown review tab ${tab}.`);
    const source = rowId.startsWith('r') ? template.accounts[Number(rowId.slice(1)) - 1] : undefined;
    const type = source?.type ?? groups.get(group ?? '');
    if (!type) throw new Error(`Unknown report group for ${tab} row ${rowId}.`);
    const accounts = approved.get(template.name) ?? [];
    accounts.push({ sourceCode: source?.code ?? null, code, name, type, taxName, reportCode: source?.reportCode ?? '', description: description || '' });
    approved.set(template.name, accounts);
  }
  if ([...templates.values()].some(({ name }) => !approved.has(name))) {
    throw new Error('Every verified template must contain accounts.');
  }
  return {
    ...decisions, assign: Object.fromEntries((analysis.entityReport ?? []).map(({ entity, template }) => [entity, template])),
    approvedAccounts: Object.fromEntries(approved),
    templateIds: Object.fromEntries([...templates].map(([tab, template]) => [template.name, verified[tab]])),
  };
}

interface PayloadAccount {
  code: string;
  name: string;
  isIncluded?: boolean;
  groupKey?: string | null;
  categoryKey?: string | null;
  taxCode?: string | null;
  mappedCode?: string | null;
  systemRole?: string | null;
  description?: string | null;
}

export function buildPayloads(rows: ReviewRow[], country: Country, taxonomy?: TaxonomyGroup[]) {
  const templates = new Map<string, { accounts: PayloadAccount[]; codes: Set<string>; replacements: Map<string, string> }>();
  const warnings = [];
  const groups = new Map(taxonomy?.map((group) => [group.k, group]));
  for (const [tab, rowId, code, name, taxCode, group, category, source, , systemRole, description] of rows) {
    const location = `${tab} row ${rowId}`;
    if (typeof code !== 'string' || !ACCOUNT_CODE.test(code)) {
      throw new Error(`${location}: invalid Prosaic code "${code}". Review the saved code before approval.`);
    }
    if (!taxCode || !TAX_CODES[country].has(taxCode)) {
      throw new Error(`${location} (${code}): choose an explicit ${country} machine tax code.`);
    }
    if (typeof group !== 'string' || !group.trim()) throw new Error(`${location} (${code}): choose a report group.`);
    if (category !== null && (typeof category !== 'string' || !category.trim())) {
      throw new Error(`${location} (${code}): choose a category key or explicit null.`);
    }
    if (typeof name !== 'string' || !name.trim()) throw new Error(`${location} (${code}): give the account a name.`);
    if (taxonomy) {
      const options = groups.get(group);
      if (!options || (category === null && !options.o) || (category !== null && !options.c.some(([key]) => key === category))) {
        throw new Error(`${location} (${code}): category ${category} is unavailable in ${group}.`);
      }
    }
    const template = templates.get(tab) ?? { accounts: [], codes: new Set<string>(), replacements: new Map<string, string>() };
    if (template.codes.has(code)) throw new Error(`${location}: Prosaic code ${code} used twice.`);
    template.codes.add(code);
    const account: PayloadAccount = { code, name, isIncluded: true, groupKey: group, categoryKey: category, taxCode };
    if (source && source !== code) {
      if (template.replacements.has(source)) throw new Error(`${location}: Xero code ${source} has multiple replacements.`);
      template.replacements.set(source, code);
      if (MAPPED_CODE.test(source)) account.mappedCode = source;
      else warnings.push(`${location}: keep Xero code ${source} in the code map only. It does not fit mappedCode.`);
    }
    if (systemRole) account.systemRole = systemRole;
    if (description) account.description = description;
    template.accounts.push(account);
    templates.set(tab, template);
  }
  if (taxonomy) {
    for (const [tab, { accounts }] of templates) {
      const roles = accounts.flatMap(({ systemRole }) => systemRole ? [systemRole] : []);
      const present = new Set(roles);
      const missing = REQUIRED_ROLES.filter((role) => !present.has(role));
      if (missing.length) throw new Error(`${tab}: missing required system roles ${missing.join(', ')}.`);
      if (roles.length !== present.size) throw new Error(`${tab}: a system role was assigned to more than one account.`);
    }
  }
  return { templates, warnings };
}

export function createRequest(name: string, workspaceId: string, accounts: PayloadAccount[]) {
  const args = { name, expectedWorkspaceId: workspaceId, accounts };
  const envelope = JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_chart_template', arguments: args },
  });
  return { envelope, size: Buffer.byteLength(envelope), args };
}

interface SavedResult {
  editable?: { accounts: PayloadAccount[] } | null;
  pagination: { totalCount: number; currentPage: number };
  templateUpdatedAt?: string;
  data: (PayloadAccount & { taxCodeValue?: string | null; reportGroupKey?: string | null; reportCategoryKey?: string | null })[];
}

export function savedAccounts(results: ToolValue<SavedResult>[]): PayloadAccount[] {
  if (!results.length) throw new Error('Supply the saved accounts.');
  // The regular-page response has both data and pagination at the top level.
  const pages = results.map((result) => unwrappedToolResult(result) as SavedResult);
  const [first] = pages;
  if (first.editable) return first.editable.accounts;
  const rows: PayloadAccount[] = [];
  for (const [index, part] of pages.entries()) {
    if (part.pagination.currentPage !== index + 1 || part.pagination.totalCount !== first.pagination.totalCount
      || part.templateUpdatedAt !== first.templateUpdatedAt) {
      throw new Error('Supply all pages in order for the same template.');
    }
    rows.push(...part.data.map((row) => ({
      ...row, taxCode: row.taxCodeValue, groupKey: row.reportGroupKey, categoryKey: row.reportCategoryKey,
    })));
  }
  if (rows.length !== first.pagination.totalCount) {
    throw new Error(`Read ${rows.length} accounts, expected ${first.pagination.totalCount}. Supply all pages.`);
  }
  return rows;
}

function unwrappedToolResult(value: object): object {
  let result: object = value;
  if ('result' in result && result.result && typeof result.result === 'object') result = result.result;
  if ('isError' in result && result.isError) throw new Error('The input contains a Prosaic tool error.');
  if ('structuredContent' in result && result.structuredContent && typeof result.structuredContent === 'object') {
    result = result.structuredContent;
  } else if ('content' in result && Array.isArray(result.content)) {
    result = JSON.parse(result.content.find((item) => item.type === 'text')?.text ?? '');
  }
  return result;
}

function byCode(rows: PayloadAccount[]) {
  const index = new Map(rows.map((row) => [row.code, row]));
  if (index.size !== rows.length) throw new Error('A result contains duplicate account codes.');
  return index;
}

export function compareSaved(sent: PayloadAccount[], saved: PayloadAccount[]) {
  const before = byCode(sent);
  const after = byCode(saved);
  const missingCodes = [...before.keys()].filter((code) => !after.has(code)).sort();
  const unexpectedCodes = [...after.keys()].filter((code) => !before.has(code)).sort();
  const changed = new Map<string, Record<string, [string | null, string | null]>>();
  for (const code of [...before.keys()].sort()) {
    const row = after.get(code);
    if (!row) continue;
    const differences = new Map<string, [string | null, string | null]>();
    for (const field of ['name', 'taxCode', 'groupKey', 'categoryKey', 'mappedCode', 'systemRole', 'description'] as const) {
      const previous = before.get(code)?.[field] ?? null;
      const next = row[field] ?? null;
      if (previous !== next) differences.set(field, [previous, next]);
    }
    if (differences.size) changed.set(code, Object.fromEntries(differences));
  }
  return {
    sent: sent.length, saved: saved.length, mismatches: changed.size + missingCodes.length,
    unexpected: unexpectedCodes.length, missingCodes, unexpectedCodes, changed: Object.fromEntries(changed),
  };
}
