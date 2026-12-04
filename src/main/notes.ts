import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { WeekDay, WeekInfo } from '../shared/types';
import { getTodayRange } from './today';

const pad = (n: number) => String(n).padStart(2, '0');

const notesDir = () => path.join(os.homedir(), '.config', 'work-diary');

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Parses YYYY-MM-DD as a local date (noon, to stay clear of DST edges). */
const parseDate = (date: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
};

/** Monday of the week containing the given date. */
function mondayOf(date: string): Date {
  const d = parseDate(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/** ISO 8601 week label (e.g. 2026-W49) for the week containing the Monday. */
function isoWeekLabel(monday: Date): string {
  // The ISO week-year is the year of the week's Thursday.
  const thursday = new Date(monday);
  thursday.setDate(monday.getDate() + 3);
  const year = thursday.getFullYear();
  const jan4 = new Date(year, 0, 4, 12);
  const week1Monday = new Date(jan4);
  week1Monday.setDate(jan4.getDate() - ((jan4.getDay() + 6) % 7));
  const week =
    Math.round((monday.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) +
    1;
  return `${year}-W${pad(week)}`;
}

/** Writes the notes to ~/.config/work-diary/YYYY-MM-DD.md and returns the path. */
export async function saveNotes(content: string): Promise<string> {
  const dir = notesDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${isoDate(getTodayRange().start)}.md`);
  await fs.promises.writeFile(file, content, 'utf8');
  return file;
}

/** Lists Monday..Sunday of the week containing `date` and which daily files exist. */
export async function getWeek(date: string): Promise<WeekInfo> {
  const monday = mondayOf(date);
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const iso = isoDate(d);
    try {
      const stat = await fs.promises.stat(path.join(notesDir(), `${iso}.md`));
      days.push({ date: iso, exists: true, size: stat.size });
    } catch {
      days.push({ date: iso, exists: false, size: 0 });
    }
  }
  const label = isoWeekLabel(monday);
  const hasDigest = fs.existsSync(path.join(notesDir(), `${label}.md`));
  return { start: isoDate(monday), label, days, hasDigest };
}

export async function readDay(date: string): Promise<string> {
  parseDate(date);
  return fs.promises.readFile(path.join(notesDir(), `${date}.md`), 'utf8');
}

/** Returns the saved digest of the week, or null if there is none. */
export async function readWeekly(date: string): Promise<string | null> {
  const label = isoWeekLabel(mondayOf(date));
  try {
    return await fs.promises.readFile(
      path.join(notesDir(), `${label}.md`),
      'utf8',
    );
  } catch {
    return null;
  }
}

/** Writes the digest to ~/.config/work-diary/YYYY-Www.md and returns the path. */
export async function saveWeekly(
  date: string,
  content: string,
): Promise<string> {
  const dir = notesDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${isoWeekLabel(mondayOf(date))}.md`);
  await fs.promises.writeFile(file, content, 'utf8');
  return file;
}
