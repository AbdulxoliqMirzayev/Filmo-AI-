import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { envSchema, silentLogger } from '@filmo/config';
import { buildServer } from '../server.js';

/**
 * Writes `docs/openapi.json`. Run in CI so a route change that is not reflected
 * in the committed spec shows up as a diff.
 */
async function main(): Promise<void> {
  const env = envSchema.parse({ ...process.env, NODE_ENV: 'development' });
  const app = await buildServer({ env, logger: silentLogger });
  await app.ready();

  const spec = app.swagger();
  const target = path.resolve(process.cwd(), '../../docs/openapi.json');
  await writeFile(target, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');

  console.log(`OpenAPI spec written to ${target}`);
  await app.close();
  process.exit(0);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
