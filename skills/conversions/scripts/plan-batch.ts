import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { money, type TrialBalance } from './read-xero-exports.ts';
import {
  checkChartTemplate, checkCodeMap, countBy, savedPlacement, templateAccounts, unwrapData, validateCodeMap,
  type ChartExport, type ChartProposal, type CodeMap, type Country, type SourceAccount,
  type TemplateAccount, type TemplatePage,
} from './xero-chart.ts';

interface Template {
  id: string;
  name: string;
  pages: string[];
}

interface Entity {
  key: string;
  name: string;
  legalForm?: string;
  chart?: string;
  proposal?: string;
  trial?: string;
  codeMap?: string;
  candidateTemplateIds?: string[];
  preferredTemplateId?: string;
}

interface Manifest {
  workspace: { id: string; name: string; country: Country };
  templates: Template[];
  entities: Entity[];
}

interface LoadedTemplate {
  id: string;
  name: string;
  version: string;
  saved: TemplateAccount[];
}

type Proposal = ChartProposal | { data: ChartProposal };

function accountName(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ').trim().replace(/\s+/g, ' ');
}

function namePairs(chart: ChartExport, saved: TemplateAccount[]) {
  const byName = new Map<string, TemplateAccount[]>();
  for (const target of saved) {
    const name = accountName(target.name);
    const current = byName.get(name) ?? [];
    current.push(target);
    byName.set(name, current);
  }
  const counts = countBy(chart.accounts.map(({ code }) => code));
  const pairs = new Map<string, string>();
  for (const { code, name, type } of chart.accounts) {
    if (!code || counts.get(code) !== 1 || type.toLowerCase() === 'bank') continue;
    const candidates = byName.get(accountName(name)) ?? [];
    const sameCode = candidates.filter((target) => code === target.code || code === target.mappedCode);
    const eligible = sameCode.length ? sameCode : candidates;
    if (eligible.length === 1) pairs.set(code, eligible[0].code);
  }
  return Object.fromEntries(pairs);
}

export function assessTemplate(
  chart: ChartExport,
  proposal: Proposal,
  saved: TemplateAccount[],
  liveRows: (Pick<SourceAccount, 'code' | 'name'> & { key: string })[],
  codeMap?: CodeMap | null,
) {
  const map = codeMap?.map ?? namePairs(chart, saved);
  // Comparisons across charts only use same-name or reviewed pairs.
  const check = checkChartTemplate(chart, proposal, saved, null, { version: 1, ...codeMap, map, tier: 'xero-default' });
  const unresolved = new Set([...check.missing, ...check.ambiguous, ...check.expectedCustom, ...check.expectedCheck]
    .map(({ code }) => code));
  const linked = new Set(Object.keys(map).filter((code) => !unresolved.has(code)));
  const savedByCode = new Map(saved.map((row) => [row.code, row]));
  const conflicts = new Set(check.wrongTemplate.accounts.map(({ code }) => code));
  for (const { code, expected, templateCode } of check.placementDiffs) {
    const actual = savedPlacement(savedByCode.get(templateCode)!);
    if (actual.groupKey && expected.groupKey?.split('.')[0] !== actual.groupKey.split('.')[0]) conflicts.add(code);
  }

  const chartByCode = new Map(chart.accounts.map((row) => [row.code, row]));
  const liveExceptions = liveRows.flatMap(({ code, key, name }) => {
    const row = chartByCode.get(code);
    return !linked.has(code) || conflicts.has(code) || !row || accountName(name) !== accountName(row.name)
      ? [`${key} ${name}`] : [];
  });
  return {
    matched: check.coverage.matched, accounts: check.coverage.xeroAccounts, liveExceptions,
    typeConflicts: [...conflicts].sort(), missingRoles: check.missingRoles,
    placementDifferences: check.placementDiffs.length, placementUnverified: check.placementUnverified.length,
    taxDifferences: check.taxMismatches.length, taxUnverified: check.taxUnverified.length,
    ambiguous: check.ambiguous.length,
  };
}

interface Candidate extends ReturnType<typeof assessTemplate> {
  id: string;
  name: string;
  version: string;
  preferred: boolean;
  reviewedCodeMap: boolean;
}

function score(candidate: Candidate): number[] {
  return [
    Number(Boolean(candidate.typeConflicts.length || candidate.missingRoles.length)),
    Number(!candidate.reviewedCodeMap), candidate.liveExceptions.length, -candidate.matched,
    Number(!candidate.preferred), candidate.placementDifferences + candidate.taxDifferences,
  ];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareScores(a: Candidate, b: Candidate): number {
  const other = score(b);
  for (const [index, item] of score(a).entries()) {
    if (item !== other[index]) return item - other[index];
  }
  return 0;
}

function readJson<T>(content: Buffer): T {
  return JSON.parse(content.toString('utf8')) as T;
}

function hash(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

// Retain the existing sorted JSON encoding so plans with the same inputs keep their IDs.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(', ')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => compareText(a, b));
    return `{${entries.map(([key, value]) => `${canonical(key)}: ${canonical(value)}`).join(', ')}}`;
  }
  return JSON.stringify(value).replace(/[\u007F-\uFFFF]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

const INPUTS = ['chart', 'proposal', 'trial', 'codeMap'] as const;

async function planEntity(entity: Entity, templates: LoadedTemplate[], country: Country, folder: string) {
  const inputs = new Map(await Promise.all(INPUTS.flatMap((key) =>
    entity[key] ? [readFile(resolve(folder, entity[key])).then((content) => [key, content] as const)] : [],
  )));
  const data = <T>(key: typeof INPUTS[number]): T | null => {
    const content = inputs.get(key);
    return content ? readJson<T>(content) : null;
  };
  const trial = data<TrialBalance>('trial');
  const codeMapData = data<unknown>('codeMap');
  const codeMap = codeMapData === null ? null : validateCodeMap(codeMapData);
  const issues: string[] = [];
  const candidates: Candidate[] = [];
  const result = {
    key: entity.key, name: entity.name, legalForm: entity.legalForm ?? null,
    balanceDate: trial?.asAt ?? null, conversionDate: trial?.suggestedConversionDate ?? null,
    inputHashes: Object.fromEntries([...inputs].map(([key, content]) => [key, hash(content)])),
    issues, candidates, suggestedTemplateId: null as string | null,
  };
  if (!result.legalForm) issues.push('Legal form needs confirmation');
  if (!trial) issues.push('Trial balance missing');
  else if (!trial.isBalanced) issues.push('Trial balance does not balance');
  const chart = data<ChartExport>('chart');
  const proposal = data<Proposal>('proposal');
  if (!chart || !proposal) {
    issues.push('Chart export or read-only chart proposal missing');
    return result;
  }
  if (!chart.hasReportCodeColumn) {
    issues.push('Chart export needs the Report Code column');
    return result;
  }
  if (unwrapData(proposal).country !== country) throw new Error('Chart proposal country differs from the destination');
  const live = (trial?.rows ?? []).filter((row) =>
    !row.isBank && (!money(row.debit, row.key).isZero() || !money(row.credit, row.key).isZero()),
  );
  if (entity.candidateTemplateIds) {
    const all = new Set(templates.map(({ id }) => id));
    const subset = new Set(entity.candidateTemplateIds);
    if ([...subset].some((id) => !all.has(id))) {
      throw new Error('An entity refers to a candidate missing from the template list');
    }
    templates = templates.filter(({ id }) => subset.has(id));
  }
  const mapTemplate = codeMap?.template?.id;
  if (codeMap && !templates.some(({ id }) => id === mapTemplate)) {
    issues.push('Code map template is missing from the candidate list');
  }
  for (const { id, name, version, saved } of templates) {
    let selectedMap = mapTemplate === id ? codeMap : null;
    if (selectedMap) {
      const checked = checkCodeMap(selectedMap, entity.name, chart, saved, trial);
      if (!checked.isTrusted) {
        issues.push(`Code map requires review: ${(checked.fallback.length ? checked.fallback : ['new source accounts']).join(', ')}`);
        selectedMap = null;
      }
    }
    candidates.push({
      id, name, version, preferred: id === entity.preferredTemplateId, reviewedCodeMap: selectedMap !== null,
      ...assessTemplate(chart, proposal, saved, live, selectedMap),
    });
  }
  candidates.sort((a, b) => compareScores(a, b) || compareText(a.id, b.id));
  const [best, next] = candidates;
  if (!best || score(best)[0] || !best.matched) issues.push('No suitable saved template found');
  else if (next && compareScores(best, next) === 0) issues.push('Two or more saved templates fit equally well');
  else {
    result.suggestedTemplateId = best.id;
    if (best.liveExceptions.length) issues.push('Review unmatched accounts with balances');
  }
  return result;
}

export async function buildPlan(manifest: Manifest, folder: string) {
  const { workspace, entities } = manifest;
  if (!workspace.id || !['NZ', 'AU'].includes(workspace.country)) {
    throw new Error('A verified destination workspace and country are required');
  }
  for (const ids of [manifest.templates.map(({ id }) => id), entities.map(({ key }) => key)]) {
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      throw new Error('Saved template IDs and entity keys must be distinct and nonempty');
    }
  }
  if (!entities.length) throw new Error('Supply at least one entity to plan');
  const templates: LoadedTemplate[] = [];
  for (const { id, name, pages } of manifest.templates) {
    const exports: TemplatePage[] = [];
    for (const page of pages) exports.push(readJson(await readFile(resolve(folder, page))));
    const version = exports[0]?.templateUpdatedAt;
    if (!version) throw new Error('Every candidate needs a saved ID and versioned template pages');
    templates.push({ id, name, version, saved: templateAccounts(exports) });
  }
  const planned = [];
  for (const entity of entities) planned.push(await planEntity(entity, templates, workspace.country, folder));
  const plan = { version: 1, workspace, entities: planned };
  return { ...plan, planId: hash(canonical(plan)) };
}

function html(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;',
  })[character]!);
}

type Plan = Awaited<ReturnType<typeof buildPlan>>;

export function renderPlan(plan: Plan): string {
  const cell = (value: string) => `<td>${html(value)}</td>`;
  const rows = plan.entities.map((entity) => {
    const candidates = entity.candidates.map((candidate) => {
      const mark = candidate.id === entity.suggestedTemplateId ? 'Suggested · ' : '';
      let report = `${mark}${candidate.name} (${candidate.id}) · ${candidate.matched}/${candidate.accounts} accounts linked · `
        + `${candidate.ambiguous} ambiguous · ${candidate.placementDifferences}/${candidate.placementUnverified} report differences/unverified · `
        + `${candidate.taxDifferences}/${candidate.taxUnverified} tax differences/unverified`;
      for (const [key, caption] of [
        ['liveExceptions', 'Balances to review'], ['typeConflicts', 'Type conflicts'], ['missingRoles', 'Missing roles'],
      ] as const) {
        if (candidate[key].length) report += ` · ${caption}: ${candidate[key].join(', ')}`;
      }
      return `<li>${html(report)}</li>`;
    });
    return `<tr>${cell(entity.key)}${cell(entity.name)}${cell(entity.legalForm || 'Pending')}`
      + `${cell(entity.balanceDate || 'Pending')}${cell(entity.conversionDate || 'Pending')}`
      + `<td><ul>${candidates.join('')}</ul></td>${cell(entity.issues.join(' · ') || 'Review assignment')}</tr>`;
  });
  return '<!doctype html><html lang="en"><meta charset="utf-8"><title>Review conversion assignments</title>'
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<style>body{font:1rem system-ui;margin:2rem}table{border-collapse:collapse;width:100%}'
    + 'th,td{padding:.65rem;text-align:left;vertical-align:top;border-bottom:1px solid #aaa}'
    + 'ul{margin:0;padding-left:1.3rem}li+li{margin-top:.5rem}code{overflow-wrap:anywhere}</style>'
    + `<h1>Review conversion assignments</h1><p>Workspace: ${html(plan.workspace.name)}</p>`
    + `<p>Plan <code>${html(plan.planId)}</code></p>`
    + '<p>Use the entity keys to confirm assignments or request changes in chat.</p>'
    + '<table><thead><tr><th>Key</th><th>Entity</th><th>Legal form</th><th>Balance date</th><th>Conversion date</th>'
    + `<th>Saved templates</th><th>Review items</th></tr></thead><tbody>${rows.join('')}</tbody></table></html>`;
}
