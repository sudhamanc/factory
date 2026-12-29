import { schedule } from './plan.mjs';
import {
  busy,
  usage,
  performanceFor,
  counters,
  categories,
  costOf,
  matchModel,
  workIndex,
  workHistory,
  historyPage,
  roleNames,
} from './metrics.mjs';
import {
  ago,
  byFreshness,
  featureFreshness,
  runFreshness,
  sessionFreshness,
  threadFreshness,
} from './freshness.mjs';

const $ = (id) => document.getElementById(id),
  view = $('view');
const nav = {
  overview: 'Home',
  kanban: 'Features',
  agents: 'Agents',
  threads: 'Threads',
  costs: 'Costs',
  plan: 'Plan',
  history: 'History',
  insights: 'Insights',
};
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const enc = encodeURIComponent;
const title = (id) =>
  String(id || '')
    .replace(/^add-/, '')
    .replaceAll('-', ' ')
    .replace(/^./, (s) => s.toUpperCase());
const date = (t) => (t ? new Date(t).toLocaleString() : 'Unknown');
const duration = (n) =>
  !Number.isFinite(n)
    ? 'Unavailable'
    : n < 60000
      ? `${(n / 1000).toFixed(1)}s`
      : n < 3600000
        ? `${Math.round(n / 60000)}m`
        : `${(n / 3600000).toFixed(1)}h`;
const count = (n) => (Number.isFinite(n) ? n.toLocaleString() : 'Unavailable');
const compact = (n) =>
  Number.isFinite(n)
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
    : 'Unavailable';
const money = (n) =>
  !Number.isFinite(n)
    ? 'Unavailable'
    : n > 0 && n < 0.01
      ? '<$0.01'
      : n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const person = (role) => (role === 'factory' ? 'Director' : role === 'human' ? 'You' : title(role));
const link = (href, text, cls = 'btn') => `<a class="${cls}" href="#${esc(href)}">${text}</a>`;
const pill = (text, cls = '') => `<span class="pill ${cls}">${esc(text)}</span>`;
const heading = (label, side = '') => `<div class="spread mb"><h1>${esc(label)}</h1><div class="row">${side}</div></div>`;
const box = (label, body, side = '') =>
  `<section class="box"><div class="hd"><h3>${esc(label)}</h3>${side}</div>${body || empty('No matching records.')}</section>`;
const empty = (text) => `<p class="pad">${esc(text)}</p>`;
const line = (to, label, sub = '', right = '') =>
  link(
    to,
    `<span class="grow"><b>${esc(label)}</b><small>${esc(sub)}</small></span>${right}<span class="chev">›</span>`,
    'line',
  );
const stats = (items) =>
  `<div class="metrics">${items
    .map(([label, n, to, color = '', sub = '']) => {
      const html = `<small>${esc(label)}</small><strong class="${color}">${esc(n)}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}`;
      return to ? link(to, html, 'box') : `<div class="box">${html}</div>`;
    })
    .join('')}</div>`;
// `key` keeps a section open or closed when the page refreshes.
const fold = (key, label, body, side = '', open = false) =>
  `<details class="fold" data-key="${esc(key)}" ${open ? 'open' : ''}><summary><b>${esc(label)}</b> <small>${esc(side)}</small></summary>${body}</details>`;
const table = (head, rows) =>
  `<div class="table"><table><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells.map((c, i) => `<td data-label="${esc(head[i])}">${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
const when = (at) =>
  !Number.isFinite(at)
    ? 'time unknown'
    : `<time data-at="${at}" datetime="${new Date(at).toISOString()}" title="${esc(date(at))}">${ago(at)}</time>`;
const levels = {
  live: 'Working now',
  waiting: 'Waiting for you',
  recent: 'Active',
  unknown: 'Unknown',
  stale: 'Stale',
  idle: 'Not started',
  done: 'Done',
};
/** How current one record is, with its last recorded activity. */
const tag = (f, word = levels[f.level]) =>
  `<span class="fresh ${f.level}" title="${esc(f.why)}"><i aria-hidden="true"></i><span>${esc(word)}${f.at === null && f.level === 'idle' ? '' : ` · ${when(f.at)}`}</span></span>`;
const rule = () =>
  fold(
    'rule',
    'What do these labels mean?',
    `<dl class="rule">
    <dt>${tag({ level: 'live', at: Date.now(), why: '' })}</dt><dd>An agent reported in within the last minute, or OpenCode shows its session running. Long tasks stay here.</dd>
    <dt><span class="fresh waiting"><i></i>Waiting for you</span></dt><dd>Paused, blocked on a decision, or an open message for you. This never turns stale.</dd>
    <dt><span class="fresh recent"><i></i>Active</span></dt><dd>Quiet, but within the limits below.</dd>
    <dt><span class="fresh stale"><i></i>Stale</span></dt><dd>Nothing running and no recorded activity: over 15 minutes for an agent's run, over 24 hours for a feature, message or session.</dd>
    <dt><span class="fresh unknown"><i></i>Unknown</span></dt><dd>No time was recorded, or a running session cannot be tied to one feature.</dd></dl>`,
    'Stale means over 15 minutes for a run, over 24 hours for everything else',
  );
/** Current rows first. Stale ones fold away below, still one click from here. */
function split(key, list, fresh, row, none = 'Nothing current.', limit = 'no activity for over 24 hours') {
  const items = list.map((item) => ({ item, f: fresh(item) })).sort((a, b) => byFreshness(a.f, b.f));
  const old = items.filter((x) => x.f.level === 'stale');
  const now = items.filter((x) => x.f.level !== 'stale');
  return (
    (now.map((x) => row(x.item, x.f)).join('') || empty(old.length ? `${none} ${old.length} stale below.` : none)) +
    (old.length ? fold('stale-' + key, `Stale · ${old.length}`, old.map((x) => row(x.item, x.f)).join(''), limit) : '')
  );
}
const tabs = (prefix, items, selected) =>
  `<div class="tabs">${items.map(([k, t]) => link(`${prefix}/${k}`, esc(t), `btn ${k === selected ? 'on' : ''}`)).join('')}</div>`;
const options = (value, list) =>
  list
    .map(([k, v]) => `<option value="${esc(k)}" ${String(k) === String(value) ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
const select = (key, label, list, value) =>
  `<label>${esc(label)} <select data-filter="${key}" id="${key}">${options(value, list)}</select></label>`;
const values = (list) => [...new Set(list.filter(Boolean))].sort().map((n) => [n, n]);
const bar = (n, max) => `<div class="track"><i style="width:${max ? (100 * n) / max : 0}%"></i></div>`;
const rail = (start, len, total, color) =>
  `<span class="rail"><i style="left:${(100 * start) / total}%;width:${(100 * len) / total}%;background:var(--${color})"></i></span>`;
const health = (text, bad = false) => {
  $('fresh').textContent = text;
  $('fresh').className = bad ? 'red' : 'green';
};
const token = document.querySelector('meta[name=session]').getAttribute('content');
let data,
  work,
  events,
  activity,
  activityTag,
  lastActivityCheck = 0,
  activityBusy = false,
  activityFailed = false,
  prices,
  pricesAt = 0,
  threadsBy = new Map(),
  channelScroll = 0,
  etag,
  route,
  id,
  section,
  filters,
  thread,
  lessons,
  trace,
  traceKey,
  loading = false,
  writing = false,
  epoch = 0;
const drafts = new Map(),
  positions = new Map(),
  cache = new Map(),
  bodies = new Map();
const cards = () => data.cards;
const card = (k) => work.byId.get(k);
const planned = () => cards().filter((c) => c.track);
// Roadmaps that others depend on come first; then by name.
const tracks = () => {
  const names = [...new Set(planned().map((c) => c.track))];
  const upstream = (t) =>
    new Set(
      planned()
        .filter((c) => c.track === t)
        .flatMap((c) => c.deps.map((d) => card(d)?.track).filter((x) => x && x !== t)),
    ).size;
  return names.sort((a, b) => upstream(a) - upstream(b) || a.localeCompare(b));
};
const runsFor = (c) => work.current.get(c.id) || [];
const allSessions = () =>
  // A failed check says nothing about what runs now, so an old "Running" is not trusted.
  (activity?.sessions || []).map((s) => (activityFailed && s.state === 'Running' ? { ...s, state: 'Unknown' } : s));
const freshRun = (r) => runFreshness(r, allSessions());
const freshFeature = (c) => {
  const every = allSessions();
  return featureFreshness(c, {
    runs: work.open.filter((r) => r.change === c.id),
    sessions: every.filter((s) => s.change === c.id),
    threads: threadsBy.get(c.id) || [],
    unnamed: every.filter((s) => !s.change),
  });
};
const freshThread = (t) => threadFreshness(t);
const owners = (c) =>
  runsFor(c)
    .map((r) => `${person(r.agent)} (${r.state})`)
    .join(', ') || (c.agent ? `Last report: ${person(c.agent)}` : 'No agent yet');
const stepNames = {
  hld: 'High-level design',
  lld: 'Detailed design',
  'validate-spec': 'Spec validation',
  'review-code': 'Code review',
  'review-security': 'Security review',
};
const stepName = (stage) => stepNames[stage] || title(stage);
const verdicts = { PASS: 'passed', FAIL: 'failed', BLOCKED: 'blocked' };
const lastStep = (c) => c.stage && `${stepName(c.stage)} ${verdicts[c.status] || c.status}`;
const nextStep = (c) =>
  c.issue ||
  (c.state === 'In progress' && c.next === 'Await next handoff'
    ? runsFor(c).length
      ? 'The next step is running'
      : 'Waiting for the next step to start'
    : c.state === 'Parked'
      ? `Parked. Resume with: software-factory park --resume ${c.id}`
      : c.next);
const stateNames = { Archived: 'Done', Verifying: 'Final test', 'Check evidence': 'Check records', Waiting: 'Waiting on others' };
const label = (c) =>
  runsFor(c).length && runsFor(c).every((r) => r.state === 'paused') ? 'Paused' : stateNames[c.state] || c.state;
const status = (c) =>
  pill(
    label(c),
    c.archived ? 'green' : c.state === 'Blocked' ? 'red' : c.issue || c.state === 'Verifying' ? 'amber' : 'blue',
  );
const featureTag = (c, f = freshFeature(c)) => tag(f, c.state === 'Parked' ? 'Parked' : undefined);
const change = (c, tab = 'summary', f = freshFeature(c)) =>
  line(`change/${c.id}/${tab}`, title(c.id), c.track ? title(c.track) : 'Outside roadmaps', featureTag(c, f) + status(c));
const rootOptions = () => data.roots.map((r) => [r.key, r.label]);
const roleList = () => values(roleNames(data.runs, sessions(), ['human']));
const settledWord = (t) => (t.open || t.yours ? undefined : t.status === 'n/a' ? 'Posted' : 'Closed');
const threadRow = (t, f = freshThread(t)) =>
  line(
    `thread/${t.key}`,
    t.subject || t.id,
    [`From ${person(t.author)}`, t.change && title(t.change), plural(t.count, 'reply', 'replies'), t.id, t.wt]
      .filter(Boolean)
      .join(' · '),
    (t.severity ? pill(t.severity, 'amber') : '') +
      (t.yours ? '' : pill(t.open ? 'Open' : title(t.kind), t.open ? 'amber' : '')) +
      tag(f, settledWord(t)),
  );
const changeList = (list) =>
  list
    .map((c) => ({ c, f: freshFeature(c) }))
    .sort((a, b) => byFreshness(a.f, b.f))
    .map(({ c, f }) => change(c, 'summary', f))
    .join('');
const queryInput = () =>
  `<input type="search" id="q" aria-label="Search" value="${esc(filters.get('q'))}" placeholder="Search by name, ID or agent">`;
const matches = (...args) =>
  args
    .join(' ')
    .toLowerCase()
    .includes((filters.get('q') || '').toLowerCase());
function lane(track) {
  const items = cards().filter((c) => c.track === track),
    done = items.filter((c) => c.archived).length;
  return link(
    `plan/roadmaps/${section === track ? '' : track}`,
    `<span class="grow"><b>${esc(title(track))}</b>${bar(done, items.length)}</span><small>${done} / ${items.length}</small><span class="chev">›</span>`,
    'line',
  );
}
// The path of one feature. Docs and Deploy appear only where they were used.
const STEPS = [
  { name: 'Plan', test: /^(intake|scope|requirements|validate|hld|lld|threat|plan)/, optional: false },
  { name: 'Build', test: /^build/, optional: false },
  { name: 'Docs', test: /^docs/, optional: true },
  { name: 'Test', test: /^test/, optional: false },
  { name: 'Review', test: /^review/, optional: false },
  { name: 'Deploy', test: /^deploy/, optional: true },
  { name: 'Done', test: /^archive/, optional: false },
];
function steps(c) {
  const { entries } = c;
  const running = runsFor(c).filter((r) => r.state === 'running');
  const last = STEPS.map(({ test }) => entries.findLastIndex((e) => test.test(e.stage)));
  const state = (test, i) => {
    if (c.archived) return 'pass';
    if (running.some((r) => test.test(r.stage)) || (test.test('test') && c.state === 'Verifying')) return 'now';
    // Earlier work done again after this step means this step has to be repeated.
    if (last[i] < 0 || last.slice(0, i).some((at) => at > last[i])) return 'todo';
    if (entries[last[i]].status !== 'PASS') return 'bad';
    const later = last.slice(i + 1).some((at) => at >= 0);
    const passed = new Set(entries.filter((e) => test.test(e.stage) && e.status === 'PASS').map((e) => e.stage));
    if (test.test('plan')) return later || passed.has('plan') ? 'pass' : 'part';
    if (test.test('review')) return later || passed.size > 1 ? 'pass' : 'part';
    return 'pass';
  };
  const words = { pass: 'done', now: 'in progress', bad: 'failed or blocked', part: 'partly done', todo: 'to do' };
  return `<ol class="stages">${STEPS.map(({ name, test, optional }, i) => {
    if (optional && last[i] < 0 && !running.some((r) => test.test(r.stage))) return '';
    const s = state(test, i);
    return `<li class="${s}" title="${name}: ${words[s]}"><span>${name}${s === 'pass' ? ' ✓' : s === 'bad' ? ' ✕' : ''}</span></li>`;
  }).join('')}</ol>`;
}
const featureCost = (c) => {
  const rows = allSessions().filter((s) => s.change === c.id);
  return rows.length ? costText(costOf(rows, priceOf)) : '';
};
const featureCard = (c, f) =>
  link(
    'change/' + c.id,
    `<div class="spread"><b class="name">${esc(title(c.id))}</b>${featureTag(c, f)}</div>${steps(c)}
    <div class="spread"><small>${status(c)} ${esc(owners(c))}</small><small>${esc(featureCost(c))}</small></div>
    <small>${esc([lastStep(c), nextStep(c)].filter(Boolean).join(' · '))}</small>`,
    'tile feature',
  );
const controls = (r) =>
  r.actions
    .map((a) => `<button data-action="${a}" data-run="${esc(r.run)}" aria-label="${title(a)} ${esc(person(r.agent))}">${title(a)}</button>`)
    .join('') || (r.pending ? '<small>Awaiting acknowledgement</small>' : '');
/** Everything only the person can move forward, one row each. */
function attention() {
  const rows = [];
  const add = (at, html) => rows.push({ level: 'waiting', at, html });
  const covered = new Set();
  for (const t of data.threads.filter((t) => t.yours)) {
    covered.add(t.change);
    add(Date.parse(t.ts), threadRow(t));
  }
  for (const r of work.open.filter((r) => r.state === 'paused' || r.actions.includes('retry'))) {
    covered.add(r.change);
    add(r.time, runRow(r));
  }
  for (const c of cards()) {
    const f = freshFeature(c);
    if (f.level !== 'waiting' || covered.has(c.id)) continue;
    add(f.at, line('change/' + c.id, title(c.id), f.why, status(c) + tag(f)));
  }
  return rows.sort(byFreshness);
}
function overview() {
  const features = cards().map((c) => ({ c, f: freshFeature(c) }));
  const level = (name) => features.filter((x) => x.f.level === name);
  const needs = attention();
  const live = work.open.filter((r) => freshRun(r).level === 'live');
  const busySessions = allSessions().filter((s) => s.state === 'Running' && !live.some((r) => r.agent === s.role && (!s.change || r.change === s.change)));
  const working = live.length + busySessions.length;
  // Work under way: started and not finished. Planned and parked features stay on the Features page.
  const open = features.filter((x) => !['done', 'idle'].includes(x.f.level)).map((x) => x.c);
  const outside = cards().filter((c) => !c.track),
    p = planned();
  const spend = sessions(),
    cost = costOf(spend, priceOf);
  const known = new Map(features.map((x) => [x.c, x.f]));
  const tile = (name, text) =>
    link('kanban?fresh=' + name, `<strong>${level(name).length}</strong><span class="fresh ${name}"><i></i>${text}</span>`, 'count');
  return (
    `<section class="now"><h1>${working ? `${plural(working, 'agent')} working on ${plural(level('live').length, 'feature')}` : 'No agents are working right now'}</h1>
    <p>${needs.length ? `<b class="amber">${plural(needs.length, 'thing needs', 'things need')} you.</b>` : 'Nothing needs you.'} ${level('stale').length ? `${plural(level('stale').length, 'feature')} went stale and ${level('stale').length === 1 ? 'is' : 'are'} kept out of the way below.` : 'No stale features.'}</p>
    ${activityFailed ? '<p class="amber">OpenCode cannot be reached, so agents without a run may be missing here.</p>' : ''}</section>` +
    `<h2 class="mb">Features by activity</h2><nav class="counts" aria-label="Features by activity">${tile('live', 'Working now')}${tile('waiting', 'Waiting for you')}${tile('recent', 'Active in 24 h')}${tile('stale', 'Stale')}${level('unknown').length ? tile('unknown', 'Unknown') : ''}${tile('idle', 'Not started or parked')}${tile('done', 'Done')}</nav>` +
    (needs.length ? box('Needs you', needs.map((r) => r.html).join(''), link('threads/human', 'All threads for me ›', 'blue')) : '') +
    `<section><div class="spread mb"><h2>Work under way</h2>${link('kanban', 'All features ›', 'blue')}</div><div class="cards">${split('home', open, (c) => known.get(c), featureCard, 'No features under way.')}</div></section>` +
    `<div class="grid gap">${box(
      `Cost, last ${days() === 1 ? '24 hours' : days() + ' days'}`,
      `<div class="pad"><strong class="big">${costText(cost)}</strong><p>${costNote(cost)}</p></div>` + costBars(spend, 4),
      link('costs', 'Cost details ›', 'blue'),
    )}
    ${box('Roadmap progress', tracks().map(lane).join('') + line('plan/outside', 'Outside roadmaps', plural(outside.length, 'more feature')), pill(`${p.filter((c) => c.archived).length} of ${p.length} done`, 'green'))}</div>
    <div class="grid gap">${box('Latest threads', data.threads.slice(0, 3).map((t) => threadRow(t)).join(''), link('threads', 'All threads ›', 'blue'))}
    ${box('Look further', line('history', 'Work history', 'Every report, run and request') + line('plan/critical', 'What controls the finish date?', 'Explore dependencies and model delays') + line('insights', 'Factory performance', 'Throughput, traces and lessons'))}</div>` +
    rule()
  );
}
function kanban() {
  const fresh = filters.get('fresh');
  const known = new Map(cards().map((c) => [c, freshFeature(c)]));
  const list = cards().filter(
    (c) =>
      (!filters.get('source') || c.sources.includes(filters.get('source'))) &&
      (!filters.get('agent') || [c.agent, ...runsFor(c).map((r) => r.agent)].includes(filters.get('agent'))) &&
      (!fresh || known.get(c).level === fresh) &&
      matches(c.id, title(c.id), c.title, owners(c)),
  );
  const groups = [
    ['active', 'In progress', (c) => c.column === 'in-progress'],
    ['blocked', 'Blocked', (c) => c.column === 'blocked'],
    ['ready', 'Ready to start', (c) => c.state === 'Ready to start'],
    ['waiting', 'Waiting or parked', (c) => ['Waiting', 'Check evidence', 'Parked'].includes(c.state)],
    ['done', 'Done', (c) => c.archived],
  ];
  const keep = (href) => href + (String(filters) ? '?' + filters : '');
  const tile = (c, f) =>
    link(
      'change/' + c.id,
      `<b>${esc(title(c.id))}</b>${featureTag(c, f)}
        <small>${esc(
          c.issue ||
            c.deps
              .filter((k) => !card(k)?.archived)
              .map((k) => 'After ' + title(k))
              .join(', ') ||
            nextStep(c),
        )}</small>
        <p>${esc(owners(c))}</p>${['In progress', 'Blocked', 'Ready to start', 'Archived', 'Parked'].includes(c.state) ? '' : status(c)}`,
      'tile',
    );
  return (
    heading('Features', pill(plural(list.length, 'feature'))) +
    `<div class="row">${queryInput()}${select('fresh', 'Activity', [['', 'Any'], ...Object.entries(levels)], fresh)}${select('source', 'Source', [['', 'All worktrees'], ...rootOptions()], filters.get('source'))}${select('agent', 'Agent', [['', 'All'], ...roleList()], filters.get('agent'))}</div>` +
    `<div class="tabs">${[['all', 'Board'], ...groups.map(([k, t, test]) => [k, `${t} · ${list.filter(test).length}`])]
      .map(([k, t]) => link(keep('kanban/' + k), esc(t), `btn ${k === (id || 'all') ? 'on' : ''}`))
      .join('')}</div>` +
    `<div class="cols">${groups
      .filter(([k]) => (id && id !== 'all' ? k === id : k !== 'done' || fresh === 'done'))
      .map(([k, t, test]) => {
        const items = list.filter(test);
        const old = items.filter((c) => known.get(c).level === 'stale').length;
        return `<section class="col"><h3>${t} · ${items.length - old}${old ? ` <small>+ ${old} stale</small>` : ''}</h3><div class="scroll">${
          fresh === 'stale'
            ? items.map((c) => tile(c, known.get(c))).join('') || empty('No features')
            : split('col-' + k, items, (c) => known.get(c), tile, 'No features.')
        }</div></section>`;
      })
      .join('')}</div>` +
    rule()
  );
}
function plan() {
  const mode = id || 'roadmaps',
    p = planned(),
    n = p.filter((c) => c.archived).length;
  const top =
    heading('Plan', pill(`${n} of ${p.length} features done`)) +
    tabs(
      'plan',
      [
        ['roadmaps', 'Roadmaps'],
        ['timeline', 'Timeline'],
        ['critical', 'Critical path'],
        ['forecast', 'Forecast'],
        ['outside', 'Outside roadmaps'],
      ],
      mode,
    );
  if (mode === 'outside') return top + box('Outside roadmaps', changeList(cards().filter((c) => !c.track)));
  if (mode === 'roadmaps')
    return (
      top +
      `<section class="box">${tracks()
        .map(
          (t) =>
            lane(t) +
            (section === t
              ? `<div class="scroll">${p
                  .filter((c) => c.track === t)
                  .map((c) => change(c, 'dependencies'))
                  .join('')}</div>`
              : ''),
        )
        .join('')}</section>` +
      box(
        'Review dependencies',
        p
          .filter((c) => c.issue)
          .map((c) => line(`change/${c.id}/dependencies`, title(c.id), c.issue, pill('Check', 'amber')))
          .join(''),
      )
    );
  const value = (key, fallback, choices) =>
    choices.includes(Number(filters.get(key))) && filters.has(key) ? Number(filters.get(key)) : fallback;
  const d = value('days', 2, [1, 2, 3, 5]),
    delay = value('delay', 0, [0, 2, 5, 10]),
    rate = value('capacity', 5, [1, 3, 5, 10, 15]);
  const target = filters.get('target') || p.find((c) => !c.archived && !c.issue)?.id || '',
    m = schedule(p, d, target, delay, rate);
  const pick = (key, text, nums, val) =>
    select(
      key,
      text,
      nums.map((n) => [n, n]),
      val,
    );
  const controls = `<div class="row box pad">${pick('days', 'Days / change', [1, 2, 3, 5], d)}${pick('capacity', 'Changes / week', [1, 3, 5, 10, 15], rate)}
    ${select(
      'target',
      'Delay',
      m.ordered.map((r) => [r.id, title(r.id)]),
      target,
    )}${pick('delay', 'Extra days', [0, 2, 5, 10], delay)}</div>`;
  const warning = `<p class="note">What-if · parallel starts, five-day weeks, uniform durations. ${m.excluded} unresolved changes excluded. These are lower bounds for the modeled subset, not delivery dates.</p>`;
  const finish = (days) => {
    const dt = new Date();
    while (days > 0) {
      dt.setDate(dt.getDate() + 1);
      if (dt.getDay() % 6) days--;
    }
    return dt.toLocaleDateString();
  };
  if (mode === 'forecast')
    return (
      top +
      controls +
      stats([
        ['Modeled', m.ordered.length],
        ['Path', m.days + 'd'],
        ['Capacity', m.capacityDays + 'd'],
        ['Earliest', m.bound + 'd', null, 'blue'],
      ]) +
      box(
        'Earliest modeled finish',
        `<div class="pad"><h2>${finish(m.bound)}</h2><p>${m.capacityDays > m.days ? 'Capacity' : 'Dependency chain'} sets the lower bound. Uses the larger of path duration and remaining work divided by weekly throughput.</p></div>`,
      ) +
      warning
    );
  const items = m.ordered.filter((r) =>
    mode === 'timeline' ? !filters.get('track') || card(r.id).track === filters.get('track') : m.path.has(r.id),
  );
  return (
    top +
    controls +
    warning +
    `<section class="box gap pad"><div class="spread mb"><h2>${mode === 'timeline' ? 'Earliest starts' : 'Longest remaining chain'} · ${m.days} days</h2>
    ${mode === 'timeline' ? select('track', 'Track', [['', 'All'], ...tracks().map((t) => [t, title(t)])], filters.get('track')) : ''}</div>
    <div class="axis"><span>Start</span><span>${finish(m.days)}</span></div><div class="scroll">${items.map((r) => link(`change/${r.id}/dependencies`, `<span>${esc(title(r.id))}<small> · ${r.end - r.start}d</small></span>${rail(r.start, r.end - r.start, m.days, m.path.has(r.id) ? 'b' : 'm')}`, 'gantt')).join('') || empty('No remaining modeled changes.')}</div><p>Blue marks a critical path. Select a bar to inspect dependencies.</p></section>`
  );
}
function inspect() {
  const c = card(id);
  if (!c) return empty('Change unavailable');
  const t = section || 'summary';
  const top =
    heading(title(id), featureTag(c) + status(c)) +
    `<p>${esc(c.title)}</p><p class="mono">${esc(id)} · ${esc(c.wt || c.track)}</p>` +
    tabs(
      'change/' + id,
      [
        ['summary', 'Summary'],
        ['dependencies', 'Dependencies'],
        ['history', 'History'],
        ['evidence', 'Threads'],
        ['traces', 'Traces'],
      ],
      t,
    );
  if (t === 'dependencies') {
    const nodes = (start, reverse = false) => {
      const seen = new Set([start.id]);
      function walk(c) {
        const list = reverse ? cards().filter((d) => d.deps.includes(c.id)) : c.deps.map(card);
        return list
          .filter(Boolean)
          .map((d) => {
            if (seen.has(d.id)) return change(d, 'dependencies');
            seen.add(d.id);
            const nested = walk(d);
            return (
              change(d, 'dependencies') +
              (nested ? `<details class="branch"><summary>Follow ${esc(title(d.id))}</summary>${nested}</details>` : '')
            );
          })
          .join('');
      }
      return walk(start);
    };
    return (
      top +
      `<p class="note">${esc(c.issue || c.depends || 'No dependencies recorded')}</p><div class="grid gap">${box('Prerequisites', nodes(c))}${box('Downstream', nodes(c, true))}</div>`
    );
  }
  if (t === 'history')
    return (
      top +
      link('history?change=' + enc(id), 'All records for this change ›', 'blue') +
      box(
        'Stage reports',
        c.entries
          .slice()
          .reverse()
          .map((e) =>
            line(
              `change/${id}/traces?stage=${enc(e.stage)}`,
              `${e.stage} · ${e.agent}`,
              [ago(Number.isFinite(Date.parse(e.ts)) ? Date.parse(e.ts) : null), date(e.ts)].join(' · '),
              pill(e.status, e.status === 'PASS' ? 'green' : 'amber'),
            ),
          )
          .join(''),
      )
    );
  if (t === 'evidence')
    return (
      top +
      box(
        'Related threads',
        split('related', threadsBy.get(id) || [], freshThread, threadRow, 'No current threads.'),
      )
    );
  if (t === 'traces') return top + traceList();
  const f = freshFeature(c);
  const runs = work.open.filter((r) => r.change === id);
  const cost = featureCost(c);
  return (
    top +
    steps(c) +
    box(
      nextStep(c),
      `<div class="pad"><p>${esc(c.issue || c.demo || '')}</p><b>${c.stage ? `${esc(stepName(c.stage))} · ${esc(c.status || 'No verdict')}` : 'No step reported yet'}</b><p>Last report: ${c.agent ? `${esc(person(c.agent))} · ${when(Number.isFinite(Date.parse(c.ts)) ? Date.parse(c.ts) : null)}` : 'none recorded'}</p>
      <p>Last activity of any kind: ${when(f.at)}. ${esc(f.why)}.</p>
      ${c.reservation ? `<p>Reserved ${when(c.reservation.started ?? null)} on ${esc(c.reservation.branch)}${f.level === 'stale' ? '. <b class="amber">It still holds its reservation.</b>' : ''}</p>` : ''}
      ${c.parked ? `<p>Parked ${when(c.parked.time)}${c.parked.reason ? ': ' + esc(c.parked.reason) : ''}</p>` : ''}
      ${cost ? `<p>Estimated cost of its sessions: <b>${esc(cost)}</b> at OpenRouter prices</p>` : ''}
      ${c.derived ? pill('Inferred activity · verify log', 'amber') : ''}</div>` +
        (c.factoryLast ? line('thread/' + c.factoryLast.key, c.factoryLast.subject, `Director's last status · ${ago(Date.parse(c.factoryLast.ts))}`) : ''),
    ) +
    box('Agents on this feature', runs.length ? split('feature-runs', runs, freshRun, runRow, 'No current run.', NO_CONTACT) : empty('No live agent attached, so there is nothing to pause or retry.'))
  );
}

/** The step a thread was posted for, or `general`. These are the sub-channels. */
const topicOf = (t) =>
  !t.stage ? 'general' : (STEPS.find(({ test }) => test.test(t.stage))?.name || t.stage).toLowerCase();
const channelOf = (t) => t.change || '-';
const channelName = (id) => (id === '-' ? 'project' : id.replace(/^add-/, ''));
const kindNames = {
  message: 'Message',
  question: 'Question',
  challenge: 'Challenge',
  'red-flag': 'Finding',
  answer: 'Answer',
  decision: 'Decision',
  status: 'Status',
  'review-request': 'Review request',
};
const channelLink = (id, topic) => `threads/all?change=${enc(id)}${topic ? '&topic=' + enc(topic) : ''}`;
/** Left side: one channel per feature, its steps below it, with old channels folded away. */
function channels(selected, topic) {
  const groups = Map.groupBy(data.threads, channelOf);
  const list = [...new Set([...groups.keys(), ...cards().map((c) => c.id)])].map((id) => {
    const rows = groups.get(id) || [];
    const c = card(id);
    const best = rows.map(freshThread).sort(byFreshness)[0];
    return { id, rows, f: c ? freshFeature(c) : best || { level: 'unknown', at: null, why: 'No activity recorded' } };
  });
  // Nothing about the whole project belongs to a feature, so it never counts as stale work.
  const project = list.filter((x) => x.id === '-');
  const rest = list.filter((x) => x.id !== '-').sort((a, b) => byFreshness(a.f, b.f));
  const badge = (rows) => {
    const mine = rows.filter((t) => t.yours).length;
    const open = rows.filter((t) => t.open).length;
    return mine
      ? `<span class="badge mine" title="${mine} waiting for you">${mine}</span>`
      : open
        ? `<span class="badge" title="${open} open">${open}</span>`
        : '';
  };
  const row = ({ id, rows, f }, expand) => {
    const topics = Map.groupBy(rows, topicOf);
    const order = [...STEPS.map((step) => step.name.toLowerCase())];
    const names = [...topics.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
    const on = id === selected;
    return (
      `<a class="channel ${f.level} ${on && !topic ? 'on' : ''}" href="#${esc(channelLink(id))}" title="${esc(`${levels[f.level]}: ${f.why}`)}" ${on && !topic ? 'aria-current="true"' : ''}><span class="fresh ${f.level}"><i></i></span><span class="grow"># ${esc(channelName(id))}</span>${id === '-' ? '' : `<small>${f.at === null ? '' : when(f.at)}</small>`}${badge(rows)}</a>` +
      (expand || on
        ? names
            .map(
              (name) =>
                `<a class="channel sub ${on && topic === name ? 'on' : ''}" href="#${esc(channelLink(id, name))}" ${on && topic === name ? 'aria-current="true"' : ''}><span class="grow">${esc(name)}</span>${badge(topics.get(name)) || `<small>${topics.get(name).length}</small>`}</a>`,
            )
            .join('')
        : '')
    );
  };
  const section = (key, name, items, why) =>
    items.length
      ? fold('channels-' + key, `${name} · ${items.length}`, items.map((x) => row(x)).join(''), why, items.some((x) => x.id === selected))
      : '';
  const at = (...names) => rest.filter((x) => names.includes(x.f.level));
  const mode = route === 'threads' && !selected ? id || 'all' : '';
  const top = (key, text, extra = '') =>
    `<a class="channel ${mode === key ? 'on' : ''}" href="#threads/${key}"><span class="grow">${text}</span>${extra}</a>`;
  return `<details class="channels box" data-key="channels" ${innerWidth > 740 ? 'open' : ''}><summary><b>Channels</b></summary><nav class="scroll" aria-label="Channels">
    ${top('all', 'All threads', `<small>${data.threads.length}</small>`)}${top('human', 'Needs me', badge(data.threads.filter((t) => t.yours)))}${top('open', 'Open threads', `<small>${data.threads.filter((t) => t.open).length}</small>`)}
    <h3>Features</h3>${at('live', 'waiting', 'recent', 'unknown').map((x) => row(x, true)).join('') || '<small class="pad">No current feature.</small>'}
    ${project.length ? `<h3>No feature</h3>${project.map((x) => row(x, true)).join('')}` : ''}
    ${section('stale', 'Stale', at('stale'), 'over 24 h')}${section('idle', 'Not started or parked', at('idle'), '')}${section('done', 'Done', at('done'), '')}</nav></details>`;
}
const avatar = (role) => {
  const name = person(role);
  const hue = [...String(role)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return `<span class="avatar" style="--h:${hue}" aria-hidden="true">${esc(initials)}</span>`;
};
/** One message: who, in which role, when, for whom, and which step or task it concerns. */
function post(m, root, extra = '') {
  const at = Date.parse(m.ts);
  const run = m.run && data.runs.find((r) => r.run === m.run);
  const about = [
    m.to?.length && `to ${m.to.map((r) => `<b>${esc(person(r))}</b>`).join(', ')}`,
    m.owner && `owner <b>${esc(person(m.owner))}</b>`,
    root && m.stage && `step <b>${esc(stepName(m.stage))}</b>`,
    m.assignment && `task <b>${esc(m.assignment)}</b>`,
    run && link('run/' + run.run, `attempt ${run.attempt} of this run`, 'blue'),
    root && m.refs?.length && `files <code>${esc(m.refs.join(', '))}</code>`,
  ].filter(Boolean);
  const text = esc(m.body).replace(/(^|\s)@([a-z][\w-]+)/g, '$1<span class="mention">@$2</span>');
  return `<div class="post">${avatar(m.author)}<div class="grow"><div class="who"><b>${esc(person(m.author))}</b> <code>${esc(m.author)}</code> ${m.kind === 'message' ? '' : pill(kindNames[m.kind] || m.kind, m.kind === 'red-flag' ? 'red' : '')} ${m.severity ? pill(m.severity, 'amber') : ''}
    <small>${when(Number.isFinite(at) ? at : null)} · ${Number.isFinite(at) ? esc(new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) : ''} · ${esc(m.id)}</small></div>
    ${root ? `<h3>${esc(m.subject || '')}</h3>` : ''}${text ? `<div class="text">${text}</div>` : ''}${about.length ? `<p class="about">${about.join(' · ')}</p>` : ''}${extra}</div></div>`;
}
const actionNames = { ack: 'Acknowledge', fix: 'Mark as fixed', verify: 'Confirm the fix' };
const settled = (m) =>
  m.status === 'n/a'
    ? ''
    : pill(title(m.status) + (m.ackedBy && m.status === 'acked' ? ` by ${person(m.ackedBy)}` : '') + (m.fixedBy && m.status === 'fixed' ? ` by ${person(m.fixedBy)}` : ''), m.status === 'closed' ? 'green' : 'amber');
/** A root message with its replies hanging below it. `full` shows every reply and the actions. */
function conversation(t, f = freshThread(t), full = false) {
  const items = full ? t.items : bodies.get(t.key)?.items;
  const head = `<div class="spread where"><small>${filters.get('change') ? '' : link(channelLink(channelOf(t)), '# ' + esc(channelName(channelOf(t))), 'blue') + ' › '}${esc(topicOf(t))} · ${esc(t.wt)}</small>${tag(f, settledWord(t))}</div>`;
  if (!items)
    return `<article class="thread">${head}${post({ ...t, body: '', to: t.targets }, true, '<small>Loading messages…</small>')}</article>`;
  const [first, ...replies] = items;
  const act = (m) =>
    full && (m.status !== 'n/a' || m.actions.length)
      ? `<div class="row gap">${settled(m)}${m.actions.map((a) => `<button data-transition="${a}" data-id="${esc(m.id)}">${actionNames[a] || title(a)}</button>`).join('')}</div>`
      : '';
  const early = full ? [] : replies.slice(0, -2);
  const late = full ? replies : replies.slice(-2);
  const names = [...new Set(replies.map((m) => m.author))];
  const summary = replies.length
    ? `<div class="replies"><small><b>${plural(replies.length, 'reply', 'replies')}</b> from ${esc(names.map(person).join(', '))} · last ${when(Date.parse(replies.at(-1).ts))}</small>
      ${early.length ? fold('early-' + t.key, `Show ${plural(early.length, 'earlier reply', 'earlier replies')}`, early.map((m) => post(m, false)).join('')) : ''}${late.map((m) => post(m, false, act(m))).join('')}</div>`
    : '';
  return `<article class="thread">${head}${post({ stage: t.stage, ...first }, true, full ? act(first) : settled(first))}${summary}${full ? '' : `<div class="answer">${link('thread/' + t.key, t.yours ? 'Answer in thread' : 'Reply or see details ›', t.yours ? 'btn primary' : 'blue')}</div>`}</article>`;
}
const PAGE = 20;
function matchingThreads() {
  const mode = id || 'all',
    source = filters.get('source'),
    to = filters.get('to'),
    channel = filters.get('change'),
    topic = filters.get('topic');
  return data.threads.filter(
    (t) =>
      (!source || t.sources.includes(source)) &&
      (!to || t.targets.includes(to)) &&
      (!channel || channelOf(t) === channel) &&
      (!topic || topicOf(t) === topic) &&
      (mode === 'all' || (mode === 'open' && t.open) || (mode === 'human' && (t.yours || t.human)) || mode === t.kind) &&
      matches(t.subject, t.id, t.author, person(t.author), t.change, t.kind, t.targets),
  );
}
function threads() {
  const mode = id || 'all',
    channel = filters.get('change') || '',
    topic = filters.get('topic') || '',
    by = filters.get('group');
  const layout = (main) => `<div class="slack">${channels(channel, topic)}<section class="talk">${main}</section></div>`;
  if (mode === 'post') return layout(heading('New thread') + compose());
  const list = matchingThreads()
    .map((t) => ({ t, f: freshThread(t) }))
    // Waiting for you first, then newest. Stale threads fold away.
    .sort((a, b) => Number(b.t.yours) - Number(a.t.yours) || b.t.ts.localeCompare(a.t.ts));
  const stale = list.filter((x) => x.f.level === 'stale');
  const current = list.filter((x) => x.f.level !== 'stale');
  const size = Math.max(PAGE, Number(filters.get('show')) || 0);
  const shown = current.slice(0, size);
  const groups = Map.groupBy(shown, ({ t }) => (by ? t[by] || 'Unassigned' : ''));
  const c = card(channel);
  const keep = (key) => {
    const params = new URLSearchParams(filters);
    params.delete('show');
    return `threads/${key}${String(params) ? '?' + params : ''}`;
  };
  const top = channel
    ? `<div class="spread mb"><h1># ${esc(channelName(channel))}${topic ? ` <span class="muted">› ${esc(topic)}</span>` : ''}</h1><div class="row">${c ? featureTag(c) + link('change/' + channel, 'Open feature') : ''}${link('threads/post' + (c ? '?change=' + enc(channel) : ''), 'New thread', 'btn primary')}</div></div>`
    : heading('Threads', link('threads/post', 'New thread', 'btn primary'));
  return layout(
    top +
      `<div class="row">${queryInput()}${select('source', 'Source', [['', 'All worktrees'], ...rootOptions()], filters.get('source'))}
    ${select('to', 'To', [['', 'All'], ...[...new Set(data.threads.flatMap((t) => t.targets))].sort().map((r) => [r, person(r)])], filters.get('to'))}
    ${select(
      'group',
      'Group',
      [
        ['', 'None'],
        ['change', 'Change'],
        ['author', 'Author'],
        ['severity', 'Severity'],
        ['kind', 'Kind'],
      ],
      by,
    )}</div><div class="tabs">` +
      [
        ['all', 'All'],
        ['human', 'Needs me'],
        ['open', 'Open'],
        ['review-request', 'Reviews'],
        ['red-flag', 'Findings'],
        ['question', 'Questions'],
        ['challenge', 'Challenges'],
        ['decision', 'Decisions'],
        ['status', 'Status'],
      ]
        .map(([k, text]) => link(keep(k), text, `btn ${k === mode ? 'on' : ''}`))
        .join('') +
      '</div>' +
      ([...groups]
        .map(
          ([group, items]) =>
            (by ? `<h2 class="gap mb">${esc(by === 'author' ? person(group) : by === 'kind' ? kindNames[group] || group : group)} · ${items.length}</h2>` : '') +
            items.map(({ t, f }) => conversation(t, f)).join(''),
        )
        .join('') || empty(stale.length ? 'No current threads here.' : 'No matching threads.')) +
      (current.length > size ? `<button data-more="${size + PAGE}">Show ${Math.min(PAGE, current.length - size)} more of ${current.length}</button>` : '') +
      (stale.length
        ? fold('stale-threads', `Stale · ${stale.length}`, stale.map(({ t, f }) => threadRow(t, f)).join(''), 'open, with no reply for over 24 hours')
        : '') +
      rule(),
  );
}
function compose(t) {
  const draft = drafts.get(t?.key || 'post') || {};
  return `<form class="box pad gap" id="compose"><div class="row mb">
    ${select(
      'source',
      'Worktree',
      rootOptions().filter(([key]) => !t || t.sources.includes(key)),
      draft.source || t?.source,
    )}
    ${
      t
        ? ''
        : select(
            'kind',
            'Kind',
            values(['message', 'challenge', 'question', 'red-flag', 'review-request', 'decision']),
            draft.kind || 'message',
          ) +
          select('change', 'Change', [['', 'Unassigned'], ...cards().map((c) => [c.id, title(c.id)])], draft.change ?? filters.get('change')) +
          `<input id="subject" aria-label="Subject" placeholder="@agent: subject" value="${esc(draft.subject)}" maxlength="300" required>`
    }
    </div><textarea id="body" required maxlength="24000" placeholder="Write as human…" aria-label="Message">${esc(draft.body)}</textarea>
    <div class="spread gap"><small>Human · ${t ? 'Reply to ' + esc(t.id) : 'New conversation'}</small><button class="primary">${t ? 'Reply' : 'Post'}</button></div></form>`;
}
function discussion() {
  if (thread?.key !== id) return empty('Loading conversation…');
  const channel = channelOf(thread);
  return `<div class="slack">${channels(channel, topicOf(thread))}<section class="talk"><div class="spread mb"><h1>${link(channelLink(channel), '# ' + esc(channelName(channel)), '')} <span class="muted">› ${esc(topicOf(thread))}</span></h1>${card(channel) ? link('change/' + channel, 'Open feature') : ''}</div>
    ${conversation(thread, freshThread(thread), true)}${compose(thread)}</section></div>`;
}
function search() {
  return (
    heading('Search workspace') +
    queryInput() +
    `<div class="box scroll gap">${
      changeList(cards().filter((c) => matches(c.id, title(c.id), c.title))) +
        roleList()
          .filter(([r]) => matches(r))
          .map(([r]) => line('agents/' + enc(r), person(r), 'Agent'))
          .join('') +
        data.threads
          .filter((t) => matches(t.id, t.subject, t.author, t.change))
          .map((t) => threadRow(t))
          .join('') || empty('No matching records.')
    }</div>`
  );
}
const days = () => ([1, 7, 30].includes(+filters.get('window')) ? +filters.get('window') : 7);
const windowSelect = () =>
  select(
    'window',
    'Period',
    [
      ['1', '24 hours'],
      ['7', '7 days'],
      ['30', '30 days'],
    ],
    days(),
  );
const traceNote = () =>
  trace?.error
    ? empty('Langfuse unavailable. Local evidence is still available.')
    : !trace
      ? empty('Loading factory telemetry…')
      : `<p class="note">${trace.partial ? 'Partial coverage · ' : ''}Langfuse · ${trace.observations.length} observations · ${date(trace.asOf)}</p>`;
const observations = () => trace?.observations || [];
const traceHref = (o) => `trace/${enc(o.trace)}?window=${days()}&change=${enc(o.change)}`;
function reportedUsage(items) {
  const reported = items.filter((o) => o.sessionUsage).sort((a, b) => b.start - a.start);
  if (!reported.length) return '';
  return box(
    'Reported session usage',
    `<p class="pad">Snapshots can overlap. They are not added to per-call totals. A reported $0 does not establish that the provider charged nothing.</p>` +
      reported
        .map((o) =>
          line(
            `trace/${enc(o.trace)}/${enc(o.id)}?window=${days()}&change=${enc(o.change)}`,
            `${count(o.sessionUsage.input)} input · ${count(o.sessionUsage.output)} output`,
            `${title(o.change)} · ${date(o.start)}`,
            pill(money(o.sessionUsage.cost)),
          ),
        )
        .join(''),
  );
}
function traceList() {
  const stage = filters.get('stage'),
    groups = Map.groupBy(
      observations().filter((o) => !stage || o.stage === stage),
      (o) => o.trace,
    );
  return `<div class="row gap">${windowSelect()}${stage ? pill(stage) : ''}</div>${traceNote()}<div class="gap">${box('Factory traces', [...groups.values()].map((items) => line(traceHref(items[0]), `${title(items[0].change)} · ${items[0].stage}`, `${items.length} observations · ${date(items[0].start)}`, pill(money(usage(items).cost)))).join(''))}</div>`;
}
function traceDetail() {
  const items = observations()
    .filter((o) => o.trace === id)
    .sort((a, b) => a.start - b.start);
  if (!items.length) return traceNote() + empty('No correlated spans for this window.');
  const start = Math.min(...items.map((o) => o.start)),
    end = Math.max(...items.map((o) => o.end || o.start)),
    u = usage(items);
  const picked = items.find((o) => o.id === section) || items[0];
  const level = (o) => {
    let n = 0;
    while (o?.parent && n < 6) {
      o = items.find((p) => p.id === o.parent);
      n++;
    }
    return n;
  };
  return (
    heading('Langfuse trace explorer', pill(picked.stage)) +
    (card(picked.change) ? change(card(picked.change)) : empty('No matching local change.')) +
    stats([
      ['Observed span', duration(end - start)],
      ['Input', count(u.input)],
      ['Output', count(u.output)],
      ['Cost USD', money(u.cost)],
    ]) +
    box(
      'Observation waterfall',
      `<div class="pad"><div class="axis"><span>0s</span><span>${duration(end - start)}</span></div>
    ${items.map((o) => link(`trace/${enc(id)}/${enc(o.id)}?${filters}`, `<span>${'↳ '.repeat(level(o))}${esc(o.name)} · ${o.end ? duration(o.end - o.start) : 'No end'}</span>${rail(o.start - start, Math.max(1, (o.end || o.start) - o.start), Math.max(1, end - start), o === picked ? 'g' : 'b')}`, `gantt ${o === picked ? 'selected' : ''}`)).join('')}</div>`,
    ) +
    `<section class="box pad"><h2>${esc(picked.name)} · ${esc(picked.type)}</h2><p class="mono">${esc(picked.id)}</p><p>${date(picked.start)} · ${money(picked.cost)} · ${count(picked.input)} input / ${count(picked.output)} output</p></section>` +
    reportedUsage([picked])
  );
}
function sessions() {
  const since = Date.now() - days() * 86400000;
  return allSessions().filter((s) => s.updated >= since || s.state === 'Running');
}
function activityNote() {
  if (activityFailed)
    return `<p class="note amber">OpenCode service unavailable. ${activity ? 'Last read ' + when(activity.asOf) + '. What runs now is unknown.' : 'No local session records available.'}</p>`;
  if (!activity) return `<p class="note">Checking OpenCode sessions…</p>`;
  return `<p class="note">${activity.partial ? 'Partial history. ' : ''}OpenCode checked ${when(activity.asOf)}${activity.live ? '' : ', but it did not say what runs now'}. Tokens and costs cover the whole life of each session active in this period.</p>`;
}
const rateNames = {
  input: 'Input',
  output: 'Output',
  reasoning: 'Reasoning',
  read: 'Cache read',
  write: 'Cache write',
};
const rateKey = (model) => 'factory-rates:' + model;
function rates(model) {
  try {
    return JSON.parse(localStorage.getItem(rateKey(model))) || {};
  } catch {
    return {};
  }
}
/** Your own saved prices win, then an exact OpenRouter match. No match means no price. */
function priceOf(model) {
  const own = rates(model);
  if (Object.keys(own).length) return { rates: own, own: true };
  const found = matchModel(model, prices?.models || []);
  return found && { rates: found.rates, id: found.id, tiered: found.tiered };
}
const costText = (cost) =>
  cost.usd === null ? (cost.total ? 'No price' : 'No usage') : money(cost.usd) + (cost.priced < cost.total ? ' +' : '');
function costNote(cost) {
  const missing = cost.total - cost.priced;
  const ownPrices = [...new Set(sessions().map((s) => s.model))].filter((m) => priceOf(m)?.own).length;
  return [
    `Estimate at OpenRouter prices for ${plural(cost.total, 'session')}.`,
    missing ? `${plural(missing, 'session has', 'sessions have')} no price and ${missing === 1 ? 'is' : 'are'} not counted.` : '',
    ownPrices ? `${plural(ownPrices, 'model uses', 'models use')} your own prices.` : '',
    prices && !prices.asOf ? 'The OpenRouter price list could not be loaded.' : '',
  ]
    .filter(Boolean)
    .join(' ');
}
const priceNote = () =>
  !prices
    ? 'Loading OpenRouter prices…'
    : !prices.asOf
      ? 'OpenRouter prices could not be loaded. Estimates return once this computer can reach openrouter.ai.'
      : `OpenRouter prices from ${when(prices.asOf)}${prices.stale ? ', older than a day because a refresh failed' : ''}.`;
const byRole = (rows) =>
  [...Map.groupBy(rows, (s) => s.role)]
    .map(([role, list]) => ({ role, list, cost: costOf(list, priceOf) }))
    .sort((a, b) => (b.cost.usd ?? -1) - (a.cost.usd ?? -1));
/** One bar per agent, longest first, with its cost beside it. */
function costBars(rows, limit = Infinity) {
  const all = byRole(rows);
  const max = all[0]?.cost.usd || 0;
  return all
    .slice(0, limit)
    .map(
      ({ role, list, cost }) =>
        `<a class="costbar" href="#agents/${enc(role)}?window=${days()}" title="${esc(`${person(role)}: ${costText(cost)} for ${plural(list.length, 'session')}`)}"><span>${esc(person(role))}</span>${bar(cost.usd || 0, max)}<b>${costText(cost)}</b></a>`,
    )
    .join('');
}
function modelUsage(model, rows) {
  const totals = counters(rows),
    saved = rates(model),
    price = priceOf(model),
    cost = costOf(rows, priceOf);
  const used = price?.rates;
  return `<div class="pad model"><div class="spread"><b>${esc(model)}</b><strong>${costText(cost)}</strong></div>
    <p>${price?.own ? 'Your own prices' : price ? `OpenRouter price for <b>${esc(price.id)}</b>${price.tiered ? '. Base price: OpenRouter charges more for some requests, such as very long prompts' : ''}` : prices?.asOf ? 'Not on the OpenRouter list under this name, so it has no price' : 'No price loaded'} · ${plural(rows.length, 'session')} · OpenCode reported ${money(totals.cost)}</p>
    ${table(
      ['Tokens', ...categories.map((k) => rateNames[k])],
      [
        ['Used', ...categories.map((k) => `<span title="${count(totals[k])}">${compact(totals[k])}</span>`)],
        ['USD per million', ...categories.map((k) => (Number.isFinite(used?.[k]) ? `$${used[k]}` : 'Not listed'))],
      ],
    )}
    <details data-key="rates-${esc(model)}"><summary class="blue">Use my own prices · USD / million tokens</summary>
    <form data-rates="${esc(model)}" class="row">
    ${categories.map((k) => `<label>${rateNames[k]} <input type="number" min="0" max="1000000" step="any" name="${k}" value="${esc(saved[k])}" placeholder="Unset"></label>`).join('')}
    <button>Save prices</button></form><p>Your prices replace OpenRouter's for this model. Leave every field empty to go back. A blank price on a used category leaves the model without an estimate. Stored in this browser.</p></details></div>`;
}
function localUsage() {
  const all = sessions();
  const scope = filters.get('scope') || 'all';
  const list = all.filter(
    (s) => scope === 'all' || (scope === 'factory' && s.scope !== 'Specialist') || s.scope === scope,
  );
  const totals = counters(list);
  const cost = costOf(list, priceOf);
  const models = [...Map.groupBy(list, (s) => s.model)];
  const tokens = categories.reduce((n, k) => n + totals[k], 0);
  if (!activity) return activityNote();
  return (
    `<section class="now"><small>Estimated cost at OpenRouter prices</small><strong class="big">${costText(cost)}</strong><p>${costNote(cost)}</p></section>` +
    stats([
      ['OpenCode reported', money(totals.cost), null, '', totals.cost === 0 ? '$0 often means no price is set there' : 'Not an invoice'],
      ['Tokens used', compact(tokens), null, '', `${compact(totals.read)} were cheaper cache reads`],
      ['Input / output', `${compact(totals.input)} / ${compact(totals.output)}`, null, '', `plus ${compact(totals.reasoning)} reasoning`],
      ['Sessions', list.length, null, '', `${cost.priced} priced`],
    ]) +
    `<div class="row">${select(
      'scope',
      'Show',
      [
        ['all', 'All factory roles'],
        ['factory', 'Factory tree'],
        ['Supervisor', 'Supervisor'],
        ['Factory child', 'Factory children'],
        ['Specialist', 'Other specialist sessions'],
      ],
      scope,
    )}</div>` +
    `<div class="grid gap">${box('By agent', costBars(list))}
    ${box(
      'By feature',
      [...Map.groupBy(list, (s) => s.change || '')]
        .map(([k, rows]) => ({ k, rows, cost: costOf(rows, priceOf) }))
        .sort((a, b) => Number(!a.k) - Number(!b.k) || (b.cost.usd ?? -1) - (a.cost.usd ?? -1))
        .map(({ k, rows, cost }) => {
          const right = `<b>${costText(cost)}</b>`;
          return card(k)
            ? line('change/' + k, title(k), plural(rows.length, 'session'), right)
            : `<div class="line"><span class="grow"><b>Not tied to one feature</b><small>${plural(rows.length, 'session')}, such as the director's</small></span>${right}</div>`;
        })
        .join(''),
    )}</div>` +
    box('By model', models.map(([m, rows]) => modelUsage(m, rows)).join('')) +
    `<p class="note">${priceNote()} Each session is priced by its recorded model. Estimates are not invoices: they leave out web searches, discounts, subscriptions and higher prices for very long prompts.</p>` +
    activityNote()
  );
}
function costs() {
  const u = usage(observations());
  return (
    heading('Costs', windowSelect()) +
    localUsage() +
    `<h2 class="gap">Langfuse · separate trace evidence</h2><p>Costs that Langfuse recorded per call. Not added to the numbers above.</p>` +
    traceNote() +
    reportedUsage(observations()) +
    stats([
      ['Input', count(u.input)],
      ['Output', count(u.output)],
      ['Spend USD', money(u.cost)],
      ['Priced', `${u.priced} / ${u.total}`],
    ]) +
    box(
      'Usage by change',
      [...Map.groupBy(observations(), (o) => o.change)]
        .filter(([k]) => card(k))
        .map(([k, a]) =>
          line(
            `change/${k}/traces?window=${days()}`,
            title(k),
            `${usage(a).total} generation / embedding observations`,
            pill(money(usage(a).cost)),
          ),
        )
        .join(''),
    ) +
    `<p class="note">Missing usage or pricing is unavailable, not zero. Totals cover returned factory observations only.</p>`
  );
}
function lessonCard(item, threads) {
  const matches = (threads.get(item.thread) || []).filter((t) => t.change === item.change && t.author === item.reviewer);
  const source = matches.length === 1
    ? link('thread/' + enc(matches[0].key), esc(item.thread), 'blue')
    : esc(item.thread);
  const change = card(item.change) ? link('change/' + enc(item.change), esc(item.change), 'blue') : esc(item.change);
  const withdrawn = item.status === 'retracted';
  return `<article class="lesson pad">
    <div class="spread"><b>${esc(item.role)}</b>${withdrawn ? pill('Retracted', 'amber') : pill('Shadow', 'blue')}</div>
    ${withdrawn ? `<p class="amber">Retracted · ${esc(item.reason || 'Source no longer verified')}</p>` : ''}
    <dl><dt>Cue</dt><dd>${esc(item.cue)}</dd>
      <dt>Proposed action</dt><dd>${esc(item.action)}</dd>
      <dt>Evidence</dt><dd><code>${esc(item.evidence)}</code></dd>
      <dt>Review</dt><dd>${esc(item.reviewer)} · ${source} · ${change}</dd></dl>
    <details><summary>Record identifiers</summary>
      <small>Lesson ID</small><code>${esc(item.id)}</code>
      <small>Evidence SHA-256</small><code>${esc(item.evidenceHash)}</code></details></article>`;
}

function lessonList() {
  const reload = '<button data-lessons>Refresh lessons</button>';
  if (!lessons || lessons.loading) return empty('Checking lesson sources…');
  if (lessons.failed) return box('Review lessons', empty('Lessons unavailable. Check the source and try again.'), reload);
  const role = filters.get('role'), status = filters.get('status');
  const all = lessons.items;
  const matching = all.filter((l) => (!role || l.role === role) && (!status || l.status === status));
  const { items, page, pages } = historyPage(matching, new URLSearchParams({ page: filters.get('page') || '1' }));
  const controls = select('role', 'Role', [['', 'All roles'], ...values(all.map((l) => l.role))], role) +
    select('status', 'Status', [['', 'All records'], ['shadow', 'Shadow'], ['retracted', 'Retracted']], status);
  const pager = pages > 1 ? `<div class="row gap">
    ${page > 1 ? `<button data-lesson-page="${page - 1}">← Previous</button>` : ''}Page ${page} of ${pages}
    ${page < pages ? `<button data-lesson-page="${page + 1}">Next →</button>` : ''}</div>` : '';
  const threads = Map.groupBy(data.threads, (t) => t.id);
  const body = items.map((item) => lessonCard(item, threads)).join('') ||
    empty(all.length ? 'No matching records.' : 'Lessons from verified review findings will appear here.');
  return `<p class="mb">Shadow lessons are for human review only. They never change agent instructions or approvals. Counts show how many lessons were recorded. They do not measure effectiveness.</p>
    <div class="spread mb"><div class="row">${controls}</div>${reload}</div>` +
    box('Review lessons · ' + count(matching.length), body, '<small>Checked ' + esc(date(lessons.asOf)) + '</small>') +
    pager;
}

async function loadLessons() {
  if (lessons?.loading) return;
  const n = epoch;
  lessons = { loading: true };
  render();
  try {
    const response = await api('lessons');
    if (n === epoch) lessons = response.result;
  } catch {
    if (n === epoch) lessons = { failed: true };
  }
  if (n === epoch) render();
}

function insights() {
  const t = id || 'performance',
    now = Date.now(),
    from = now - days() * 86400000;
  const top =
    heading('Insights', t === 'traces' || t === 'lessons' ? '' : windowSelect()) +
    tabs(
      'insights',
      [
        ['performance', 'Performance'],
        ['cost', 'Tokens & cost'],
        ['traces', 'Traces'],
        ['lessons', 'Lessons'],
      ],
      t,
    );
  if (t === 'lessons') return top + lessonList();
  if (t === 'traces') return top + traceList();
  if (t === 'cost') return costs();
  const p = performanceFor(cards(), from, now);
  const retries = data.receipts.filter(
    (r) => r.action === 'retry' && r.status === 'dispatched' && r.time >= from,
  ).length;
  return (
    top +
    stats([
      ['Features finished', p.completed, 'kanban/done'],
      ['Typical time to finish', p.median === null ? 'No data' : duration(p.median), null, '', 'Median, first to last report'],
      ['Passed first time', p.known ? `${Math.round((100 * p.first) / p.known)}%` : 'No data', null, '', 'First verdict of each step'],
      ['Retries', retries, null, '', 'Confirmed redispatches'],
    ]) +
    box(
      'Results by step',
      [
        ...Map.groupBy(
          cards()
            .flatMap((c) => c.entries)
            .filter((e) => Date.parse(e.ts) >= from),
          (e) => e.stage,
        ),
      ]
        .map(([s, a]) => {
          const n = a.filter((e) => e.status === 'PASS').length;
          return `<div class="line"><span class="grow">${esc(stepName(s))}${bar(n, a.length)}</span><small>${n}/${a.length} passed</small></div>`;
        })
        .join(''),
    ) +
    `<p class="note">A feature finishes at its last recorded report. Time to finish spans its first to last report. Passed first time counts the first recorded verdict per feature, step and role. Retries count confirmed redispatches only.</p>`
  );
}
const NO_CONTACT = 'no contact for over 15 minutes';
const runWord = (r, f) =>
  r.state === 'failed' ? 'Failed' : r.state === 'paused' ? 'Paused' : r.state === 'complete' ? 'Finished' : f.level === 'recent' ? 'Quiet' : undefined;
/** A run with its controls beside it. The link and the buttons stay separate. */
const runRow = (r, f = freshRun(r)) =>
  `<div class="line run">${link(
    'run/' + r.run,
    `<b>${esc(person(r.agent))}</b><small>${esc([title(r.change), stepName(r.stage), r.attempt > 1 && `attempt ${r.attempt}`, card(r.change)?.wt].filter(Boolean).join(' · '))}${r.started ? ` · started ${when(r.started)}` : ''}</small>`,
    'grow',
  )}${tag(r.state === 'failed' && f.level !== 'stale' ? { ...f, level: 'failed' } : f, runWord(r, f))}<span class="row">${controls(r)}</span></div>`;
function workLog() {
  if (!events) {
    const rows = workHistory(data);
    events = {
      rows,
      sources: [['', 'All types'], ...values(rows.map((e) => e.source))],
      changes: [['', 'All changes'], ...values(rows.map((e) => e.change))],
    };
  }
  const { page, pages, total, items } = historyPage(events.rows, filters);
  const go = (n, text) => {
    const params = new URLSearchParams(filters);
    params.set('page', n);
    return link('history?' + params, text);
  };
  const controls =
    queryInput() +
    select('source', 'Record', events.sources, filters.get('source')) +
    select('change', 'Change', events.changes, filters.get('change'));
  const rows = items
    .map((e) =>
      line(
        e.target,
        [e.change, e.detail].filter(Boolean).join(' · '),
        [e.time === null ? 'Time unknown' : `${ago(e.time)} · ${date(e.time)}`, e.source, e.agent && person(e.agent)].filter(Boolean).join(' · '),
        pill(e.status, /fail|block|reject/i.test(e.status) ? 'red' : ''),
      ),
    )
    .join('');
  return (
    heading('Work history', pill(`${total} records`)) +
    `<div class="row mb">${controls}${link('history', 'Clear filters')}</div>` +
    box('Newest first', rows) +
    `<div class="row gap">${page > 1 ? go(page - 1, '← Newer') : ''}Page ${page} of ${pages}${page < pages ? go(page + 1, 'Older →') : ''}</div>` +
    '<p class="note">Includes stage reports, operator requests and the latest update per runner and thread. Open a thread for its replies.</p>'
  );
}
function audit(run) {
  return box(
    'Operator log',
    data.receipts
      .filter((a) => !run || a.run === run)
      .map((a) =>
        line(
          'run/' + a.run,
          `${a.operator} · ${a.action} · ${a.change}`,
          `${date(a.time)} · attempt ${a.attempt} · ${a.reason || a.reference || a.requestId}`,
          pill(a.status),
        ),
      )
      .join(''),
  );
}
function agents() {
  const top = heading('Agents', windowSelect()),
    now = Date.now(),
    from = now - days() * 86400000;
  const runs = data.runs.filter((r) => !id || r.agent === id),
    spans = observations().filter((o) => o.type === 'AGENT');
  const local = sessions().filter((s) => !id || s.role === id);
  const running = activityFailed ? [] : local.filter((s) => s.state === 'Running');
  const totals = counters(local);
  const cost = costOf(local, priceOf);
  const open = runs.filter((r) => r.state !== 'complete');
  const fresh = new Map(open.map((r) => [r, freshRun(r)]));
  const at = (...names) => open.filter((r) => names.includes(fresh.get(r).level));
  // A run and its session are the same agent, so count it once.
  const unlisted = running.filter((s) => !at('live').some((r) => r.agent === s.role && (!s.change || r.change === s.change)));
  const summary =
    stats([
      ['Working now', activity && !activityFailed && activity.live ? at('live').length + unlisted.length : `${at('live').length}+`, null, 'green', activityFailed || !activity?.live ? 'OpenCode state unknown' : ''],
      ['Stale runs', at('stale').length, null, at('stale').length ? 'grey' : '', 'No contact for over 15 minutes'],
      ['Estimated cost', costText(cost), 'costs?window=' + days(), '', 'At OpenRouter prices'],
      ['Tokens in / out', `${compact(totals.input)} / ${compact(totals.output)}`, null, '', plural(local.length, 'session')],
    ]);
  const sessionRow = (s, f) => `<div class="line"><span class="grow"><b>${esc(person(s.role))} · ${esc(s.scope)}</b>
    <small>${esc(s.model)} · ${esc(s.key.slice(0, 8))}</small>
    <small title="${esc(`${count(s.input)} in · ${count(s.output)} out · ${count(s.reasoning)} reasoning`)}">${compact(s.input)} in · ${compact(s.output)} out · ${compact(s.reasoning)} reasoning · ${costText(costOf([s], priceOf))} estimated · ${money(s.cost)} reported</small>
    ${card(s.change) ? link('change/' + s.change, esc(title(s.change)), 'blue') : ''}</span>${tag(f, s.state === 'Running' ? undefined : s.state === 'Unknown' ? 'State unknown' : s.state)}</div>`;
  const history = local.length
    ? fold('sessions', 'Session history', split('sessions', local, (s) => sessionFreshness(s), sessionRow), plural(local.length, 'session'), !!id)
    : '';
  if (id)
    return (
      top +
      `<h2>${esc(person(id))}</h2>` +
      summary +
      (open.length ? box('Runs and controls', split('role-runs', open, freshRun, runRow, 'No current run.', NO_CONTACT)) : '') +
      box('Features it reported on', changeList(cards().filter((c) => c.entries.some((e) => e.agent === id)))) +
      history +
      activityNote() +
      traceNote() +
      box(
        'Agent observations',
        spans
          .filter((o) => o.name.includes(id))
          .map((o) => line(traceHref(o), o.name, date(o.start)))
          .join(''),
      )
    );
  const roles = roleList().map(([role]) => {
    const rows = local.filter((s) => s.role === role);
    const mine = open.filter((r) => r.agent === role);
    // The most current sign of life among its sessions and runs.
    const f = [...rows.map((s) => sessionFreshness(s)), ...mine.map((r) => fresh.get(r))].sort(byFreshness)[0] ||
      { level: 'idle', at: null, why: 'No session or open run in this period' };
    const intervals = rows
      .filter((s) => s.busy && (s.idle >= s.busy || running.includes(s)))
      .map((s) => [s.busy, running.includes(s) ? now : s.idle]);
    const active = busy(intervals, from, now);
    return { role, rows, f, active: intervals.length ? active : null };
  });
  const roleTable = (list) =>
    table(
      ['Agent', 'Activity', 'Sessions', 'Tokens in / out', 'Estimated cost', 'Observed time'],
      list
        .sort((a, b) => byFreshness(a.f, b.f))
        .map(({ role, rows, f, active }) => {
          const t = counters(rows);
          return [
            link('agents/' + enc(role) + '?window=' + days(), esc(person(role)), 'blue'),
            tag(f, f.level === 'idle' ? 'Not used' : f.level === 'recent' ? 'Idle' : undefined),
            String(rows.length),
            rows.length ? `<span title="${count(t.input)} / ${count(t.output)}">${compact(t.input)} / ${compact(t.output)}</span>` : '–',
            rows.length ? costText(costOf(rows, priceOf)) : '–',
            active === null ? '–' : `<span title="${((100 * active) / (now - from)).toFixed(2)}% of the period">${duration(active)}</span>`,
          ];
        }),
    );
  const quiet = roles.filter((r) => ['stale', 'idle', 'done'].includes(r.f.level));
  const live = at('live').map((r) => runRow(r, fresh.get(r))).join('') +
    unlisted
      .map((s) => line(`agents/${enc(s.role)}?window=${days()}`, person(s.role), [s.change && title(s.change), s.model, 'no pause control'].filter(Boolean).join(' · '), tag(sessionFreshness(s))))
      .join('');
  const others = open.filter((r) => fresh.get(r).level !== 'live');
  return (
    top +
    summary +
    box('Working now', live || empty('No agent is working right now.')) +
    box('Paused, failed or quiet runs', split('runs', others, (r) => fresh.get(r), runRow, 'None current.', NO_CONTACT)) +
    box('All agents', roleTable(roles.filter((r) => !quiet.includes(r))) + (quiet.length ? fold('quiet-agents', `Stale or not used · ${quiet.length}`, roleTable(quiet), 'no activity for over 24 hours') : '')) +
    `<p class="note">Observed time uses each session’s most recent busy interval, merging overlaps. Earlier turns are not included.</p>` +
    `<h2 class="gap mb">Records</h2>` +
    history +
    fold(
      'spans',
      'Traced agent executions',
      traceNote() + (spans
        .map((o) =>
          line(
            traceHref(o),
            o.name,
            `${title(o.change)} · ${o.stage} · ${date(o.start)}`,
            pill(o.end ? duration(o.end - o.start) : 'No end'),
          ),
        )
        .join('') || empty('No agent spans in this period.')),
      'from Langfuse',
    ) +
    audit() +
    activityNote() +
    rule()
  );
}
function run() {
  const r = data.runs.find((a) => a.run === id);
  if (!r) return empty('Runner unavailable');
  return (
    heading(person(r.agent), tag(freshRun(r), runWord(r, freshRun(r)))) +
    box(
      `Attempt ${r.attempt} · ${r.stage}`,
      `<div class="pad"><p>${esc(r.run)} · Last contact ${when(r.time)} · ${date(r.time)}</p><p>${esc(freshRun(r).why)}.</p><div class="row gap">
    ${controls(r) || empty('Nothing to pause, resume or retry right now.')}</div></div>`,
    ) +
    (card(r.change) ? change(card(r.change)) : '') +
    audit(id)
  );
}

async function api(path, body, tag) {
  const headers = { 'X-Board-Session': token };
  if (tag) headers['If-None-Match'] = tag;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + path, {
    headers,
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(18000),
  });
  if (response.status === 304) {
    if (path === 'activity' && activity)
      activity.asOf = Number(response.headers.get('X-Activity-As-Of')) || activity.asOf;
    return null;
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Source unavailable');
  return { result, tag: response.headers.get('etag') };
}
const screens = {
  overview,
  kanban,
  history: workLog,
  plan,
  change: inspect,
  threads,
  thread: discussion,
  agents,
  costs,
  insights,
  run,
  trace: traceDetail,
  search,
};
function remember() {
  return {
    top: scrollY,
    scroll: [...view.querySelectorAll('.scroll')].map((s) => s.scrollTop),
    open: new Map([...view.querySelectorAll('details')].map((d, i) => [d.dataset.key || i, d.open])),
  };
}
function render(previous = remember()) {
  if (!data) return;
  drawn = Date.now();
  const focus = document.activeElement;
  if (focus.closest('form[data-rates]')) return;
  const selected = focus.id,
    range =
      focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement
        ? [focus.selectionStart, focus.selectionEnd]
        : [];
  const active =
    route === 'insights' && id === 'cost'
      ? 'costs'
      : { thread: 'threads', run: 'agents', trace: 'insights', change: 'kanban' }[route] || route;
  threadsBy = Map.groupBy(data.threads, (t) => t.change);
  $('nav').innerHTML = Object.entries(nav)
    .map(([k, label]) => `<a href="#${k}" ${k === active ? 'aria-current="page"' : ''}>${label}</a>`)
    .join('');
  view.innerHTML =
    (['change', 'thread', 'trace', 'run', 'search'].includes(route)
      ? '<button class="mb" data-back>← Back</button>'
      : '') +
    (screens[route] || overview)() +
    (data.warnings.length
      ? `<details class="note"><summary>Source warnings · ${data.warnings.length}</summary>${data.warnings.map(esc).join('<br>')}</details>`
      : '');
  view.querySelectorAll('details').forEach((d, i) => (d.open = previous?.open.get(d.dataset.key || i) ?? d.open));
  view.querySelectorAll('.scroll').forEach((s, i) => (s.scrollTop = previous?.scroll[i] || 0));
  if (selected && $(selected)) {
    $(selected).focus({ preventScroll: true });
    const el = $(selected);
    if (range[0] != null && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement))
      el.setSelectionRange(range[0], range[1]);
  }
  const list = view.querySelector('.channels .scroll');
  if (list) {
    if (!previous) list.scrollTop = channelScroll;
    list.addEventListener('scroll', () => (channelScroll = list.scrollTop));
  }
  window.scrollTo(0, previous?.top || 0);
}
// The server keeps the price list for a day. Ask again hourly, or sooner after a failure.
async function loadPrices() {
  if (Date.now() - pricesAt < (prices?.asOf ? 3600000 : 60000)) return;
  pricesAt = Date.now();
  try {
    prices = (await api('prices')).result;
  } catch {
    prices ??= { models: [], asOf: null, stale: true };
  }
  if (usesActivity()) render();
}
const usesActivity = () => ['overview', 'kanban', 'change', 'agents', 'run', 'costs', 'insights'].includes(route);
async function loadActivity() {
  if (activityBusy || Date.now() - lastActivityCheck < 15000) return;
  activityBusy = true;
  try {
    const result = await api('activity', null, activityTag);
    if (result) {
      activity = result.result;
      activityTag = result.tag;
    }
    activityFailed = false;
  } catch {
    activityFailed = true;
  } finally {
    lastActivityCheck = Date.now();
    activityBusy = false;
    if (usesActivity()) render();
  }
}
// Thread bodies stay out of the polled snapshot. Fetch only those on screen, again when one changes.
async function loadBodies() {
  const wanted = matchingThreads()
    .filter((t) => freshThread(t).level !== 'stale')
    .sort((a, b) => Number(b.yours) - Number(a.yours) || b.ts.localeCompare(a.ts))
    .slice(0, Math.max(PAGE, Number(filters.get('show')) || 0))
    .filter((t) => bodies.get(t.key)?.version !== t.version);
  const n = epoch;
  for (let i = 0; i < wanted.length; i += PAGE) {
    const { result } = await api('conversations?keys=' + wanted.slice(i, i + PAGE).map((t) => enc(t.key)).join(','));
    for (const t of result.threads) bodies.set(t.key, t);
  }
  if (wanted.length && n === epoch) render();
}
async function details(refresh = false) {
  const n = epoch;
  if (route === 'insights' && id === 'lessons') {
    if (!lessons) await loadLessons();
    return;
  }
  if (usesActivity()) {
    void loadActivity();
    void loadPrices();
  }
  if (route === 'threads' && id !== 'post') await loadBodies();
  if (route === 'thread') {
    const t = data.threads.find((t) => t.key === id);
    if (!t) {
      view.innerHTML = empty('Thread unavailable. Return to Threads.');
      return;
    }
    if (thread?.version !== t.version || thread.key !== id) {
      const { result } = await api('thread?key=' + enc(id));
      if (n === epoch) {
        thread = result;
        render();
      }
    }
  }
  if (!traceKey) return;
  const key = traceKey,
    old = cache.get(key);
  if (old && Date.now() - old.time < 60000) {
    if (trace !== old.value) {
      trace = old.value;
      render();
    }
    return;
  }
  if (refresh && !old) return;
  let value;
  try {
    value = (await api(key)).result;
  } catch {
    value = { error: true };
  }
  cache.set(key, { time: Date.now(), value });
  if (n === epoch) {
    trace = value;
    render();
  }
}
// Ages keep counting between data changes. A full redraw each minute moves items that just went stale.
let drawn = 0;
const tick = () =>
  view.querySelectorAll('time[data-at]').forEach((el) => (el.textContent = ago(Number(el.getAttribute('data-at')))));
async function refresh(force = false) {
  if (loading && !force) return;
  loading = true;
  try {
    const response = await api('snapshot', null, force ? null : etag);
    if (response) {
      data = response.result;
      work = workIndex(data);
      events = null;
      etag = response.tag;
      render();
    }
    else if (Date.now() - drawn > 60000 && !(document.activeElement instanceof HTMLSelectElement)) render();
    tick();
    health(`● Up to date · ${plural(data.roots.length, 'worktree')} · ${new Date().toLocaleTimeString()}`);
    await details(true);
  } catch (e) {
    health('Not updating · ' + e.message, true);
  } finally {
    loading = false;
  }
}
function parseRoute() {
  const [path, query] = location.hash.slice(1).split('?');
  const parts = path.split('/').map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return '';
    }
  });
  [route, id = '', section = ''] = parts;
  if (!Object.hasOwn(screens, route)) route = 'overview';
  filters = new URLSearchParams(query);
  const change = route === 'change' ? id : filters.get('change');
  const key =
    route === 'trace' ||
    route === 'agents' ||
    route === 'costs' ||
    (route === 'change' && section === 'traces') ||
    (route === 'insights' && ['traces', 'cost'].includes(id))
      ? `traces?days=${days()}${change ? '&change=' + enc(change) : ''}`
      : '';
  if (traceKey !== key) trace = null;
  traceKey = key;
}
let last = location.hash;
function navigate() {
  epoch++;
  lessons = null;
  positions.set(last, remember());
  last = location.hash;
  parseRoute();
  $('alert').textContent = '';
  render(positions.get(last) || null);
  (route === 'search' ? $('q') : view)?.focus({ preventScroll: true });
  if (data) details().catch((e) => ($('alert').textContent = e.message));
}
function filter(key, value) {
  if (route === 'history' || (route === 'insights' && id === 'lessons')) filters.delete('page');
  if (value) filters.set(key, value);
  else filters.delete(key);
  last = location.hash.split('?')[0] + '?' + filters;
  history.replaceState(null, '', last);
  parseRoute();
  render();
  details().catch((e) => ($('alert').textContent = e.message));
}
function draftKey() {
  return route === 'thread' ? id : 'post';
}
function draft() {
  const fields = Object.fromEntries(
    [...$('compose').querySelectorAll('input,textarea,select')].filter(isField).map((el) => [el.id, el.value]),
  );
  drafts.set(draftKey(), fields);
  return fields;
}
async function send(path, body, clear = false) {
  if (writing) return;
  writing = true;
  const key = draftKey();
  try {
    await api(path, body);
    if (clear) drafts.delete(key);
    $('alert').textContent = '';
    if (path === 'post') location.hash = 'threads';
    await refresh(true);
  } catch (e) {
    $('alert').textContent = e.message;
  } finally {
    writing = false;
  }
}
const isField = (el) =>
  el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
view.addEventListener('input', ({ target }) => {
  if (!isField(target)) return;
  if (target.closest('form[data-rates]')) return;
  if (target.closest('form')) draft();
  else if (target.id === 'q') filter('q', target.value);
});
view.addEventListener('change', ({ target }) => {
  if (!isField(target)) return;
  if (target.closest('form[data-rates]')) return;
  if (target.closest('form')) draft();
  else if (target.dataset.filter) filter(target.dataset.filter, target.value);
});
view.addEventListener('submit', (event) => {
  event.preventDefault();
  if (event.target instanceof HTMLFormElement && event.target.dataset.rates) {
    const values = Object.fromEntries(
      [...new FormData(event.target)].filter(([, v]) => v !== '').map(([k, v]) => [k, Number(v)]),
    );
    localStorage.setItem(rateKey(event.target.dataset.rates), JSON.stringify(values));
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    render();
    return;
  }
  const body = draft();
  if (route === 'thread') Object.assign(body, { key: id, version: thread.version });
  send(route === 'thread' ? 'reply' : 'post', body, true);
});
view.addEventListener('click', (event) => {
  if (!(event.target instanceof Element)) return;
  const button = event.target.closest('button');
  if (!button) return;
  if (route === 'insights' && id === 'lessons') {
    if (button.hasAttribute('data-lessons')) return void loadLessons();
    if (button.dataset.lessonPage) return filter('page', button.dataset.lessonPage);
  }
  const { transition, action, back, more, id: messageId } = button.dataset;
  if (more) return filter('show', more);
  if (back !== undefined) {
    if (positions.size > 1) history.back();
    else location.hash = 'overview';
  }
  if (transition)
    send('lifecycle', {
      action: transition,
      id: messageId,
      source: draft().source,
      key: id,
      version: thread.version,
    });
  if (action) {
    const r = data.runs.find((r) => r.run === (button.dataset.run || id));
    if (confirm(`${title(action)} ${r.change} / ${r.stage} attempt ${r.attempt} at the next safe boundary?`)) {
      send('controls', {
        run: r.run,
        change: r.change,
        stage: r.stage,
        attempt: r.attempt,
        revision: r.revision,
        action,
        requestId: crypto.randomUUID(),
      });
    }
  }
});
const dark = localStorage.getItem('factory-theme');
document.documentElement.classList.toggle(
  'dark',
  dark ? dark === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches,
);
$('theme').onclick = () =>
  localStorage.setItem('factory-theme', document.documentElement.classList.toggle('dark') ? 'dark' : 'light');
history.scrollRestoration = 'manual';
window.addEventListener('hashchange', navigate);
window.addEventListener('keydown', (e) => {
  if (!(e.target instanceof Element)) return;
  if (e.key === '/' && !e.target.matches('input,textarea,select')) {
    e.preventDefault();
    location.hash = 'search';
  }
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.matches('textarea'))
    document.querySelector('form').requestSubmit();
});
parseRoute();
await refresh();
if (traceKey) details().catch((e) => ($('alert').textContent = e.message));
setInterval(() => {
  if (!document.hidden && !writing) refresh();
}, 4000);
