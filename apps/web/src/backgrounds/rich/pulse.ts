/**
 * A smooth rise and fall of 0 to 1 and back after a press: never a step, so nothing flashes. `age`,
 * `rise` and `fall` are seconds.
 */
export function envelope(age: number, rise: number, fall: number): number {
  if (age <= 0 || age >= rise + fall) return 0;
  const k = age < rise ? age / rise : 1 - (age - rise) / fall;
  return k * k * (3 - 2 * k);
}
