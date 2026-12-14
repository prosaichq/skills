import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { buildPlan, renderPlan } from './plan-batch.ts';

try {
  const [, , manifest, output, ...extra] = process.argv;
  if (!manifest || !output || extra.length) {
    throw new Error('Usage: node scripts/plan-batch-cli.ts MANIFEST OUTPUT_FOLDER');
  }
  const plan = await buildPlan(JSON.parse(await readFile(manifest, 'utf8')), dirname(manifest));
  await mkdir(output, { mode: 0o700 });
  await writeFile(join(output, 'plan.json'), `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
  await writeFile(join(output, 'index.html'), renderPlan(plan), { mode: 0o600 });
  console.log(`Prepared ${plan.entities.length} entity review rows`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
