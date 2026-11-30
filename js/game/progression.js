// LongDrive — PHASE progression.
//
// Phase capacity (charges per run) is earned permanently through CAREER
// score: the total of every finished run, never a single run. The
// milestones live in CONFIG.phase.unlocks; nothing else hard-codes them.

/** Charges unlocked for a given career score (never above maxCapacity). */
export function capacityFor(careerScore, unlocks, maxCapacity) {
  let cap = 1;
  for (const u of unlocks) {
    if (careerScore >= u.careerScore && u.charges > cap) cap = u.charges;
  }
  return Math.min(cap, maxCapacity);
}

/** The next milestone above the current capacity, or null when maxed. */
export function nextUnlock(capacity, unlocks, maxCapacity) {
  let next = null;
  for (const u of unlocks) {
    if (u.charges > capacity && u.charges <= maxCapacity && (!next || u.careerScore < next.careerScore)) next = u;
  }
  return next;
}
