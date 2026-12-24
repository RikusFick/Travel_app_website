import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const coverage = require("../js/pass-coverage.js");
const catalog = require("../data/passes.json");

test("coverage treats a country pass as ownership of its guides", () => {
  const ents = { guides: {}, passes: { italy: { id: "italy" } }, regions: {} };
  const italian = Object.keys(catalog.guideCountry).find((id) => catalog.guideCountry[id] === "italy");
  assert.ok(italian);
  assert.equal(coverage.guideCoveredBy(ents, catalog, italian), true);
});

test("coverage does not unlock a guide from another country", () => {
  const ents = { guides: {}, passes: { italy: { id: "italy" } }, regions: {} };
  assert.equal(coverage.guideCoveredBy(ents, catalog, "louvre"), false);
});
