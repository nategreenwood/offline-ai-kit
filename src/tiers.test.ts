import { describe, expect, it } from "vitest";
import { pickTier, TIERS } from "./tiers.ts";

describe("pickTier", () => {
  it.each([
    [7.5, "8gb"], // an 8 GB machine reporting less than installed
    [8, "8gb"],
    [12, "8gb"],
    [15.8, "16gb"], // what Windows typically reports for 16 GB
    [16, "16gb"],
    [24, "16gb"],
    [31.7, "32gb"],
    [32, "32gb"],
    [128, "32gb"],
  ])("%s GB RAM maps to tier %s", (ramGb, expected) => {
    const result = pickTier({ ramGb });
    expect(result.ok).toBe(true);
    // Narrowing: inside this branch TypeScript knows `result.tier` exists.
    if (result.ok) expect(result.tier.id).toBe(expected);
  });

  it("uses CPU-only limits when there is no GPU", () => {
    const result = pickTier({ ramGb: 16 });
    expect(result).toMatchObject({ ok: true, mode: "cpu", limit: { maxParamsB: 8 } });
  });

  it("uses GPU limits once VRAM reaches the tier's threshold", () => {
    expect(pickTier({ ramGb: 16, vramGb: 8 })).toMatchObject({
      ok: true,
      mode: "gpu",
      limit: { maxParamsB: 14 },
    });
  });

  it("allows for GPUs that report slightly less VRAM than advertised", () => {
    // nvidia-smi says 12227 MiB for a 12 GB RTX 5070.
    expect(pickTier({ ramGb: 32, vramGb: 12227 / 1024 })).toMatchObject({ ok: true, mode: "gpu" });
    expect(pickTier({ ramGb: 32, vramGb: 11 })).toMatchObject({ ok: true, mode: "cpu" });
  });

  it("stays on CPU limits when the GPU is too small to help", () => {
    expect(pickTier({ ramGb: 16, vramGb: 4 })).toMatchObject({ ok: true, mode: "cpu" });
  });

  it("refuses machines below the minimum", () => {
    const result = pickTier({ ramGb: 6.5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("below");
  });

  it.each([0, -8, Number.NaN])("rejects a nonsense RAM value (%s)", (ramGb) => {
    expect(pickTier({ ramGb }).ok).toBe(false);
  });
});

describe("TIERS table", () => {
  it("is sorted by RAM and each tier is at least as capable as the one below", () => {
    for (let i = 1; i < TIERS.length; i++) {
      const prev = TIERS[i - 1]!;
      const cur = TIERS[i]!;
      expect(cur.minRamGb).toBeGreaterThan(prev.minRamGb);
      expect(cur.cpuOnly.maxParamsB).toBeGreaterThanOrEqual(prev.cpuOnly.maxParamsB);
      expect(cur.withGpu.maxParamsB).toBeGreaterThanOrEqual(prev.withGpu.maxParamsB);
    }
  });

  it("never recommends a smaller model with a GPU than without one", () => {
    for (const tier of TIERS) {
      expect(tier.withGpu.maxParamsB).toBeGreaterThanOrEqual(tier.cpuOnly.maxParamsB);
    }
  });
});
