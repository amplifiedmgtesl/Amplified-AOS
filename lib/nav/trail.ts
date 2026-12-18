/**
 * The pages visited in this browser tab, for the back link (John 12/18).
 * Pure: the component keeps the list in sessionStorage.
 */
export function nextTrail(trail: string[], here: string, viaBack: boolean): string[] {
  if (trail[trail.length - 1] === here) return trail;
  if (viaBack && trail[trail.length - 2] === here) return trail.slice(0, -1);
  return [...trail, here].slice(-50);
}
