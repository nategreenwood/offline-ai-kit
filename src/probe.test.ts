import { describe, expect, it } from "vitest";
import { GB } from "./gpus.ts";
import { probe, type Host } from "./probe.ts";

/** A machine with no GPU tools; each test overrides only what it cares about. */
function fakeHost(overrides: Partial<Host> = {}): Host {
  return {
    platform: "linux",
    arch: "x64",
    cpuModel: "Test CPU",
    cpuThreads: 8,
    ramBytes: 16 * GB,
    run: async () => undefined,
    list: async () => [],
    read: async () => undefined,
    ...overrides,
  };
}

describe("probe", () => {
  it("reports RAM and CPU, and no GPU when every tool is missing", async () => {
    expect(await probe(fakeHost())).toEqual({
      platform: "linux",
      arch: "x64",
      cpu: { model: "Test CPU", threads: 8 },
      ramGb: 16,
      gpus: [],
    });
  });

  it("lists a Windows NVIDIA card once, next to the integrated GPU", async () => {
    const registry = JSON.stringify([
      { name: "NVIDIA GeForce RTX 4060", bytes: 8 * GB },
      { name: "AMD Radeon(TM) Graphics", bytes: 0.5 * GB },
    ]);
    const { gpus } = await probe(
      fakeHost({
        platform: "win32",
        run: async (command) =>
          command === "nvidia-smi" ? "8188, NVIDIA GeForce RTX 4060\n" : registry,
      }),
    );
    expect(gpus.map((gpu) => gpu.vendor)).toEqual(["nvidia", "amd"]);
  });

  it("falls back to the registry when nvidia-smi isn't available", async () => {
    const registry = JSON.stringify([{ name: "NVIDIA GeForce GTX 1080", bytes: 8 * GB }]);
    const { gpus } = await probe(
      fakeHost({
        platform: "win32",
        run: async (command) => (command === "powershell.exe" ? registry : undefined),
      }),
    );
    expect(gpus).toMatchObject([{ vendor: "nvidia", vramGb: 8 }]);
  });

  it("reads AMD cards from Linux sysfs, ignoring display connectors", async () => {
    const { gpus } = await probe(
      fakeHost({
        list: async () => ["card1-HDMI-A-1", "card1", "card0", "renderD128"],
        // card0 is, say, an Intel GPU: it has no such file.
        read: async (file) =>
          file === "/sys/class/drm/card1/device/mem_info_vram_total" ? `${16 * GB}\n` : undefined,
      }),
    );
    expect(gpus).toMatchObject([{ name: "AMD GPU (card1)", vramGb: 16 }]);
  });

  it("treats Apple Silicon as unified memory and Intel Macs as CPU-only", async () => {
    const mac = { platform: "darwin", cpuModel: "Apple M4" } as const;
    expect((await probe(fakeHost({ ...mac, arch: "arm64" }))).gpus).toEqual([
      { kind: "unified", vendor: "apple", name: "Apple M4" },
    ]);
    expect((await probe(fakeHost({ ...mac, arch: "x64" }))).gpus).toEqual([]);
  });
});
