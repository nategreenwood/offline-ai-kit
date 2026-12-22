/**
 * Hardware tiers for running open-weight models offline.
 *
 * This table is the single source of truth for the README's tier table and
 * for the hardware probe, which measures RAM and VRAM; `recommend` passes them
 * to `pickTier`.
 *
 * Sizes assume Q4_K_M quantization (about 4.8 bits per weight, so roughly
 * 0.6 GB of file per billion parameters) plus room for the KV cache, the OS
 * and your other apps.
 */

/** What a machine can comfortably run in one mode (CPU-only or with a GPU). */
export interface TierLimit {
  /** Largest model, in billions of parameters, that runs at a usable speed. */
  readonly maxParamsB: number;
  /** A sensible default context window (tokens) for that model size. */
  readonly contextTokens: number;
}

export interface HardwareTier {
  readonly id: "8gb" | "16gb" | "32gb";
  readonly label: string;
  /** Minimum system RAM in GB for this tier. */
  readonly minRamGb: number;
  readonly cpuOnly: TierLimit;
  /** Used instead of `cpuOnly` when the GPU has at least `minVramGb`. */
  readonly withGpu: TierLimit & { readonly minVramGb: number };
}

// `as const` keeps every value as a literal (e.g. id is "8gb", not string),
// and `satisfies` checks the shape against HardwareTier without widening it.
export const TIERS = [
  {
    id: "8gb",
    label: "8 GB laptop",
    minRamGb: 8,
    cpuOnly: { maxParamsB: 4, contextTokens: 4096 },
    withGpu: { minVramGb: 6, maxParamsB: 8, contextTokens: 4096 },
  },
  {
    id: "16gb",
    label: "16 GB desktop or laptop",
    minRamGb: 16,
    cpuOnly: { maxParamsB: 8, contextTokens: 8192 },
    withGpu: { minVramGb: 8, maxParamsB: 14, contextTokens: 8192 },
  },
  {
    id: "32gb",
    label: "32 GB workstation",
    minRamGb: 32,
    cpuOnly: { maxParamsB: 14, contextTokens: 8192 },
    withGpu: { minVramGb: 12, maxParamsB: 32, contextTokens: 16384 },
  },
] as const satisfies readonly HardwareTier[];

export interface MachineSpec {
  readonly ramGb: number;
  /** Dedicated GPU memory in GB; 0 or omitted for no usable GPU. */
  readonly vramGb?: number;
}

/**
 * Operating systems report a little less RAM than is installed (hardware and
 * integrated graphics reserve some), e.g. 15.8 GB on a 16 GB machine. Allow
 * this much slack when matching a tier.
 */
export const RAM_TOLERANCE_GB = 1;

/** The same for GPUs: a "12 GB" RTX 5070 reports 12227 MiB, or 11.94 GB. */
export const VRAM_TOLERANCE_GB = 0.25;

/** Either a recommendation or the reason there isn't one. */
export type TierResult =
  | {
      readonly ok: true;
      readonly tier: HardwareTier;
      readonly mode: "cpu" | "gpu";
      readonly limit: TierLimit;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Picks the highest tier whose RAM requirement the machine meets, then
 * chooses GPU or CPU-only limits depending on VRAM.
 */
export function pickTier(spec: MachineSpec): TierResult {
  const { ramGb, vramGb = 0 } = spec;

  if (!Number.isFinite(ramGb) || ramGb <= 0) {
    return { ok: false, reason: `RAM must be a positive number of GB, got ${ramGb}` };
  }

  // Search from the top tier down so 24 GB lands in "16gb", not "8gb".
  const tier = [...TIERS].reverse().find((t) => ramGb >= t.minRamGb - RAM_TOLERANCE_GB);
  if (tier === undefined) {
    return {
      ok: false,
      reason: `${Number(ramGb.toFixed(1))} GB RAM is below the ${TIERS[0].minRamGb} GB minimum this kit supports`,
    };
  }

  const useGpu = vramGb >= tier.withGpu.minVramGb - VRAM_TOLERANCE_GB;
  return {
    ok: true,
    tier,
    mode: useGpu ? "gpu" : "cpu",
    limit: useGpu ? tier.withGpu : tier.cpuOnly,
  };
}
