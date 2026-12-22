/** `node src/cli.ts [--json]`: probe this machine and print a recommendation. */
import { parseArgs } from "node:util";
import type { Gpu } from "./gpus.ts";
import { probe, type Machine } from "./probe.ts";
import { recommend, type ModelPick, type Recommendation } from "./recommend.ts";

function describeGpu(gpu: Gpu): string {
  // Checking `kind` narrows the union, so `vramGb` is only readable here.
  return gpu.kind === "dedicated"
    ? `${gpu.name}, ${gpu.vramGb.toFixed(1)} GB VRAM`
    : `${gpu.name}, shares system RAM`;
}

function describePick(pick: ModelPick): string {
  const where =
    pick.gpuShare === 1
      ? "all on the GPU"
      : pick.gpuShare === 0
        ? "on the CPU"
        : `about ${Math.round(pick.gpuShare * 100)}% on the GPU`;
  return (
    `~${pick.paramsB}B at ${pick.quant} (${pick.weightsGb.toFixed(1)} GB of weights), ` +
    `${pick.contextTokens / 1024}K context, ${where}`
  );
}

function report(machine: Machine, rec: Recommendation): string {
  const gpus = machine.gpus.length > 0 ? machine.gpus.map(describeGpu) : ["none detected"];
  const lines = [
    "This machine",
    `  RAM         ${machine.ramGb.toFixed(1)} GB`,
    `  CPU         ${machine.cpu.model}, ${machine.cpu.threads} threads`,
    ...gpus.map((gpu) => `  GPU         ${gpu}`),
    "",
  ];
  if (!rec.ok) return [...lines, `No recommendation: ${rec.reason}`].join("\n");

  lines.push(
    `Recommendation (tier ${rec.tier})`,
    `  Runtime     ${rec.runtime}, ${rec.backend} backend`,
    `  Start with  ${describePick(rec.startWith)}`,
  );
  if (rec.stretch) lines.push(`  Stretch     ${describePick(rec.stretch)}; expect it to be slow`);
  return lines.join("\n");
}

function wantsJson(): boolean {
  try {
    return parseArgs({ options: { json: { type: "boolean", default: false } } }).values.json;
  } catch {
    console.error("Usage: node src/cli.ts [--json]");
    process.exit(1); // returns `never`, so TypeScript doesn't ask for a value here
  }
}

const json = wantsJson();
const machine = await probe();
const recommendation = recommend(machine);
console.log(
  json ? JSON.stringify({ machine, recommendation }, null, 2) : report(machine, recommendation),
);
