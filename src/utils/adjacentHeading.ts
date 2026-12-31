// Only a newly created tab may consume its own heading request.
const pending = new Map<string, string>();

export function requestAdjacentHeading(id: string, heading: string) {
  pending.set(id, heading.trim().toLowerCase());
  if (pending.size > 16) pending.delete(pending.keys().next().value!);
}

export function takeAdjacentHeading(id: string) {
  const target = pending.get(id);
  pending.delete(id);
  return target;
}
