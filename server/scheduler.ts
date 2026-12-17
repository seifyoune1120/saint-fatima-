import crypto from 'node:crypto';
import { db, getCairoMonthDay } from './db.ts';
import { dispatchNotificationToUser } from './notifications.ts';

function hasJobRun(jobKey: string): boolean {
  const row = db.prepare('SELECT job_key FROM scheduler_runs WHERE job_key = ?').get(jobKey);
  return Boolean(row);
}

function markJobRun(jobKey: string) {
  db.prepare('INSERT OR IGNORE INTO scheduler_runs (job_key, ran_at) VALUES (?, ?)').run(
    jobKey,
    new Date().toISOString()
  );
}

export async function runScheduledChecks() {
  try {
    const now = Date.now();
    const { monthDay, isoDate, year } = getCairoMonthDay();

    // 1. Homework 24h reminders & due-today reminders
    const homeworkList = db.prepare(`
      SELECT h.*, s.name as subject_name
      FROM homework h
      JOIN subjects s ON s.id = h.subject_id
    `).all() as Array<{
      id: string;
      subject_id: string;
      subject_name: string;
      title: string;
      deadline_date: string;
      deadline_time: string;
    }>;

    const allStudents = db.prepare('SELECT id FROM users').all() as Array<{ id: string }>;

    for (const hw of homeworkList) {
      const deadlineMs = new Date(`${hw.deadline_date}T${hw.deadline_time || '23:59'}:00`).getTime();
      if (Number.isNaN(deadlineMs)) continue;
      const diffHours = (deadlineMs - now) / 3600_000;

      // 24-hour reminder window (between 0 and 24 hours left)
      if (diffHours > 0 && diffHours <= 24) {
        const jobKey24 = `hw_24h:${hw.id}`;
        if (!hasJobRun(jobKey24)) {
          markJobRun(jobKey24);
          for (const st of allStudents) {
            const done = db.prepare(
              'SELECT 1 FROM homework_completions WHERE homework_id = ? AND user_id = ?'
            ).get(hw.id, st.id);
            if (!done) {
              await dispatchNotificationToUser({
                userId: st.id,
                type: 'homework_24h',
                title: `24h Reminder: ${hw.title}`,
                body: `${hw.subject_name} homework is due within 24 hours (${hw.deadline_date} at ${hw.deadline_time}).`,
                linkPage: 'homework',
                linkRefId: hw.id,
                sendExternal: true,
              });
            }
          }
        }
      }

      // Deadline day reminder
      if (hw.deadline_date === isoDate) {
        const jobKeyToday = `hw_due_today:${hw.id}:${isoDate}`;
        if (!hasJobRun(jobKeyToday)) {
          markJobRun(jobKeyToday);
          for (const st of allStudents) {
            const done = db.prepare(
              'SELECT 1 FROM homework_completions WHERE homework_id = ? AND user_id = ?'
            ).get(hw.id, st.id);
            if (!done) {
              await dispatchNotificationToUser({
                userId: st.id,
                type: 'homework_due_today',
                title: `Due Today: ${hw.title}`,
                body: `Your ${hw.subject_name} assignment is due today at ${hw.deadline_time}.`,
                linkPage: 'homework',
                linkRefId: hw.id,
                sendExternal: true,
              });
            }
          }
        }
      }
    }

    // 2. Exam reminders (within 48 hours)
    const exams = db.prepare(`
      SELECT e.*, s.name as subject_name
      FROM exams e
      JOIN subjects s ON s.id = e.subject_id
    `).all() as Array<{
      id: string;
      subject_name: string;
      title: string;
      exam_date: string;
      start_time: string;
      room: string;
    }>;

    for (const ex of exams) {
      const exMs = new Date(`${ex.exam_date}T${ex.start_time || '09:00'}:00`).getTime();
      if (Number.isNaN(exMs)) continue;
      const diffHours = (exMs - now) / 3600_000;
      if (diffHours > 0 && diffHours <= 48) {
        const jobKeyEx = `exam_48h:${ex.id}:${isoDate}`;
        if (!hasJobRun(jobKeyEx)) {
          markJobRun(jobKeyEx);
          for (const st of allStudents) {
            await dispatchNotificationToUser({
              userId: st.id,
              type: 'exam',
              title: `Upcoming Exam: ${ex.subject_name}`,
              body: `${ex.title} on ${ex.exam_date} at ${ex.start_time} (${ex.room}).`,
              linkPage: 'exams',
              linkRefId: ex.id,
              sendExternal: true,
            });
          }
        }
      }
    }

    // 3. Birthday checks (Cairo date)
    const birthdayUsers = db.prepare(`
      SELECT id, full_name, date_of_birth, birthday_visibility
      FROM users
      WHERE birthday_visibility != 'hidden'
    `).all() as Array<{
      id: string;
      full_name: string;
      date_of_birth: string;
      birthday_visibility: string;
    }>;

    for (const bUser of birthdayUsers) {
      if (!bUser.date_of_birth || bUser.date_of_birth.length < 10) continue;
      const userMonthDay = bUser.date_of_birth.slice(5, 10);
      if (userMonthDay !== monthDay) continue;

      const jobKeyBday = `birthday:${bUser.id}:${year}`;
      if (!hasJobRun(jobKeyBday)) {
        markJobRun(jobKeyBday);
        // Official birthday announcement (never expose birth year or full DOB)
        const annId = `ann-bday-${crypto.randomUUID()}`;
        db.prepare(`
          INSERT INTO announcements (id, title, content, category, pinned, author_name, created_at)
          VALUES (?, ?, ?, 'birthday', 0, 'Class Celebration System', ?)
        `).run(
          annId,
          `Happy Birthday, ${bUser.full_name}!`,
          `Today is ${bUser.full_name}'s birthday! Send your birthday wishes in the Birthday Calendar or Student Directory.`,
          new Date().toISOString()
        );

        for (const st of allStudents) {
          if (st.id === bUser.id) {
            await dispatchNotificationToUser({
              userId: st.id,
              type: 'birthday',
              title: 'Happy Birthday from Class 10 D – Saint Fatima International School!',
              body: 'Wishing you a wonderful birthday and great success for IGCSE May/June 2027!',
              linkPage: 'birthdays',
              linkRefId: bUser.id,
              sendExternal: false,
            });
          } else {
            await dispatchNotificationToUser({
              userId: st.id,
              type: 'birthday',
              title: `Birthday Today: ${bUser.full_name}`,
              body: `Celebrate ${bUser.full_name}'s birthday today and send a class birthday wish!`,
              linkPage: 'birthdays',
              linkRefId: bUser.id,
              sendExternal: false,
            });
          }
        }
      }
    }
  } catch (err) {
    console.error('Scheduler check error:', err);
  }
}

let schedulerInterval: NodeJS.Timeout | null = null;

export function startBackendScheduler() {
  if (schedulerInterval) return;
  void runScheduledChecks();
  schedulerInterval = setInterval(() => {
    void runScheduledChecks();
  }, 60_000);
}
