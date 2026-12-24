/** Compares catalogue entries with what the Hugging Face Hub reports. */
import type { Model } from "./catalogue.ts";

/** The parts of the Hub's model info we use. Any of them may be missing. */
export interface HubInfo {
  readonly sha?: string;
  readonly cardData?: { readonly license?: string };
  readonly gguf?: { readonly context_length?: number; readonly total?: number };
  readonly siblings?: readonly {
    readonly rfilename: string;
    readonly size?: number;
    readonly lfs?: { readonly sha256?: string };
  }[];
}

/** Metadata for the pinned commit. `blobs=true` adds file sizes and hashes. */
export function infoUrl({ source }: Model): string {
  return `https://huggingface.co/api/models/${source.repo}/revision/${source.revision}?blobs=true`;
}

/** Publishers round: Granite "8B" has 8.8 billion parameters. Typos are further off. */
const PARAMS_TOLERANCE = 0.25;

/** Every difference between an entry and the Hub, or an empty list. */
export function findMismatches(model: Model, info: HubInfo): string[] {
  const file = info.siblings?.find((sibling) => sibling.rfilename === model.source.file);
  if (file === undefined) return [`${model.source.file} is not in the repository`];

  const checks: readonly (readonly [string, unknown, unknown])[] = [
    ["revision", model.source.revision, info.sha],
    ["sizeBytes", model.sizeBytes, file.size],
    ["sha256", model.sha256, file.lfs?.sha256],
    // The Hub writes licence ids in lower case.
    ["licence", model.licence.toLowerCase(), info.cardData?.license],
    ["contextTokens", model.contextTokens, info.gguf?.context_length],
  ];
  const problems = checks
    .filter(([, ours, theirs]) => ours !== theirs)
    // JSON.stringify escapes control characters, so remote text can't repaint the terminal.
    .map(
      ([field, ours, theirs]) =>
        `${field}: catalogue has ${JSON.stringify(ours)}, Hub has ${JSON.stringify(theirs)}`,
    );

  const actualB = (info.gguf?.total ?? 0) / 1e9;
  if (Math.abs(actualB - model.paramsB) > model.paramsB * PARAMS_TOLERANCE) {
    problems.push(`paramsB: catalogue has ${model.paramsB}, Hub counts ${actualB.toFixed(2)}`);
  }
  return problems;
}
