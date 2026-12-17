import React, { useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  Cake,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatMonthDay } from '../lib/api';
import {
  logAdminAuditToFirestore,
  saveBirthdayWishToFirestore,
  saveCalendarEventToFirestore,
  saveTimetableSlotToFirestore,
} from '../lib/cloudPersistence';
import { formatStudentNumberText, isAdminRole } from '../lib/phone';
import type {
  CalendarEventItem,
  ExamItem,
  GlobalThemeMode,
  HomeworkItem,
  PublicStudent,
  Subject,
  TimetableSlot,
  UserProfile,
} from '../types';
import ConfirmActionModal from './ConfirmActionModal';
import { SeasonalSectionCornerAccents, SeasonalSectionDivider } from './FestiveDecorations';

const DAYS: Array<'Sunday' | 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday'> = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
];

export const TimetableView: React.FC<{ user: UserProfile; globalTheme?: GlobalThemeMode }> = ({
  user,
  globalTheme = 'classic',
}) => {
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [viewMode, setViewMode] = useState<'weekly' | 'daily'>('weekly');
  const [selectedDay, setSelectedDay] = useState<(typeof DAYS)[number]>('Sunday');
  const [showAdd, setShowAdd] = useState(false);

  const [day, setDay] = useState<(typeof DAYS)[number]>('Sunday');
  const [period, setPeriod] = useState(1);
  const [startTime, setStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('08:50');
  const [subjectId, setSubjectId] = useState('mathematics');
  const [label, setLabel] = useState('');
  const [room, setRoom] = useState('');
  const [teacher, setTeacher] = useState('');
  const [slotType, setSlotType] = useState<'lesson' | 'lab' | 'break' | 'revision'>('lesson');
  const [pendingDeleteSlotId, setPendingDeleteSlotId] = useState<string | null>(null);
  const [deletingSlot, setDeletingSlot] = useState(false);
  const [error, setError] = useState('');

  async function loadAll() {
    try {
      const [tRes, sRes] = await Promise.all([
        apiRequest<{ slots: TimetableSlot[] }>('/api/timetable'),
        apiRequest<{ subjects: Subject[] }>('/api/subjects'),
      ]);
      setSlots(tRes.slots);
      setSubjects(sRes.subjects);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load timetable.');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleAddSlot(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const payload = {
      day_of_week: day,
      period_number: period,
      start_time: startTime,
      end_time: endTime,
      subject_id: slotType === 'break' ? null : subjectId,
      label,
      room,
      teacher_name: teacher,
      slot_type: slotType,
    };
    try {
      const res = await apiRequest<{ id: string }>('/api/timetable', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await saveTimetableSlotToFirestore({ id: res.id, ...payload });
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'create',
        entityType: 'timetable_slot',
        entityId: res.id,
        summary: `Added ${day} P${period}: ${label}`,
      });
      setShowAdd(false);
      setLabel('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save timetable period.');
    }
  }

  async function confirmDeleteSlot() {
    if (!pendingDeleteSlotId) return;
    setDeletingSlot(true);
    setError('');
    try {
      const targetId = pendingDeleteSlotId;
      await apiRequest(`/api/timetable/${targetId}`, { method: 'DELETE' });
      await saveTimetableSlotToFirestore({ id: targetId }, true);
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'timetable_slot',
        entityId: targetId,
        summary: `Archived timetable slot ${targetId}`,
      });
      setPendingDeleteSlotId(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive timetable period.');
    } finally {
      setDeletingSlot(false);
    }
  }

  function downloadPdf() {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    doc.setFontSize(15);
    doc.text('YEAR 10 – CLASS 10 D | Saint Fatima International School — Weekly Timetable', 14, 15);
    doc.setFontSize(10);
    doc.text(`IGCSE May/June 2027 · Egypt · Student: ${user.full_name} (${user.class_name}) · ${formatStudentNumberText(user.student_number)}`, 14, 22);

    let y = 32;
    for (const d of DAYS) {
      doc.setFontSize(11);
      doc.text(d, 14, y);
      y += 5;
      const daySlots = slots.filter((s) => s.day_of_week === d);
      doc.setFontSize(9);
      for (const s of daySlots) {
        doc.text(
          `P${s.period_number}  ${s.start_time}-${s.end_time}  |  ${s.label}  |  ${s.room}  ${s.teacher_name ? `(${s.teacher_name})` : ''}`,
          18,
          y
        );
        y += 5;
        if (y > 190) {
          doc.addPage();
          y = 18;
        }
      }
      y += 3;
    }
    doc.save('SFIS_Class_10D_IGCSE_Timetable_2027.pdf');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Class Timetable</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Sunday–Thursday Egyptian school week schedule with downloadable PDF export
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[var(--bg-secondary)] rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('weekly')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'weekly' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Weekly View
            </button>
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                viewMode === 'daily' ? 'bg-[var(--bg-card)] text-[var(--text-heading)] shadow-sm' : 'text-[var(--text-secondary)]'
              }`}
            >
              Daily View
            </button>
          </div>
          <button
            type="button"
            onClick={downloadPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[var(--border-color)] bg-[var(--bg-card)] text-xs font-medium hover:bg-[var(--bg-secondary)]/60"
          >
            <Download className="w-4 h-4" />
            <span>Download PDF</span>
          </button>
          {isAdminRole(user.role) && (
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{showAdd ? 'Cancel' : 'Add Period'}</span>
            </button>
          )}
        </div>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Weekly Schedule" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showAdd && isAdminRole(user.role) && (
        <form
          onSubmit={handleAddSlot}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Day</label>
              <select
                value={day}
                onChange={(e) => setDay(e.target.value as (typeof DAYS)[number])}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Period #</label>
              <input
                type="number"
                min={1}
                max={10}
                value={period}
                onChange={(e) => setPeriod(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm tabular-nums rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Start</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">End</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Slot Type</label>
              <select
                value={slotType}
                onChange={(e) => setSlotType(e.target.value as typeof slotType)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                <option value="lesson">Lesson</option>
                <option value="lab">Lab / Practical</option>
                <option value="revision">Revision</option>
                <option value="break">Break</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subject</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(e.target.value)}
                disabled={slotType === 'break'}
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Display Label *</label>
              <input
                type="text"
                required
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g., Physics (Cambridge 0625)"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Room & Teacher</label>
              <input
                type="text"
                value={room}
                onChange={(e) => setRoom(e.target.value)}
                placeholder="Room 204"
                className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <input
              type="text"
              value={teacher}
              onChange={(e) => setTeacher(e.target.value)}
              placeholder="Teacher Name (Optional)"
              className="w-64 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950"
            />
            <button type="submit" className="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium">
              Save Slot
            </button>
          </div>
        </form>
      )}

      {viewMode === 'daily' && (
        <div className="flex flex-wrap gap-1.5">
          {DAYS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setSelectedDay(d)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium ${
                selectedDay === d
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold'
                  : 'sfis-seasonal-surface border text-[var(--text-main)]'
              }`}
            >
              {d}
            </button>
          ))}
        </div>
      )}

      <div className={`grid grid-cols-1 ${viewMode === 'weekly' ? 'sm:grid-cols-2 lg:grid-cols-5' : ''} gap-3 sm:gap-4`}>
        {(viewMode === 'weekly' ? DAYS : [selectedDay]).map((d) => {
          const daySlots = slots.filter((s) => s.day_of_week === d);
          return (
            <div
              key={d}
              className="rounded-2xl sfis-seasonal-surface border p-4 space-y-3"
            >
              <h2 className="font-display text-sm font-bold text-[var(--text-section)] border-b border-[var(--border-color)] pb-2">
                {d}
              </h2>
              <div className="space-y-2.5">
                {daySlots.map((slot) => (
                  <div
                    key={slot.id}
                    className={`p-3 rounded-xl border border-[var(--border-color)] text-xs space-y-1 ${
                      slot.slot_type === 'break'
                        ? 'bg-[var(--bg-secondary)]/55 opacity-80'
                        : 'bg-[var(--bg-input)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-[var(--text-link)] tabular-nums">
                        {slot.start_time}–{slot.end_time}
                      </span>
                      {isAdminRole(user.role) && (
                        <button
                          type="button"
                          onClick={() => setPendingDeleteSlotId(slot.id)}
                          className="text-[var(--text-secondary)] hover:text-red-500"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    <div className="font-semibold text-[var(--text-main)]">{slot.label}</div>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {slot.room}
                      {slot.teacher_name ? ` · ${slot.teacher_name}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDeleteSlotId)}
        title="Archive Timetable Period?"
        description="This timetable slot will be moved to the Admin Recovery Archive and can be restored anytime."
        confirmLabel="Archive Period"
        variant="danger"
        loading={deletingSlot}
        onCancel={() => setPendingDeleteSlotId(null)}
        onConfirm={() => void confirmDeleteSlot()}
      />
    </div>
  );
};

export const CalendarView: React.FC<{ user: UserProfile; globalTheme?: GlobalThemeMode }> = ({
  user,
  globalTheme = 'classic',
}) => {
  const [cursor, setCursor] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [exams, setExams] = useState<ExamItem[]>([]);
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [showAdd, setShowAdd] = useState(false);

  const [evTitle, setEvTitle] = useState('');
  const [evDesc, setEvDesc] = useState('');
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evTime, setEvTime] = useState('12:00');
  const [evCat, setEvCat] = useState<CalendarEventItem['category']>('school_event');
  const [evLoc, setEvLoc] = useState('');
  const [pendingDeleteEventId, setPendingDeleteEventId] = useState<string | null>(null);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [error, setError] = useState('');

  async function loadAll() {
    try {
      const [evRes, hwRes, exRes, stRes] = await Promise.all([
        apiRequest<{ events: CalendarEventItem[] }>('/api/calendar-events'),
        apiRequest<{ homework: HomeworkItem[] }>('/api/homework'),
        apiRequest<{ exams: ExamItem[] }>('/api/exams'),
        apiRequest<{ students: PublicStudent[] }>('/api/students'),
      ]);
      setEvents(evRes.events);
      setHomework(hwRes.homework);
      setExams(exRes.exams);
      setStudents(stRes.students.filter((s) => s.birthday_month_day));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load calendar data.');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleAddEvent(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const payload = {
      title: evTitle,
      description: evDesc,
      event_date: evDate,
      event_time: evTime,
      category: evCat,
      location: evLoc,
    };
    try {
      const res = await apiRequest<{ id: string }>('/api/calendar-events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await saveCalendarEventToFirestore({ id: res.id, ...payload });
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'create',
        entityType: 'calendar_event',
        entityId: res.id,
        summary: `Created calendar event: ${evTitle}`,
      });
      setShowAdd(false);
      setEvTitle('');
      setEvDesc('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save calendar event.');
    }
  }

  async function confirmDeleteEvent() {
    if (!pendingDeleteEventId) return;
    setDeletingEvent(true);
    setError('');
    try {
      const targetId = pendingDeleteEventId;
      await apiRequest(`/api/calendar-events/${targetId}`, { method: 'DELETE' });
      await saveCalendarEventToFirestore({ id: targetId }, true);
      await logAdminAuditToFirestore({
        adminRole: user.role === 'super_admin' ? 'super_admin' : 'admin',
        actionType: 'soft_delete',
        entityType: 'calendar_event',
        entityId: targetId,
        summary: `Archived calendar event ${targetId}`,
      });
      setPendingDeleteEventId(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive calendar event.');
    } finally {
      setDeletingEvent(false);
    }
  }

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const firstDayOfMonth = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthLabel = cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const cells: Array<{ dateStr: string; dayNum: number } | null> = [];
  for (let i = 0; i < firstDayOfMonth; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const mm = String(month + 1).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    cells.push({ dateStr: `${year}-${mm}-${dd}`, dayNum: d });
  }

  function itemsForDate(dateStr: string) {
    const mmdd = dateStr.slice(5);
    return {
      dayHw: homework.filter((h) => h.deadline_date === dateStr),
      dayExams: exams.filter((ex) => ex.exam_date === dateStr),
      dayEvents: events.filter((ev) => ev.event_date === dateStr),
      dayBdays: students.filter((s) => s.birthday_month_day === mmdd),
    };
  }

  const selectedAgenda = itemsForDate(selectedDate);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Calendar & Events</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            Integrated view of homework deadlines, IGCSE exams, school events, and classmate birthdays
          </p>
        </div>
        {isAdminRole(user.role) && (
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{showAdd ? 'Cancel' : 'Add Event'}</span>
          </button>
        )}
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Term Calendar" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {showAdd && isAdminRole(user.role) && (
        <form
          onSubmit={handleAddEvent}
          className="rounded-2xl sfis-seasonal-surface border p-6 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium mb-1">Title *</label>
              <input
                type="text"
                required
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Date *</label>
              <input
                type="date"
                required
                value={evDate}
                onChange={(e) => setEvDate(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Time</label>
              <input
                type="time"
                value={evTime}
                onChange={(e) => setEvTime(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select
                value={evCat}
                onChange={(e) => setEvCat(e.target.value as CalendarEventItem['category'])}
                className="w-full px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
              >
                <option value="school_event">School Event</option>
                <option value="class_activity">Class Activity</option>
                <option value="important_date">Important Date</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <input
              type="text"
              value={evLoc}
              onChange={(e) => setEvLoc(e.target.value)}
              placeholder="Location (e.g., Main Hall)"
              className="px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
            <input
              type="text"
              value={evDesc}
              onChange={(e) => setEvDesc(e.target.value)}
              placeholder="Description"
              className="px-3 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" className="px-5 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold">
              Save Calendar Event
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-2xl sfis-seasonal-surface border p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[var(--text-heading)]">{monthLabel}</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCursor(new Date(year, month - 1, 1))}
                className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-secondary)]/60"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setCursor(new Date())}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] text-xs font-medium hover:bg-[var(--bg-secondary)]/60"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setCursor(new Date(year, month + 1, 1))}
                className="p-2 rounded-lg border border-[var(--border-color)] hover:bg-[var(--bg-secondary)]/60"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-[var(--text-secondary)]">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {cells.map((cell, idx) => {
              if (!cell) return <div key={`e-${idx}`} className="h-16 sm:h-20" />;
              const ag = itemsForDate(cell.dateStr);
              const total = ag.dayHw.length + ag.dayExams.length + ag.dayEvents.length + ag.dayBdays.length;
              const isSelected = selectedDate === cell.dateStr;
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => setSelectedDate(cell.dateStr)}
                  className={`h-16 sm:h-20 p-1 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-colors ${
                    isSelected
                      ? 'border-[var(--accent-primary)] bg-[var(--bg-secondary)]/75'
                      : 'border-[var(--border-color)] bg-[var(--bg-input)]/40 hover:border-[var(--accent-primary)]/50'
                  }`}
                >
                  <span className="text-[11px] sm:text-xs font-medium tabular-nums">{cell.dayNum}</span>
                  {total > 0 && (
                    <>
                      {/* Desktop / Tablet labels */}
                      <div className="hidden sm:block space-y-0.5 text-[10px] truncate">
                        {ag.dayExams.length > 0 && (
                          <div className="text-red-600 dark:text-red-400 font-medium truncate">
                            {ag.dayExams.length} Exam
                          </div>
                        )}
                        {ag.dayHw.length > 0 && (
                          <div className="text-[var(--text-link)] font-medium truncate">
                            {ag.dayHw.length} HW
                          </div>
                        )}
                        {ag.dayEvents.length + ag.dayBdays.length > 0 && (
                          <div className="text-purple-600 dark:text-purple-400 font-medium truncate">
                            {ag.dayEvents.length + ag.dayBdays.length} Event
                          </div>
                        )}
                      </div>
                      {/* Mobile compact color dots */}
                      <div className="sm:hidden flex items-center justify-center gap-1 mt-0.5 flex-wrap">
                        {ag.dayExams.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />}
                        {ag.dayHw.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-primary)] shrink-0" />}
                        {ag.dayEvents.length + ag.dayBdays.length > 0 && <span className="w-1.5 h-1.5 rounded-full bg-purple-500 shrink-0" />}
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Selected Date Agenda */}
        <div className="lg:col-span-4 rounded-2xl sfis-seasonal-surface border p-5 space-y-4">
          <div className="flex items-center gap-2 border-b border-[var(--border-color)] pb-3">
            <CalendarIcon className="w-4 h-4 text-[var(--text-link)]" />
            <h3 className="font-display text-base font-semibold text-[var(--text-section)] tabular-nums">Agenda · {selectedDate}</h3>
          </div>

          {selectedAgenda.dayExams.length === 0 &&
          selectedAgenda.dayHw.length === 0 &&
          selectedAgenda.dayEvents.length === 0 &&
          selectedAgenda.dayBdays.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-zinc-400 py-8 text-center">
              No deadlines, exams, or events scheduled for this date.
            </p>
          ) : (
            <div className="space-y-3">
              {selectedAgenda.dayExams.map((ex) => (
                <div key={ex.id} className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs">
                  <div className="font-semibold text-red-700 dark:text-red-300">Exam: {ex.title}</div>
                  <div className="text-red-600/80 dark:text-red-400 mt-0.5 tabular-nums">
                    {ex.subject_name} · {ex.start_time} · {ex.room}
                  </div>
                </div>
              ))}
              {selectedAgenda.dayHw.map((h) => (
                <div key={h.id} className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs">
                  <div className="font-semibold text-blue-700 dark:text-blue-300">Homework Due: {h.title}</div>
                  <div className="text-blue-600/80 dark:text-blue-400 mt-0.5 tabular-nums">
                    {h.subject_name} · {h.deadline_time}
                  </div>
                </div>
              ))}
              {selectedAgenda.dayEvents.map((ev) => (
                <div key={ev.id} className="p-3 rounded-xl bg-slate-50 dark:bg-zinc-950 border border-slate-200 dark:border-zinc-800 text-xs flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{ev.title}</div>
                    <div className="text-slate-500 dark:text-zinc-400 mt-0.5">
                      {ev.event_time} {ev.location ? `· ${ev.location}` : ''}
                    </div>
                  </div>
                  {isAdminRole(user.role) && (
                    <button type="button" onClick={() => setPendingDeleteEventId(ev.id)} className="text-red-500">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {selectedAgenda.dayBdays.map((b) => (
                <div key={b.id} className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-900 text-xs flex items-center gap-2">
                  <Cake className="w-4 h-4 text-purple-600" />
                  <span className="font-semibold">{b.full_name}'s Birthday</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <ConfirmActionModal
        open={Boolean(pendingDeleteEventId)}
        title="Archive Calendar Event?"
        description="This event will be safely archived and can be restored from the Admin Control Panel."
        confirmLabel="Archive Event"
        variant="danger"
        loading={deletingEvent}
        onCancel={() => setPendingDeleteEventId(null)}
        onConfirm={() => void confirmDeleteEvent()}
      />
    </div>
  );
};

export const BirthdaysView: React.FC<{ currentUser: UserProfile; globalTheme?: GlobalThemeMode }> = ({
  currentUser,
  globalTheme = 'classic',
}) => {
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [wishRecipient, setWishRecipient] = useState<string | null>(null);
  const [wishText, setWishText] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function loadBirthdays() {
    try {
      const res = await apiRequest<{ students: PublicStudent[] }>('/api/students');
      setStudents(res.students.filter((s) => s.birthday_month_day !== null));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load classmate birthdays.');
    }
  }

  useEffect(() => {
    void loadBirthdays();
  }, []);

  async function sendWish(e: React.FormEvent) {
    e.preventDefault();
    if (!wishRecipient || !wishText.trim()) return;
    setError('');
    setNotice('');
    try {
      const recipientStudent = students.find((s) => s.id === wishRecipient);
      const res = await apiRequest<{ ok: boolean; id: string; wishYear?: number; recipientUid?: string | null }>(
        `/api/students/${wishRecipient}/birthday-wish`,
        {
          method: 'POST',
          body: JSON.stringify({ message: wishText }),
        }
      );
      await saveBirthdayWishToFirestore({
        id: res.id,
        recipientId: wishRecipient,
        recipientUid: res.recipientUid ?? recipientStudent?.firebase_uid ?? null,
        message: wishText.trim(),
        wishYear: res.wishYear,
      });
      setWishText('');
      setWishRecipient(null);
      setNotice('Birthday wish sent, permanently saved, and classmate notified!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send birthday wish.');
    }
  }

  const todayBirthdays = students.filter((s) => s.is_birthday_today);
  const upcoming = [...students].sort((a, b) =>
    (a.birthday_month_day || '').localeCompare(b.birthday_month_day || '')
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-heading)]">Birthday Calendar</h1>
        <p className="text-xs text-[var(--text-secondary)] mt-1">
          Celebrate classmates respectfully · Birth years and full dates are never publicly exposed
        </p>
      </div>

      <SeasonalSectionDivider activeTheme={globalTheme} label="Class Celebrations" />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-color)] text-xs text-[var(--text-main)]">
          {notice}
        </div>
      )}

      {todayBirthdays.length > 0 && (
        <div
          className="relative overflow-hidden rounded-2xl text-white p-6 space-y-4 shadow-lg"
          style={{
            backgroundImage: 'linear-gradient(135deg, var(--hero-from), var(--hero-via), var(--hero-to))',
          }}
        >
          <SeasonalSectionCornerAccents activeTheme={globalTheme === 'classic' ? 'birthday' : globalTheme} />
          <div className="relative z-10 flex items-center gap-3">
            <Cake className="w-6 h-6 text-[#F4D77B]" />
            <h2 className="font-display text-lg font-semibold text-white">Celebrating Today!</h2>
          </div>
          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {todayBirthdays.map((b) => (
              <div key={b.id} className="bg-white/10 backdrop-blur-xs rounded-xl p-4 flex items-center justify-between gap-3 border border-white/15">
                <div className="flex items-center gap-3">
                  <img
                    src={b.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                    alt={b.full_name}
                    referrerPolicy="no-referrer"
                    className="w-11 h-11 rounded-xl object-cover"
                  />
                  <div>
                    <div className="font-semibold text-sm">{b.full_name}</div>
                    <div className="text-xs text-white/80">{b.class_name}</div>
                  </div>
                </div>
                {b.id !== currentUser.id && (
                  <button
                    type="button"
                    onClick={() => setWishRecipient(b.id)}
                    className="px-3 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-semibold hover:bg-white/90"
                  >
                    Send Wish
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {wishRecipient && (
        <form
          onSubmit={sendWish}
          className="rounded-2xl sfis-seasonal-surface border border-[var(--accent-primary)] p-5 flex flex-wrap items-center gap-3"
        >
          <input
            type="text"
            required
            value={wishText}
            onChange={(e) => setWishText(e.target.value)}
            placeholder="Write your birthday message..."
            className="flex-1 min-w-[220px] px-4 py-2 text-sm rounded-xl border border-[var(--border-color)] bg-[var(--bg-input)] text-[var(--text-main)]"
          />
          <button type="submit" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold">
            <Send className="w-3.5 h-3.5" />
            <span>Send Birthday Wish</span>
          </button>
        </form>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {upcoming.map((s) => (
          <div
            key={s.id}
            className="rounded-2xl sfis-seasonal-surface border p-4 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={s.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                alt={s.full_name}
                referrerPolicy="no-referrer"
                className="w-10 h-10 rounded-xl object-cover shrink-0 border border-[var(--border-color)]"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--text-heading)] truncate">{s.full_name}</div>
                <div className="text-xs text-[var(--text-secondary)]">
                  {formatMonthDay(s.birthday_month_day)}
                </div>
              </div>
            </div>
            {s.id !== currentUser.id && (
              <button
                type="button"
                onClick={() => setWishRecipient(s.id)}
                className="px-3 py-1.5 rounded-lg border border-[var(--border-color)] bg-[var(--bg-input)] text-xs font-medium hover:bg-[var(--bg-secondary)]/60 shrink-0"
              >
                Wish
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
