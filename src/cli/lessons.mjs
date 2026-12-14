import { project } from '../config.mjs';
import { listLessons, retractLesson, saveLesson } from '../lessons.mjs';

async function input(stream, names) {
  if (stream.isTTY) throw Error('Provide a single lesson JSON object on stdin');
  stream.setEncoding('utf8');
  let text = '';
  for await (const part of stream) {
    text += part;
    if (Buffer.byteLength(text) > 8192) throw Error('Lesson input exceeds 8 KiB');
  }
  let item;
  try {
    item = JSON.parse(text);
  } catch {
    throw Error('Invalid lesson JSON');
  }
  if (!item || typeof item !== 'object' || Array.isArray(item) ||
      Object.keys(item).length !== names.length || !names.every(k => Object.hasOwn(item, k) && typeof item[k] === 'string'))
    throw Error('Expected lesson fields ' + names.join(', '));
  return item;
}

export async function lessons(root, config, [op, ...args], stream) {
  if (op === 'list') {
    const filters = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--role', '--change'].includes(args[i]) || !args[i + 1] || Object.hasOwn(filters, args[i].slice(2)))
        throw Error('Usage: lessons list [--role <id>] [--change <id>]');
      filters[args[i].slice(2)] = args[i + 1];
    }
    return listLessons(root, config, filters);
  }
  if (op === 'save' && !args.length) {
    const entry = await input(stream, ['change', 'role', 'cue', 'action', 'evidence', 'thread']);
    const { id, status } = saveLesson(root, config, entry);
    return { id, status };
  }
  if (op === 'retract' && args.length === 1) {
    const { reason } = await input(stream, ['reason']);
    const { id, status } = retractLesson(root, config, args[0], reason);
    return { id, status };
  }
  throw Error('Usage: lessons save | list [--role <id>] [--change <id>] | retract <id>');
}

export async function main(args) {
  const { root, config } = project();
  console.log(JSON.stringify(await lessons(root, config, args, process.stdin)));
}
