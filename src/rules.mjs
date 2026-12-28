// Find project rules that require a deployment. AGENTS.md is free text, so this
// looks only for plain statements and leaves out bans, conditions on how or by
// whom a deployment happens, and rules that wait for an approval.
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { recordPath } from './cli/records.mjs';

const MUST = "(?:must|shall|always|needs? to|has to|have to|(?:is|are) required to|required:)";
// Up to six words between the two, none of which turns the sentence around.
const GAP = "(?:\\s+(?!not\\b|never\\b|before\\b|after\\b|until\\b|unless\\b|when\\b|if\\b|without\\b|able\\b|only\\b)[^\\s.;:]+){0,6}?";
const HOW = '(?!\\s+(?:with|via|using|by|through|from|only|manually)\\b)';
const REQUIRED = [
  // "Every feature must be deployed to dev", "Always deploy after a merge"
  new RegExp(`\\b${MUST}${GAP}\\s+(?:auto-?)?(?:re)?deploy(?:ed)?\\b${HOW}`, 'i'),
  // "Deployment to dev is mandatory"
  /\bdeploy(?:ment|ments|ing|s)?\b(?:\s+(?!approv|review)[^\s.;:]+){0,5}?\s+(?:is|are)\s+(?:mandatory|required)\b/i,
  // "Done requires a dev deployment", but not "requires deployment approval"
  /\brequires?\s+(?:(?:an?|the|successful|automatic|automated|dev|development|test|staging|exact)\s+){0,4}deploy(?:ment|ing)\b(?!\s+(?:approv|review|permission|credential|script|config|plan|tool|window|key|role)\w*)/i,
  // "Not done until it is deployed", "Complete only after it is deployed"
  /\b(?:not|never|only|don't)\b[^.;]*\b(?:until|unless|after|when|once)\b[^.;]*\bdeployed\b/i,
  // "Every feature is deployed to dev"
  new RegExp(`\\b(?:each|every|all)\\b${GAP}\\s+(?:is|are|gets?)\\s+(?:\\w+ly\\s+)?deployed\\b${HOW}`, 'i'),
  // "Deploy every feature to dev", "Deploy to dev after each merge"
  /^(?:auto-?)?deploy\s+(?:(?:to|on)\s+\S+\s+)?(?:(?:after|on|for)\s+)?(?:each|every|all)\b/i,
];
const EXCLUDED = /\b(?:not|never|n't)\s+(?:be\s+)?(?:\w+ly\s+)?(?:re)?deploy|\bdeploy\w*\b[^.;]*\b(?:disabled|off|forbidden|prohibited|optional)\b|\b(?:disabled?|no)\b[^.;]*\bdeploy|\bapprov\w*|\bmanual(?:ly)?\b|\bby hand\b|\b(?:a person|humans?|maintainers?|operators?)\b/i;

/** Join wrapped lines and split them into sentences, each with its first line number. */
function* sentences(text) {
  let fence = false, block = [];
  const flush = function* () {
    const joined = block.map((b) => b.text).join('\n');
    block = block.length ? [{ start: block[0].line, joined }] : [];
    for (const { start, joined: body } of block)
      for (const match of body.matchAll(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*/g)) {
        const lead = match.index + match[0].search(/\S|$/);
        const sentence = match[0].replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
        if (sentence) yield { line: start + body.slice(0, lead).split('\n').length - 1, text: sentence };
      }
    block = [];
  };
  for (const [i, raw] of text.replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, '')).split(/\r?\n/).entries()) {
    if (/^\s*(?:```|~~~)/.test(raw)) {
      yield* flush();
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const item = /^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|>\s*|#{1,6}\s+|\|)/.exec(raw);
    if (!raw.trim() || item) yield* flush();
    if (raw.trim()) block.push({ line: i + 1, text: item ? raw.slice(item[0].length) : raw.trim() });
    if (/^\s*(?:#{1,6}\s|\|)/.test(raw)) yield* flush();
  }
  yield* flush();
}

export const requiresDeploy = (text) =>
  [...sentences(text)].filter((s) => !EXCLUDED.test(s.text) && REQUIRED.some((pattern) => pattern.test(s.text)));

/** Rules that require a deployment, in the documents every agent reads and in the role overlays. */
export function deployRules(root, config) {
  const files = ['AGENTS.md', ...config.project.context];
  try {
    files.push(...readdirSync(recordPath(root, '.factory/roles')).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => posix.join('.factory/roles', f)));
  } catch {
    /* no overlays */
  }
  return [...new Set(files)].flatMap((file) => {
    let text;
    try {
      const path = recordPath(root, file);
      if (!lstatSync(path).isFile()) return [];
      text = readFileSync(path, 'utf8');
    } catch {
      return []; // missing or linked: `standards` reports the ones that matter
    }
    return requiresDeploy(text).map((s) => ({ file, line: s.line, text: s.text.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 140) }));
  });
}
