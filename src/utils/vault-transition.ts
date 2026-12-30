import type { DesktopAPI } from "../types/desktop";

// A lazy consumer can miss vault-changing entirely. Keep the native selection
// boundary on the bridge, including the gap before React commits a new owner.
type Transition = {
  generation: number;
  root: string | null;
};
const transitions = new WeakMap<DesktopAPI, Transition>();

export function nativeGeneration(api: DesktopAPI) {
  return transitions.get(api)?.generation ?? 0;
}

export function matchesSelection(api: DesktopAPI, root: string | null, generation: number) {
  const state = transitions.get(api);
  return !state || (!!root && root === state.root && generation === state.generation);
}

export async function selectNativeVault(bridge: DesktopAPI, adapter: DesktopAPI, path: string) {
  const pending = { generation: nativeGeneration(bridge), root: null };
  transitions.set(bridge, pending);
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("openonyx:vault-changing"));

  let success = false;
  try {
    success = await adapter.setVaultPath(path);
    if (success) {
      // Native selections are serialized. An earlier success starts a new
      // lifetime even when a later request is already waiting behind it.
      const latest = transitions.get(bridge)!;
      latest.generation++;
      if (latest === pending) latest.root = path || null;
      if (typeof window !== "undefined") (window as any).__oo_vault_path = path || undefined;
    }
    return success;
  } finally {
    if (!success && transitions.get(bridge) === pending) {
      // A lost reply may follow a successful switch. Only a positive, ordered
      // backend read can restore the matching React owner. Preserve rejection.
      let root: string | null = null;
      try { root = await adapter.getVaultPath(); } catch { /* remain suspended */ }
      if (root && transitions.get(bridge) === pending) {
        transitions.set(bridge, { generation: pending.generation, root });
        if (typeof window !== "undefined") window.dispatchEvent(new Event("openonyx:vault-confirmed"));
      }
    }
  }
}
