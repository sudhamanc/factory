import { readdirSync, readFileSync } from 'node:fs';
import { rows } from './dashboard/plan.mjs';
import { validChange } from './identity.mjs';
import { recordPath } from './cli/records.mjs';

export function roadmaps(root, paths) {
  const dir = recordPath(root, paths.roadmaps);
  return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const name = f.slice(0, -3);
    const text = readFileSync(recordPath(dir, f), 'utf8');
    const changes = rows(text, name);
    if (text.split('\n').filter((line) => /^\s*\|\s*\d+[a-z]?\s*\|/.test(line)).length !== changes.length ||
        changes.some((c) => !validChange(c.id)) || new Set(changes.map((c) => c.n)).size !== changes.length)
      throw Error('Malformed or duplicate rows in ' + f);
    return { name, changes };
  });
}
