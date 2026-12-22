/**
 * Pure parsers that turn command output into `Gpu` values. No I/O happens
 * here, so every vendor's format can be tested without owning the hardware.
 */

export type GpuVendor = "nvidia" | "amd" | "intel" | "apple" | "unknown";

/**
 * A discriminated union: `kind` decides which fields exist. A unified GPU has
 * no `vramGb` at all, so code can't treat shared system RAM as extra memory.
 */
export type Gpu =
  | {
      readonly kind: "dedicated";
      readonly vendor: GpuVendor;
      readonly name: string;
      readonly vramGb: number;
    }
  | { readonly kind: "unified"; readonly vendor: GpuVendor; readonly name: string };

/** Bytes per "GB" in this project: binary gigabytes, as RAM is sold and reported. */
export const GB = 1024 ** 3;

export function vendorOf(name: string): GpuVendor {
  if (/nvidia|geforce|quadro|tesla/i.test(name)) return "nvidia";
  if (/\bamd\b|radeon/i.test(name)) return "amd";
  if (/\bintel\b/i.test(name)) return "intel";
  return "unknown";
}

function dedicated(vendor: GpuVendor, name: string, vramGb: number): Gpu[] {
  if (!Number.isFinite(vramGb) || vramGb <= 0) return [];
  return [{ kind: "dedicated", vendor, name, vramGb }];
}

/**
 * Parses `nvidia-smi --query-gpu=memory.total,name --format=csv,noheader,nounits`.
 * One line per GPU, memory in MiB: `12227, NVIDIA GeForce RTX 5070`.
 * Rows whose memory isn't a number (`[N/A]` on some devices) are skipped.
 */
export function parseNvidiaSmi(output: string): Gpu[] {
  return output.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(\d+)\s*,\s*(.+?)\s*$/.exec(line);
    // noUncheckedIndexedAccess makes capture groups `string | undefined`.
    if (match?.[1] === undefined || match[2] === undefined) return [];
    return dedicated("nvidia", match[2], (Number(match[1]) * 1024 ** 2) / GB);
  });
}

/**
 * Parses the JSON printed by `WINDOWS_GPU_SCRIPT` in probe.ts.
 * PowerShell unwraps one-element arrays, so one GPU arrives as a bare object.
 */
export function parseWindowsGpus(json: string): Gpu[] {
  let data: unknown; // `unknown`, unlike `any`, must be narrowed before use
  try {
    data = JSON.parse(json);
  } catch {
    return [];
  }
  const rows: unknown[] = Array.isArray(data) ? data : [data];
  return rows.flatMap((row) =>
    isWindowsGpuRow(row) ? dedicated(vendorOf(row.name), row.name, row.bytes / GB) : [],
  );
}

// `row is ...` is a type predicate: a true result narrows the caller's variable.
function isWindowsGpuRow(row: unknown): row is { name: string; bytes: number } {
  return (
    typeof row === "object" &&
    row !== null &&
    "name" in row &&
    typeof row.name === "string" &&
    "bytes" in row &&
    typeof row.bytes === "number"
  );
}

/** Parses amdgpu's `mem_info_vram_total` file on Linux: one byte count. */
export function parseAmdVram(card: string, contents: string): Gpu[] {
  return dedicated("amd", `AMD GPU (${card})`, Number(contents.trim()) / GB);
}
