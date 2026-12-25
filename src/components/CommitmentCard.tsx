"use client";

import { useState } from "react";
import { planToIcs } from "@/lib/habit/calendar";
import { addDays } from "@/lib/habit/dates";
import type { DayStatus, Plan } from "@/lib/habit/plans";
import { changePlan, type Habit, type PlanChange } from "@/lib/voice/client";

/**
 * The daily promise, kept small and in the character's voice: a row of seven
 * dots for the week, one question for right now, and a sheet to set or move
 * the plan. No charts, no stats.
 */

const WEEKDAY = ["M", "T", "W", "T", "F", "S", "S"];
const WEEKDAY_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const STATUS_LABEL: Record<DayStatus, string> = {
  done: "went to the gym",
  rest: "planned rest",
  missed: "planned, not logged",
  planned: "planned",
  open: "nothing planned",
};
const FOCUS_CHOICES = ["Full body", "Legs", "Chest", "Back", "Arms", "Cardio"];

export function WeekStrip({ habit }: { habit: Habit }) {
  return (
    <ol className="flex items-center gap-1.5" aria-label="Last 7 days">
      {habit.week.map((d) => (
        <li
          key={d.date}
          className="flex flex-col items-center gap-0.5"
          aria-label={`${WEEKDAY_LONG[d.weekday]}${d.isToday ? " (today)" : ""}: ${STATUS_LABEL[d.status]}`}
        >
          <span
            aria-hidden="true"
            className={`grid h-6 w-6 place-items-center rounded-full text-[11px] font-bold transition-colors sm:h-7 sm:w-7 ${dotStyle(d.status)} ${
              d.isToday ? "ring-2 ring-white/90 ring-offset-1 ring-offset-black/40" : ""
            }`}
          >
            {d.status === "done" ? "✓" : d.status === "rest" ? "z" : ""}
          </span>
          <span aria-hidden="true" className="text-[10px] text-white/60">
            {WEEKDAY[d.weekday]}
          </span>
        </li>
      ))}
    </ol>
  );
}

function dotStyle(s: DayStatus): string {
  switch (s) {
    case "done":
      return "bg-orange-500 text-white shadow-[0_0_10px_rgba(255,107,26,0.6)]";
    case "rest":
      return "bg-sky-400/80 text-sky-950";
    case "planned":
      return "border-2 border-dashed border-orange-300/90";
    case "missed":
      return "bg-white/15";
    case "open":
      return "bg-white/10";
  }
}

function planText(p: Plan): string {
  if (p.kind === "rest") return "Rest day";
  return [p.focus ?? "Gym", p.time ? `at ${p.time}` : null].filter(Boolean).join(" ");
}

export function CommitmentCard({
  habit,
  onHabit,
  onCheckedIn,
}: {
  habit: Habit;
  onHabit: (h: Habit) => void;
  /** Lets the character celebrate a real check-in. */
  onCheckedIn: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [undo, setUndo] = useState<string | null>(null);

  async function run(change: PlanChange, after?: () => void) {
    setBusy(true);
    setError(undefined);
    try {
      onHabit(await changePlan(change));
      after?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const f = habit.followUp;
  const yesterday = addDays(habit.today, -1);
  const tomorrow = addDays(habit.today, 1);

  if (editing) {
    const existing =
      editing === habit.today ? habit.todayPlan : editing === tomorrow ? habit.tomorrowPlan : null;
    return (
      <PlanSheet
        date={editing}
        label={editing === habit.today ? "Today" : "Tomorrow"}
        existing={existing}
        busy={busy}
        onCancel={() => setEditing(null)}
        onSave={(change) => run(change, () => setEditing(null))}
        error={error}
      />
    );
  }

  let question: string;
  let actions: React.ReactNode;
  const btn =
    "rounded-full px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:px-3.5 sm:text-sm";
  const primary = `${btn} bg-orange-500 text-white hover:bg-orange-400`;
  const secondary = `${btn} bg-white/15 text-white hover:bg-white/25`;

  const checkIn = (date: string) =>
    run({ action: "check-in", date }, () => {
      setUndo(date);
      if (date === habit.today) onCheckedIn();
    });

  if (undo && habit.week.some((d) => d.date === undo && d.status === "done")) {
    question = undo === habit.today ? "Logged! Proud of you." : "Yesterday logged.";
    actions = (
      <>
        {!habit.tomorrowPlan && (
          <button
            type="button"
            className={primary}
            disabled={busy}
            onClick={() => setEditing(tomorrow)}
          >
            Plan tomorrow
          </button>
        )}
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => run({ action: "undo-check-in", date: undo }, () => setUndo(null))}
        >
          Undo
        </button>
      </>
    );
  } else if (f.kind === "done-today") {
    question = habit.tomorrowPlan
      ? `Tomorrow: ${planText(habit.tomorrowPlan)}`
      : "Today's done. What about tomorrow?";
    actions = (
      <>
        <button
          type="button"
          className={habit.tomorrowPlan ? secondary : primary}
          disabled={busy}
          onClick={() => setEditing(tomorrow)}
        >
          {habit.tomorrowPlan ? "Change" : "Plan tomorrow"}
        </button>
        {habit.tomorrowPlan?.kind === "workout" && (
          <CalendarButton plan={habit.tomorrowPlan} className={secondary} />
        )}
      </>
    );
  } else if (f.kind === "missed-yesterday") {
    question = `Yesterday: ${planText(f.plan)}. Did you go?`;
    actions = (
      <>
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={() => checkIn(yesterday)}
        >
          Yes, I went
        </button>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => setEditing(habit.today)}
        >
          No, plan today
        </button>
      </>
    );
  } else if (f.kind === "today-planned") {
    question = f.overdue ? `${planText(f.plan)}. Did it happen?` : `Today: ${planText(f.plan)}`;
    actions = (
      <>
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={() => checkIn(habit.today)}
        >
          {f.overdue ? "Yes, done" : "I went!"}
        </button>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => setEditing(habit.today)}
        >
          Reschedule
        </button>
        <CalendarButton plan={f.plan} className={secondary} />
      </>
    );
  } else if (f.kind === "rest-today") {
    question = "Rest day today. Recover well.";
    actions = (
      <>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => checkIn(habit.today)}
        >
          Trained anyway
        </button>
        {!habit.tomorrowPlan && (
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => setEditing(tomorrow)}
          >
            Plan tomorrow
          </button>
        )}
      </>
    );
  } else {
    question = "What's the plan today?";
    actions = (
      <>
        <button
          type="button"
          className={primary}
          disabled={busy}
          onClick={() => setEditing(habit.today)}
        >
          Make a promise
        </button>
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => checkIn(habit.today)}
        >
          Already went
        </button>
      </>
    );
  }

  return (
    <div
      className="flex w-full max-w-md flex-col items-center gap-1.5 rounded-3xl border border-white/10 bg-black/55 px-3 py-2.5 text-white shadow-xl backdrop-blur-md sm:gap-2 sm:px-4 sm:py-3"
      data-testid="commitment"
    >
      <div className="flex w-full items-center justify-between gap-3">
        <WeekStrip habit={habit} />
        {habit.streak > 0 && (
          <p
            className="flex items-center gap-1 text-sm font-bold text-orange-300"
            aria-label={`${habit.streak} day streak`}
          >
            <span aria-hidden="true">🔥</span>
            {habit.streak}
          </p>
        )}
      </div>
      <p className="text-center text-sm font-medium">{question}</p>
      <div className="flex flex-wrap justify-center gap-1.5 sm:gap-2">{actions}</div>
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
    </div>
  );
}

function PlanSheet({
  date,
  label,
  existing,
  busy,
  error,
  onCancel,
  onSave,
}: {
  date: string;
  label: string;
  existing: Plan | null;
  busy: boolean;
  error?: string;
  onCancel: () => void;
  onSave: (c: PlanChange) => void;
}) {
  const [focus, setFocus] = useState(existing?.kind === "workout" ? (existing.focus ?? "") : "");
  const [time, setTime] = useState(existing?.kind === "workout" ? (existing.time ?? "") : "18:00");
  const chip =
    "rounded-full px-3 py-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-white";
  return (
    <form
      className="flex w-full max-w-md flex-col gap-3 rounded-3xl border border-white/10 bg-black/70 p-4 text-white shadow-xl backdrop-blur-md"
      aria-label={`Plan for ${label.toLowerCase()}`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          action: "plan",
          date,
          kind: "workout",
          ...(focus.trim() ? { focus: focus.trim() } : {}),
          ...(time ? { time } : {}),
        });
      }}
    >
      <p className="text-center text-sm font-semibold">{label}&apos;s promise</p>
      <div className="flex flex-wrap justify-center gap-1.5" role="group" aria-label="Focus">
        {FOCUS_CHOICES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={focus === c}
            className={`${chip} ${focus === c ? "bg-orange-500 text-white" : "bg-white/15 hover:bg-white/25"}`}
            onClick={() => setFocus(focus === c ? "" : c)}
          >
            {c}
          </button>
        ))}
      </div>
      <label className="flex items-center justify-center gap-2 text-sm">
        Time
        <input
          type="time"
          value={time}
          onChange={(e) => setTime(e.target.value)}
          className="rounded-lg border border-white/30 bg-black/40 px-2 py-1 text-white [color-scheme:dark]"
        />
      </label>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-orange-500 px-4 py-1.5 text-sm font-semibold hover:bg-orange-400 disabled:opacity-50"
        >
          Promise
        </button>
        <button
          type="button"
          disabled={busy}
          className="rounded-full bg-sky-400/80 px-4 py-1.5 text-sm font-semibold text-sky-950 hover:bg-sky-300 disabled:opacity-50"
          onClick={() => onSave({ action: "plan", date, kind: "rest" })}
        >
          Rest day
        </button>
        {existing && (
          <button
            type="button"
            disabled={busy}
            className="rounded-full bg-white/15 px-4 py-1.5 text-sm hover:bg-white/25 disabled:opacity-50"
            onClick={() => onSave({ action: "clear-plan", date })}
          >
            Clear
          </button>
        )}
        <button
          type="button"
          className="rounded-full px-4 py-1.5 text-sm text-white/75 hover:text-white"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
      {error && (
        <p role="alert" className="text-center text-xs text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}

/** Downloads an .ics file built in the browser. Nothing leaves the device. */
function CalendarButton({ plan, className }: { plan: Plan; className: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        const ics = planToIcs(plan, {
          now: new Date(),
          uid: `${plan.date}-${crypto.randomUUID()}@tagde-bano`,
        });
        const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = `tagde-bano-${plan.date}.ics`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      <span aria-hidden="true">📅</span>
      <span className="max-[400px]:sr-only"> Remind me</span>
    </button>
  );
}
