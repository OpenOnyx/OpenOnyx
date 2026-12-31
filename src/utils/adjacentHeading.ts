// Each destination tab consumes only its own heading request.
const pending = new Map<string, { text: string; occurrence: number }>();

export function requestAdjacentHeading(id: string, heading: string, occurrence = 0) {
  pending.set(id, { text: heading.trim().toLowerCase(), occurrence });
  document.dispatchEvent(new Event("studio:reveal-heading"));
  if (pending.size > 16) pending.delete(pending.keys().next().value!);
}

export function takeAdjacentHeading(id: string) {
  const target = pending.get(id);
  pending.delete(id);
  return target;
}
