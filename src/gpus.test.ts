import { describe, expect, it } from "vitest";
import { GB, parseAmdVram, parseNvidiaSmi, parseWindowsGpus, vendorOf } from "./gpus.ts";

describe("parseNvidiaSmi", () => {
  it("reads one GPU per line, converting MiB to GB", () => {
    const gpus = parseNvidiaSmi("12227, NVIDIA GeForce RTX 5070\r\n24564, NVIDIA GeForce RTX 4090\r\n");
    expect(gpus).toMatchObject([
      { kind: "dedicated", vendor: "nvidia", name: "NVIDIA GeForce RTX 5070" },
      { kind: "dedicated", vendor: "nvidia", name: "NVIDIA GeForce RTX 4090" },
    ]);
    expect(gpus[0]).toHaveProperty("vramGb", 12227 / 1024);
  });

  it.each(["", "[N/A], NVIDIA GB10", "NVIDIA-SMI has failed", "0, NVIDIA Broken"])(
    "skips output without a usable size: %j",
    (output) => expect(parseNvidiaSmi(output)).toEqual([]),
  );
});

describe("parseWindowsGpus", () => {
  const radeon = { name: "AMD Radeon RX 7800 XT", bytes: 16 * GB };
  const expected = { kind: "dedicated", vendor: "amd", name: radeon.name, vramGb: 16 };

  it("accepts an array or the bare object PowerShell may print for one GPU", () => {
    expect(parseWindowsGpus(JSON.stringify([radeon]))).toEqual([expected]);
    expect(parseWindowsGpus(JSON.stringify(radeon))).toEqual([expected]);
  });

  it("drops rows with the wrong shape but keeps the good ones", () => {
    const rows = [null, 42, { name: "No size" }, { name: "Text", bytes: "8" }, radeon];
    expect(parseWindowsGpus(JSON.stringify(rows))).toEqual([expected]);
  });

  it.each(["", "[]", "null", "not json"])("returns nothing for %j", (json) =>
    expect(parseWindowsGpus(json)).toEqual([]),
  );
});

describe("parseAmdVram", () => {
  it("reads a byte count", () => {
    expect(parseAmdVram("card1", `${8 * GB}\n`)).toMatchObject([{ vendor: "amd", vramGb: 8 }]);
  });
  it("ignores an empty file", () => expect(parseAmdVram("card0", "\n")).toEqual([]));
});

it.each([
  ["Quadro P2000", "nvidia"],
  ["AMD Radeon(TM) Graphics", "amd"],
  ["Intel(R) Arc(TM) A770 Graphics", "intel"],
  ["Microsoft Basic Display Adapter", "unknown"],
])("vendorOf(%s) is %s", (name, vendor) => expect(vendorOf(name)).toBe(vendor));
