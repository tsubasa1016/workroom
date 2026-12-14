import { HttpError } from './store.js';

export const minDate = '1970-01-01';
export const maxDate = '2100-12-31';

export function dateValue(fields, key) {
  const values = fields.getAll(key);
  if (values.length !== 1) throw new HttpError(400);
  const [value] = values;
  if (value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < minDate || value > maxDate) throw new HttpError(400);
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) throw new HttpError(400);
  return value;
}

export function dateRange(fields) {
  const start = dateValue(fields, 'start');
  const finish = dateValue(fields, 'finish');
  if (Boolean(start) !== Boolean(finish) || (start && start > finish)) throw new HttpError(400);
  return [start, finish];
}

export function rankedMove(ids, id, direction) {
  const index = ids.indexOf(id);
  if (index < 0) throw new HttpError(404);
  if (!['up', 'down', 'top'].includes(direction)) throw new HttpError(400);
  const next = ids.slice();
  if (direction === 'top') {
    next.splice(index, 1);
    next.unshift(id);
  } else {
    const target = index + (direction === 'up' ? -1 : 1);
    if (target >= 0 && target < ids.length) [next[index], next[target]] = [next[target], next[index]];
  }
  return next;
}
