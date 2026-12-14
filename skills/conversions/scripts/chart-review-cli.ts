import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildHandover, buildPayloads, buildReview, compareSaved, createRequest, keyedTemplates, mergeReview,
  proposalRequests, REQUEST_LIMIT, reviewTaxonomy, savedAccounts, type ReviewTab,
} from './chart-review.ts';

const usage = `Usage: node scripts/chart-review-cli.ts COMMAND FILES [options]

requests ANALYSIS OUT --country NZ
review   ANALYSIS DECISIONS OUT --country NZ [--proposals DIR] [--taxonomy JSON] [--workspace-id ID]
merge    REVIEW_DIR EDITS APPROVAL OUT
payloads ROWS OUT --country NZ [--review-dir DIR --workspace-id ID]
compare  SAVED_PAGE ... SENT
handover ANALYSIS DECISIONS ROWS VERIFIED TAXONOMY OUT`;
const stringOption = { type: 'string' } as const;

async function read(path: string) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function write(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function files(positionals: string[], count: number) {
  if (positionals.length !== count) throw new Error(usage);
  return positionals;
}

async function main([command, ...args]: string[]): Promise<number> {
  if (command === '--help' || command === '-h') {
    console.log(usage);
    return 0;
  }
  const { positionals, values } = parseArgs({
    args, allowPositionals: true,
    options: {
      country: stringOption, proposals: stringOption, taxonomy: stringOption,
      'workspace-id': stringOption, 'review-dir': stringOption,
    },
  });
  const country = values.country;
  const workspaceId = values['workspace-id'];
  const reviewDir = values['review-dir'];
  if (command === 'merge') {
    const [folder, editsFile, approvalFile, output] = files(positionals, 4);
    const [rows, tabs, edits, approval] = await Promise.all([
      read(join(folder, 'rows.json')), read(join(folder, 'tabs.json')), read(editsFile), read(approvalFile),
    ]);
    await write(output, mergeReview(rows, tabs, edits, approval));
    return 0;
  }
  if (command === 'compare') {
    if (positionals.length < 2) throw new Error(usage);
    const sentFile = positionals.pop()!;
    const [sent, saved] = await Promise.all([read(sentFile), Promise.all(positionals.map(read))]);
    const result = compareSaved(sent, savedAccounts(saved));
    console.log(JSON.stringify(result, null, 2));
    return result.mismatches || result.unexpected ? 1 : 0;
  }
  if (command === 'handover') {
    const [analysisFile, decisionsFile, rowsFile, verifiedFile, taxonomyFile, output] = files(positionals, 6);
    const [analysis, decisions, rows, verified, taxonomy] = await Promise.all(
      [analysisFile, decisionsFile, rowsFile, verifiedFile, taxonomyFile].map(read),
    );
    await write(output, buildHandover(analysis, decisions, rows, verified, taxonomy));
    return 0;
  }
  if (country !== 'NZ' && country !== 'AU') throw new Error('Supply --country NZ or --country AU');
  if (command === 'requests') {
    const [analysisFile, output] = files(positionals, 2);
    const requests = proposalRequests(await read(analysisFile), country);
    await mkdir(output, { recursive: true, mode: 0o700 });
    for (const [tab, value] of requests) await write(join(output, `${tab}.json`), value);
    return 0;
  }
  if (command === 'review') {
    const [analysisFile, decisionsFile, output] = files(positionals, 3);
    const [analysis, decisions] = await Promise.all([read(analysisFile), read(decisionsFile)]);
    const proposalsDir = values.proposals;
    const proposals = proposalsDir ? Object.fromEntries(await Promise.all([...keyedTemplates(analysis).keys()]
      .map(async (tab) => [tab, await read(join(proposalsDir, `${tab}.json`))]))) : null;
    const { tabs, rows } = buildReview(analysis, decisions, proposals, country, workspaceId);
    const taxonomy = values.taxonomy ? reviewTaxonomy(await read(values.taxonomy), country, workspaceId) : null;
    await mkdir(output, { recursive: true, mode: 0o700 });
    if (taxonomy || country === 'AU') await write(join(output, 'taxonomy.json'), taxonomy ?? []);
    await write(join(output, 'tabs.json'), tabs);
    await write(join(output, 'rows.json'), rows);
    return 0;
  }
  if (command === 'payloads') {
    const [rowsFile, output] = files(positionals, 2);
    if (Boolean(reviewDir) !== Boolean(workspaceId)) {
      throw new Error('Supply --review-dir and --workspace-id together to generate save requests.');
    }
    const tabs: ReviewTab[] = reviewDir ? await read(join(reviewDir, 'tabs.json')) : [];
    if (tabs.some((tab) => tab.workspaceId !== workspaceId || tab.country !== country)) {
      throw new Error('The review was generated for a different workspace or country.');
    }
    const names = new Map(tabs.map(({ s, n }) => [s, n ?? '']));
    if (names.size !== tabs.length || tabs.some(({ n }) => !n?.trim())
      || new Set([...names.values()].map((name) => name.trim().toLowerCase())).size !== tabs.length) {
      throw new Error('Choose a distinct name for each template.');
    }
    const taxonomy = reviewDir ? await read(join(reviewDir, 'taxonomy.json')) : undefined;
    const { templates, warnings } = buildPayloads(await read(rowsFile), country, taxonomy);
    if (names.size && (names.size !== templates.size || [...names.keys()].some((tab) => !templates.has(tab)))) {
      throw new Error('Every reviewed template must have at least one included account.');
    }
    const requests = new Map([...names].map(([tab, name]) => [
      tab, createRequest(name, workspaceId!, templates.get(tab)!.accounts),
    ]));
    for (const [tab, { size }] of requests) {
      if (size > REQUEST_LIMIT) {
        throw new Error(`${tab}: full MCP request is ${size} bytes, above the ${REQUEST_LIMIT}-byte limit.`);
      }
    }
    for (const tab of templates.keys()) {
      if (!/^t[1-9][0-9]*$/.test(tab)) throw new Error(`Invalid review tab ${tab}.`);
    }
    await mkdir(output, { recursive: true, mode: 0o700 });
    for (const warning of warnings) console.error(warning);
    for (const [tab, { accounts, replacements }] of templates) {
      const payload = JSON.stringify(accounts);
      await writeFile(join(output, `${tab}.create.json`), payload, { mode: 0o600 });
      await write(join(output, `${tab}.codes.json`), Object.fromEntries(replacements));
      const request = requests.get(tab);
      if (request) {
        await writeFile(join(output, `${tab}.request.json`), request.envelope, { mode: 0o600 });
        await writeFile(join(output, `${tab}.arguments.json`), JSON.stringify(request.args), { mode: 0o600 });
        console.log(`${tab}: ${accounts.length} accounts, ${request.size} bytes in the full MCP request`);
      } else {
        console.log(`${tab}: ${accounts.length} accounts, ${Buffer.byteLength(payload)} bytes before the tool wrapper`);
      }
    }
    return 0;
  }
  throw new Error(usage);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
