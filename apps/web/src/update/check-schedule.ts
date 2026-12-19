/**
 * When the automatic update check is due: at 03:00 in the computer's local time, every day.
 * Pure functions: the time is passed in (milliseconds since the epoch) and the local calendar
 * (time zone, daylight saving) comes from `Date`'s local getters, so a zone or clock change is
 * followed with no extra state. Nothing here reads the clock, the DOM or storage.
 */

/** The local hour of the automatic check. */
export const CHECK_HOUR = 3;

/** The instant of 03:00 local time on the local day `dayOffset` days from the day of `t`. */
function at03(t: number, dayOffset: number): number {
  const d = new Date(t);
  // `Date` resolves a local time that does not exist (a skipped hour) to the next valid instant.
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + dayOffset,
    CHECK_HOUR,
    0,
    0,
    0,
  ).getTime();
}

/** The first 03:00 local time strictly after `t`. */
export function nextCheckAfter(t: number): number {
  const today = at03(t, 0);
  return today > t ? today : at03(t, 1);
}

/** The latest 03:00 local time at or before `t`. */
export function lastCheckSlotAtOrBefore(t: number): number {
  const today = at03(t, 0);
  return today <= t ? today : at03(t, -1);
}

/**
 * True when an automatic check is due at `now`: none ever ran, the last one was before the most
 * recent 03:00 (the app was closed or asleep then), or the stored time is in the future (the
 * clock moved back, so it cannot be trusted). A check made exactly at 03:00 is not due again.
 */
export function isCheckDue(lastCheckAt: number | null, now: number): boolean {
  if (lastCheckAt === null) return true;
  if (lastCheckAt > now) return true;
  return lastCheckAt < lastCheckSlotAtOrBefore(now);
}
