import { describe, expect, it } from "vitest";
import type { Gpu } from "./gpus.ts";
import type { Machine } from "./probe.ts";
import { kvCacheGb, recommend, weightsGb } from "./recommend.ts";

function machine(ramGb: number, ...gpus: Gpu[]): Machine {
  return { platform: "win32", arch: "x64", cpu: { model: "Test CPU", threads: 8 }, ramGb, gpus };
}

function card(vramGb: number, vendor: Gpu["vendor"] = "nvidia"): Gpu {
  return { kind: "dedicated", vendor, name: `${vendor} ${vramGb}`, vramGb };
}

describe("memory estimates", () => {
  it("matches the sizes llama.cpp publishes for Llama 3.1 8B", () => {
    expect(weightsGb(8.03, "Q4_K_M")).toBeCloseTo(4.58, 1);
    expect(weightsGb(8.03, "Q8_0")).toBeCloseTo(7.95, 1);
  });

  it.each([
    [4, 144],
    [8, 144],
    [14, 160],
    [32, 256],
  ])("never underestimates the KV cache of Qwen3 %sB", (paramsB, kibPerToken) => {
    const exact = (kibPerToken * 8192) / 1024 ** 2;
    const estimate = kvCacheGb(paramsB, 8192);
    expect(estimate).toBeGreaterThanOrEqual(exact);
    expect(estimate).toBeLessThan(exact * 1.2);
  });
});

describe("recommend", () => {
  it("stays on Q4_K_M without a GPU, however much RAM there is", () => {
    const rec = recommend(machine(128));
    expect(rec).toMatchObject({
      ok: true,
      runtime: "ollama",
      backend: "cpu",
      startWith: { paramsB: 14, quant: "Q4_K_M", gpuShare: 0 },
    });
    expect(rec).not.toHaveProperty("stretch");
  });

  it("starts with what fits in VRAM and offers the tier's limit as a stretch", () => {
    // Real numbers from a 32 GB PC with a "12 GB" RTX 5070.
    const rec = recommend(machine(31.52, card(12227 / 1024)));
    expect(rec).toMatchObject({
      ok: true,
      tier: "32gb",
      backend: "cuda",
      startWith: { paramsB: 14, quant: "Q4_K_M", contextTokens: 16384, gpuShare: 1 },
      stretch: { paramsB: 32, quant: "Q4_K_M" },
    });
    if (rec.ok) {
      expect(rec.stretch?.gpuShare).toBeGreaterThan(0.3);
      expect(rec.stretch?.gpuShare).toBeLessThan(0.5);
    }
  });

  it("uses a GPU that is too small for the tier but big enough for a smaller model", () => {
    expect(recommend(machine(32, card(8)))).toMatchObject({
      // 8B is small enough to spend the spare VRAM on a better quant.
      startWith: { paramsB: 8, quant: "Q5_K_M", gpuShare: 1 },
      stretch: { paramsB: 14, quant: "Q4_K_M" },
    });
  });

  it("offers no stretch when the tier's largest model already fits", () => {
    const rec = recommend(machine(64, card(24)));
    expect(rec).toMatchObject({ startWith: { paramsB: 32, gpuShare: 1 } });
    expect(rec).not.toHaveProperty("stretch");
  });

  it("falls back to the CPU when the GPU can't hold any model", () => {
    expect(recommend(machine(16, card(0.5, "amd")))).toMatchObject({
      backend: "cpu",
      startWith: { paramsB: 8, gpuShare: 0 },
    });
  });

  it("uses the largest card rather than the first or the sum", () => {
    expect(recommend(machine(32, card(2, "intel"), card(8), card(8)))).toMatchObject({
      backend: "cuda",
      startWith: { paramsB: 8, quant: "Q5_K_M" }, // 16 or 18 GB would fit 14B
    });
  });

  it("uses Metal but the RAM limits on unified memory", () => {
    const m4: Gpu = { kind: "unified", vendor: "apple", name: "Apple M4" };
    expect(recommend({ ...machine(16, m4), platform: "darwin", arch: "arm64" })).toMatchObject({
      backend: "metal",
      startWith: { paramsB: 8, quant: "Q4_K_M", gpuShare: 1 },
    });
  });

  it("suggests llama.cpp where Ollama has no build", () => {
    expect(recommend({ ...machine(16), platform: "freebsd" })).toMatchObject({
      runtime: "llama.cpp",
    });
  });

  it("passes on the reason when the machine is too small", () => {
    expect(recommend(machine(4))).toMatchObject({ ok: false, reason: expect.any(String) });
  });
});
