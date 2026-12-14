// Keep feature IDs separate from per-attempt run identifiers. The optional
// plugin ships independently and mirrors these bounds in plugin/handoff.ts.
export const validName = (id) => typeof id === 'string' && /^[a-z][a-z0-9-]{1,79}$/.test(id);
export const validChange = (id) => validName(id) && !['archive', 'intake'].includes(id);
export const validRun = (run) => typeof run === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(run);
