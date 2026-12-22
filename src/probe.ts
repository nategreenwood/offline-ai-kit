/** Measures this machine: RAM, CPU and GPUs. All I/O goes through `Host`. */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { GB, parseAmdVram, parseNvidiaSmi, parseWindowsGpus, type Gpu } from "./gpus.ts";

export interface Machine {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly cpu: { readonly model: string; readonly threads: number };
  readonly ramGb: number;
  readonly gpus: readonly Gpu[];
}

/** Everything the probe needs from the outside world; tests pass a fake one. */
export interface Host {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly cpuModel: string;
  readonly cpuThreads: number;
  readonly ramBytes: number;
  /** stdout, or undefined if the command is missing, fails or hangs. */
  run(command: string, args: readonly string[]): Promise<string | undefined>;
  /** File names, or an empty list if the folder can't be read. */
  list(dir: string): Promise<string[]>;
  /** File contents, or undefined if it can't be read. */
  read(file: string): Promise<string | undefined>;
}

/**
 * The obvious source, Win32_VideoController.AdapterRAM, is a 32-bit field that
 * tops out at 4 GB. The driver's registry key holds a 64-bit size. Those keys
 * can outlive a removed card, so keep only GPUs that are present now.
 */
export const WINDOWS_GPU_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$present = (Get-CimInstance Win32_VideoController).Name
$class = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
$rows = Get-ItemProperty "$class\\0*" |
  Where-Object { $_.DriverDesc -in $present -and $_.'HardwareInformation.qwMemorySize' } |
  ForEach-Object { @{ name = $_.DriverDesc; bytes = $_.'HardwareInformation.qwMemorySize' } }
ConvertTo-Json -Compress @($rows)
`;

const DRM_DIR = "/sys/class/drm";

async function findNvidia(host: Host): Promise<Gpu[]> {
  const output = await host.run("nvidia-smi", [
    "--query-gpu=memory.total,name",
    "--format=csv,noheader,nounits",
  ]);
  return output === undefined ? [] : parseNvidiaSmi(output);
}

async function findWindowsGpus(host: Host): Promise<Gpu[]> {
  const output = await host.run("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    WINDOWS_GPU_SCRIPT,
  ]);
  return output === undefined ? [] : parseWindowsGpus(output);
}

async function findLinuxAmd(host: Host): Promise<Gpu[]> {
  // card0, card1... but not connectors such as card0-HDMI-A-1.
  const cards = (await host.list(DRM_DIR)).filter((name) => /^card\d+$/.test(name)).sort();
  const found = await Promise.all(
    cards.map(async (card) => {
      const contents = await host.read(`${DRM_DIR}/${card}/device/mem_info_vram_total`);
      return contents === undefined ? [] : parseAmdVram(card, contents);
    }),
  );
  return found.flat();
}

async function findGpus(host: Host): Promise<Gpu[]> {
  if (host.platform === "darwin") {
    return host.arch === "arm64"
      ? [{ kind: "unified", vendor: "apple", name: host.cpuModel }]
      : []; // Ollama is CPU-only on Intel Macs
  }

  const [nvidia, others] = await Promise.all([
    findNvidia(host),
    host.platform === "win32" ? findWindowsGpus(host) : findLinuxAmd(host),
  ]);
  // On Windows the registry lists NVIDIA cards too; don't count them twice.
  return nvidia.length > 0
    ? [...nvidia, ...others.filter((gpu) => gpu.vendor !== "nvidia")]
    : others;
}

export async function probe(host: Host = realHost()): Promise<Machine> {
  return {
    platform: host.platform,
    arch: host.arch,
    cpu: { model: host.cpuModel, threads: host.cpuThreads },
    ramGb: host.ramBytes / GB,
    gpus: await findGpus(host),
  };
}

const execFileAsync = promisify(execFile);

/**
 * Windows searches the working directory before PATH, and `npm run` adds
 * folders to PATH, so a planted nvidia-smi.exe next to the kit could run.
 * Full paths rule that out.
 */
function resolveCommand(command: string): string {
  if (process.platform !== "win32") return command;
  const system32 = path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32");
  return command === "powershell.exe"
    ? path.join(system32, "WindowsPowerShell", "v1.0", command)
    : path.join(system32, `${command}.exe`);
}

function realHost(): Host {
  return {
    platform: process.platform,
    arch: process.arch,
    cpuModel: os.cpus()[0]?.model.trim() ?? "unknown CPU",
    cpuThreads: os.availableParallelism(),
    ramBytes: os.totalmem(),
    // A missing tool is normal (no NVIDIA card, no driver), not an error.
    run: (command, args) =>
      execFileAsync(resolveCommand(command), [...args], { timeout: 15_000, windowsHide: true }).then(
        ({ stdout }) => stdout,
        () => undefined,
      ),
    list: (dir) => readdir(dir).catch(() => []),
    read: (file) => readFile(file, "utf8").catch(() => undefined),
  };
}
