import { addDays } from "./dates";
import type { Plan } from "./plans";

/**
 * A one-event iCalendar file for a workout plan, so the user can add a
 * reminder to their own calendar. Generated in the browser; nothing is sent
 * anywhere. Times are floating local times, which calendar apps read in the
 * user's own timezone.
 */

const pad = (n: number) => String(n).padStart(2, "0");

/** RFC 5545 text escaping. */
function escapeText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/** Lines over 75 octets are folded with CRLF + space (RFC 5545 3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (size + n > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function planToIcs(
  plan: Plan,
  opts: { now: Date; uid: string; durationMin?: number },
): string {
  if (plan.kind !== "workout") throw new Error("Only workout plans have a reminder.");
  const day = plan.date.replace(/-/g, "");
  const summary = `Gym with Tagde Bano${plan.focus ? `: ${plan.focus}` : ""}`;
  const stamp = opts.now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tagde Bano//Gym plan//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${opts.uid}`,
    `DTSTAMP:${stamp}`,
  ];
  if (plan.time) {
    const [h, m] = plan.time.split(":").map(Number);
    const total = h * 60 + m + (opts.durationMin ?? 60);
    const endDate = total >= 24 * 60 ? addDays(plan.date, 1).replace(/-/g, "") : day;
    const end = total % (24 * 60);
    lines.push(
      `DTSTART:${day}T${pad(h)}${pad(m)}00`,
      `DTEND:${endDate}T${pad(Math.floor(end / 60))}${pad(end % 60)}00`,
    );
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeText("Gym time, bhai!")}`,
      "TRIGGER:-PT30M",
      "END:VALARM",
    );
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${addDays(plan.date, 1).replace(/-/g, "")}`,
    );
  }
  lines.push(
    `SUMMARY:${escapeText(summary)}`,
    `DESCRIPTION:${escapeText("Your promise to Tagde Bano. Show up, even for ten minutes.")}`,
    "END:VEVENT",
    "END:VCALENDAR",
  );
  return lines.map(fold).join("\r\n") + "\r\n";
}
