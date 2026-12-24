/**
 * `node src/verify-catalogue.ts`: check every entry against the Hugging Face Hub.
 * Needs internet, but reads only metadata: no model is downloaded.
 */
import { loadCatalogue, type Model } from "./catalogue.ts";
import { findMismatches, infoUrl, type HubInfo } from "./hub.ts";

async function check(model: Model): Promise<string[]> {
  try {
    const response = await fetch(infoUrl(model), { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return [`the Hub answered HTTP ${response.status}`];
    return findMismatches(model, (await response.json()) as HubInfo);
  } catch (error) {
    return [`request failed: ${String(error)}`];
  }
}

const models = loadCatalogue();
const results = await Promise.all(
  models.map(async (model) => ({ model, problems: await check(model) })),
);

for (const { model, problems } of results) {
  console.log(`${problems.length === 0 ? "ok  " : "FAIL"}  ${model.id}`);
  for (const problem of problems) console.log(`        ${problem}`);
}

// Setting exitCode, unlike process.exit(), lets pending output finish first.
if (results.some(({ problems }) => problems.length > 0)) process.exitCode = 1;
