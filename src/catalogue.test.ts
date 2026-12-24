import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { downloadUrl, largestFit, LICENCES, loadCatalogue, QUANT_IDS } from "./catalogue.ts";
import { TIERS } from "./tiers.ts";

// `any` on purpose: raw JSON has no type until something validates it, here Ajv.
function readJson(name: string): any {
  return JSON.parse(readFileSync(new URL(`../catalogue/${name}`, import.meta.url), "utf8"));
}

const schema = readJson("models.schema.json");
const validate = new Ajv2020({ allErrors: true }).compile(schema);
const models = loadCatalogue();
const chat = models.find((model) => model.role === "chat")!;
const embedding = models.find((model) => model.role === "embedding")!;

describe("schema", () => {
  it("accepts models.json", () => {
    validate(readJson("models.json"));
    expect(validate.errors).toBeNull();
  });

  it("lists the same quantizations and licences as the TypeScript types", () => {
    const { quant, licence } = schema.$defs.common.properties;
    expect(quant.enum).toEqual(QUANT_IDS);
    expect(licence.enum).toEqual(LICENCES);
  });

  const source = chat.source;
  it.each([
    ["a branch instead of a commit", { ...chat, source: { ...source, revision: "main" } }],
    ["a file outside the folder", { ...chat, source: { ...source, file: "../evil.gguf" } }],
    ["one shard of a split model", { ...chat, source: { ...source, file: "m-q4_k_m-00001-of-00002.gguf" } }],
    ["a vision helper file", { ...chat, source: { ...source, file: "mmproj-m-Q8_0.gguf" } }],
    ["a shortened hash", { ...chat, sha256: chat.sha256.slice(0, 12) }],
    ["a licence that isn't on the list", { ...chat, licence: "qwen-research" }],
    ["an unknown field", { ...embedding, license: "MIT" }],
    ["an unknown source field", { ...chat, source: { ...source, branch: "main" } }],
    ["a chat model with dimensions", { ...chat, dimensions: 768 }],
    ["an embedding model without dimensions", { ...embedding, dimensions: undefined }],
  ])("rejects %s", (_name, model) => {
    // The round trip drops undefined fields, as writing the file would.
    expect(validate(JSON.parse(JSON.stringify({ models: [model] })))).toBe(false);
  });
});

describe("models.json", () => {
  it("has unique ids and files", () => {
    expect(new Set(models.map((model) => model.id)).size).toBe(models.length);
    expect(new Set(models.map((model) => model.sha256)).size).toBe(models.length);
  });

  it.each(models)("$id: the file name matches the quantization", ({ source, quant }) => {
    expect(source.file.toUpperCase()).toContain(quant);
  });

  // The README's table, so a change to the tiers or the list shows up here.
  it.each([
    ["8gb", "cpuOnly", "qwen3.5-4b", "qwen2.5-coder-1.5b"],
    ["8gb", "withGpu", "granite-4.2-8b", "qwen2.5-coder-7b"],
    ["16gb", "cpuOnly", "granite-4.2-8b", "qwen2.5-coder-7b"],
    ["16gb", "withGpu", "gemma-4-12b", "qwen2.5-coder-14b"],
    ["32gb", "cpuOnly", "gemma-4-12b", "qwen2.5-coder-14b"],
    ["32gb", "withGpu", "qwen3.8-27b", "qwen2.5-coder-14b"],
  ] as const)("%s %s gets %s and %s", (tierId, mode, chatId, codeId) => {
    const limit = TIERS.find((tier) => tier.id === tierId)![mode];
    expect(largestFit(models, "chat", limit)?.id).toBe(chatId);
    expect(largestFit(models, "code", limit)?.id).toBe(codeId);
  });
});

it("largestFit returns undefined when nothing is small enough", () => {
  expect(largestFit(models, "chat", { maxParamsB: 0.5, contextTokens: 4096 })).toBeUndefined();
});

it("downloadUrl points at the pinned commit", () => {
  expect(downloadUrl(chat)).toBe(
    `https://huggingface.co/${chat.source.repo}/resolve/${chat.source.revision}/${chat.source.file}`,
  );
});
