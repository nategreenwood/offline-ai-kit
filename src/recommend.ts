/** Turns a measured machine into a runtime, model size and quantization. */
import { GB, type Gpu } from "./gpus.ts";
import type { Machine } from "./probe.ts";
import { pickTier, TIERS, type HardwareTier } from "./tiers.ts";

/**
 * Average bits per weight, best quality first. Measured on Llama 3.1 8B in
 * llama.cpp's tools/quantize/README.md; other models differ slightly.
 */
export const QUANTS = [
  { id: "Q8_0", bitsPerWeight: 8.5 },
  { id: "Q6_K", bitsPerWeight: 6.56 },
  { id: "Q5_K_M", bitsPerWeight: 5.7 },
  { id: "Q4_K_M", bitsPerWeight: 4.89 },
] as const;

// Indexed access types: "the type of `id` on any element of QUANTS", which is
// "Q8_0" | "Q6_K" | "Q5_K_M" | "Q4_K_M". Add a row and the type follows.
export type QuantId = (typeof QUANTS)[number]["id"];

/** Set aside on the GPU for compute buffers and the desktop itself. */
const GPU_OVERHEAD_GB = 0.75;

export function weightsGb(paramsB: number, quant: QuantId): number {
  const { bitsPerWeight } = QUANTS.find((q) => q.id === quant)!;
  return (paramsB * 1e9 * bitsPerWeight) / 8 / GB;
}

/**
 * Approximate KV cache size. The exact formula is
 *   2 (keys + values) x layers x kv_heads x head_dim x 2 bytes x tokens.
 * Before a model is chosen those numbers are unknown, so this uses a line fitted
 * to Qwen3 4B/8B/14B/32B (144/144/160/256 KiB per token), rounding up.
 */
export function kvCacheGb(paramsB: number, contextTokens: number): number {
  const kibPerToken = 130 + 4 * paramsB;
  return (kibPerToken * 1024 * contextTokens) / GB;
}

export interface ModelPick {
  readonly paramsB: number;
  readonly quant: QuantId;
  readonly contextTokens: number;
  readonly weightsGb: number;
  /** Estimated share of the weights held by the GPU, from 0 to 1. */
  readonly gpuShare: number;
}

export type Backend = "cuda" | "rocm-or-vulkan" | "vulkan" | "metal" | "cpu";

export type Recommendation =
  | {
      readonly ok: true;
      readonly tier: HardwareTier["id"];
      readonly runtime: "ollama" | "llama.cpp";
      readonly backend: Backend;
      /** The best model for everyday use. */
      readonly startWith: ModelPick;
      /** A bigger, slower model that should still run, if there is one. */
      readonly stretch?: ModelPick;
    }
  | { readonly ok: false; readonly reason: string };

function makePick(
  paramsB: number,
  quant: QuantId,
  contextTokens: number,
  gpuShare: number,
): ModelPick {
  return { paramsB, quant, contextTokens, weightsGb: weightsGb(paramsB, quant), gpuShare };
}

/** VRAM left for weights once the KV cache and overhead are paid for. */
function weightBudgetGb(vramGb: number, paramsB: number, contextTokens: number): number {
  return Math.max(0, vramGb - GPU_OVERHEAD_GB - kvCacheGb(paramsB, contextTokens));
}

/** The largest model, up to `maxParamsB`, that fits entirely in VRAM, at the best quant that fits. */
function pickForGpu(
  vramGb: number,
  maxParamsB: number,
  contextTokens: number,
): ModelPick | undefined {
  const sizes = TIERS.flatMap((t) => [t.cpuOnly.maxParamsB, t.withGpu.maxParamsB])
    .filter((size) => size <= maxParamsB)
    .sort((a, b) => b - a);

  for (const size of sizes) {
    const budget = weightBudgetGb(vramGb, size, contextTokens);
    const quant = QUANTS.find((q) => weightsGb(size, q.id) <= budget);
    if (quant) return makePick(size, quant.id, contextTokens, 1);
  }
  return undefined;
}

function backendFor(gpu: Gpu | undefined): Backend {
  switch (gpu?.vendor) {
    case "nvidia":
      return "cuda";
    case "amd":
      return "rocm-or-vulkan";
    case "apple":
      return "metal";
    case "intel":
    case "unknown":
      return "vulkan";
    case undefined:
      return "cpu";
  }
}

/** Ollama ships builds for these; elsewhere, compile llama.cpp from source. */
function runtimeFor({ platform, arch }: Machine): "ollama" | "llama.cpp" {
  const hasBuild =
    ["win32", "darwin", "linux"].includes(platform) && ["x64", "arm64"].includes(arch);
  return hasBuild ? "ollama" : "llama.cpp";
}

export function recommend(machine: Machine): Recommendation {
  // Use the largest single card. Runtimes can split a model across several,
  // but adding them up would promise more than mismatched cards deliver.
  let card: Extract<Gpu, { kind: "dedicated" }> | undefined;
  for (const gpu of machine.gpus) {
    if (gpu.kind === "dedicated" && gpu.vramGb > (card?.vramGb ?? 0)) card = gpu;
  }
  const unified = machine.gpus.find((gpu) => gpu.kind === "unified");
  const vramGb = card?.vramGb ?? 0;

  const result = pickTier({ ramGb: machine.ramGb, vramGb });
  if (!result.ok) return result;

  const { maxParamsB, contextTokens } = result.limit;
  const base = { ok: true, tier: result.tier.id, runtime: runtimeFor(machine) } as const;

  const onGpu = pickForGpu(vramGb, maxParamsB, contextTokens);
  if (onGpu) {
    const backend = backendFor(card);
    if (onGpu.paramsB === maxParamsB) return { ...base, backend, startWith: onGpu };

    const share =
      weightBudgetGb(vramGb, maxParamsB, contextTokens) / weightsGb(maxParamsB, "Q4_K_M");
    const stretch = makePick(maxParamsB, "Q4_K_M", contextTokens, Math.min(1, share));
    return { ...base, backend, startWith: onGpu, stretch };
  }

  // Main memory: every token reads all the weights over a slow bus, so a
  // smaller file is a faster model. Stay on Q4_K_M even with RAM to spare.
  return {
    ...base,
    backend: backendFor(unified),
    startWith: makePick(maxParamsB, "Q4_K_M", contextTokens, unified ? 1 : 0),
  };
}
