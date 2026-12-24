import { expect, it } from "vitest";
import { loadCatalogue } from "./catalogue.ts";
import { findMismatches, type HubInfo } from "./hub.ts";

const model = loadCatalogue()[0]!;
const file = {
  rfilename: model.source.file,
  size: model.sizeBytes,
  lfs: { sha256: model.sha256 },
};
const matching: HubInfo = {
  sha: model.source.revision,
  cardData: { license: "apache-2.0" },
  gguf: { context_length: model.contextTokens, total: model.paramsB * 1.1e9 }, // rounded names are fine
  siblings: [{ rfilename: "README.md", size: 10 }, file],
};

it("finds nothing wrong when the Hub agrees", () => {
  expect(findMismatches(model, matching)).toEqual([]);
});

it("reports every field that differs", () => {
  const problems = findMismatches(model, {
    ...matching,
    cardData: { license: "other" },
    siblings: [{ ...file, size: 1, lfs: { sha256: "0".repeat(64) } }],
  });
  expect(problems.map((problem) => problem.split(":")[0])).toEqual([
    "sizeBytes",
    "sha256",
    "licence",
  ]);
});

it("treats missing metadata as a mismatch, not a pass", () => {
  expect(findMismatches(model, { siblings: [{ rfilename: model.source.file }] })).toHaveLength(6);
});

it("catches a mistyped model size", () => {
  const problems = findMismatches({ ...model, paramsB: model.paramsB / 10 }, matching);
  expect(problems).toEqual([expect.stringMatching(/^paramsB/)]);
});

it("escapes control characters from the Hub", () => {
  const [problem] = findMismatches(model, { ...matching, cardData: { license: "\u001b[2K" } });
  expect(problem).not.toContain("\u001b");
});

it("reports a file that isn't there", () => {
  expect(findMismatches(model, {})).toEqual([`${model.source.file} is not in the repository`]);
});
