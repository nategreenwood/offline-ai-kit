/** The curated model list in catalogue/models.json, typed. */
import { readFileSync } from "node:fs";
import type { TierLimit } from "./tiers.ts";

// These mirror enums in catalogue/models.schema.json; a test keeps them equal.
export const QUANT_IDS = ["Q4_0", "Q4_K_M", "Q8_0"] as const;
export const LICENCES = ["Apache-2.0", "MIT"] as const;

interface ModelBase {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  /** Billions of parameters, as the publisher names the model. */
  readonly paramsB: number;
  /** The longest context the model declares, not a recommended setting. */
  readonly contextTokens: number;
  // `(typeof X)[number]` is the union of an `as const` array's elements.
  readonly quant: (typeof QUANT_IDS)[number];
  readonly licence: (typeof LICENCES)[number];
  readonly source: {
    readonly repo: string;
    /** Commit hash, so the file can't change under us. */
    readonly revision: string;
    readonly file: string;
  };
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface TextModel extends ModelBase {
  readonly role: "chat" | "code";
}

export interface EmbeddingModel extends ModelBase {
  readonly role: "embedding";
  readonly dimensions: number;
}

/** `role` is the discriminant: check it and TypeScript knows if `dimensions` exists. */
export type Model = TextModel | EmbeddingModel;

/**
 * Reads the catalogue. `JSON.parse` returns `any`, and the `as` is a promise the
 * compiler can't check. It holds because CI validates this same file against the
 * schema, so the kit needs no validator (or any package) on an offline machine.
 */
export function loadCatalogue(): readonly Model[] {
  const file = new URL("../catalogue/models.json", import.meta.url);
  return (JSON.parse(readFileSync(file, "utf8")) as { models: Model[] }).models;
}

export function downloadUrl({ source }: Model): string {
  return `https://huggingface.co/${source.repo}/resolve/${source.revision}/${source.file}`;
}

/** The largest model for a role that stays within a hardware tier's limit. */
export function largestFit(
  models: readonly Model[],
  role: TextModel["role"],
  limit: TierLimit,
): Model | undefined {
  return models
    .filter((model) => model.role === role && model.paramsB <= limit.maxParamsB)
    .sort((a, b) => b.paramsB - a.paramsB)[0];
}
