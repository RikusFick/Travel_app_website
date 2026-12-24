import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createPassApi } from "../src/passes-logic.js";

const require = createRequire(import.meta.url);
const coverage = require("../../../js/pass-coverage.js");
const catalog = require("../../../data/passes.json");
const workerCatalog = require("../src/passes.json");
const api = createPassApi(workerCatalog);

test("Worker pass catalog matches the website catalog prices", () => {
  assert.equal(workerCatalog.countryPasses.france.EUR, catalog.countryPasses.france.EUR);
  assert.equal(workerCatalog.regionPasses.paris.price.EUR, catalog.regionPasses.paris.price.EUR);
});

test("country pass price comes from the catalog EUR amount", () => {
  const row = api.lookupPass("pass", "france");
  assert.ok(row);
  assert.equal(row.kind, "pass");
  assert.equal(row.id, "france");
  assert.equal(row.eurPrice, catalog.countryPasses.france.EUR);
  assert.equal(row.eurPrice, 29);
});

test("region pass price comes from the catalog EUR amount", () => {
  const row = api.lookupPass("region", "paris");
  assert.ok(row);
  assert.equal(row.kind, "region");
  assert.equal(row.eurPrice, catalog.regionPasses.paris.price.EUR);
  assert.ok(row.eurPrice > 0);
});

test("unknown or malformed pass ids are rejected", () => {
  assert.equal(api.lookupPass("pass", "narnia"), null);
  assert.equal(api.lookupPass("region", "narnia"), null);
  assert.equal(api.lookupPass("pass", "France"), null);
  assert.equal(api.lookupPass("guide", "france"), null);
  assert.equal(api.lookupPass("pass", ""), null);
});

test("lookup ignores any client price and uses EUR from the catalog", () => {
  const row = api.lookupPass("pass", "france");
  assert.notEqual(row.eurPrice, 1);
  assert.equal(row.eurPrice, 29);
  assert.equal(row.sourceCurrency, undefined);
});

test("a single guide purchase covers only that guide", () => {
  const ents = { guides: { louvre: { guideId: "louvre" } }, passes: {}, regions: {} };
  assert.equal(api.guideCoveredBy(ents, "louvre"), true);
  assert.equal(api.guideCoveredBy(ents, "versailles"), false);
  assert.equal(coverage.guideCoveredBy(ents, catalog, "louvre"), true);
  assert.equal(coverage.guideCoveredBy(ents, catalog, "versailles"), false);
});

test("a country pass covers every paid guide in that country", () => {
  const ents = { guides: {}, passes: { france: { id: "france" } }, regions: {} };
  assert.equal(catalog.guideCountry.louvre, "france");
  assert.equal(api.guideCoveredBy(ents, "louvre"), true);
  assert.equal(api.guideCoveredBy(ents, "versailles"), true);
  assert.equal(api.guideCoveredBy(ents, "colosseum"), false);
  assert.equal(coverage.guideCoveredBy(ents, catalog, "louvre"), true);
  assert.equal(coverage.passOwned(ents, catalog, "pass", "france"), true);
  assert.equal(coverage.passOwned(ents, catalog, "region", "paris"), true);
});

test("a region pass covers guides in that region only", () => {
  const ents = { guides: {}, passes: {}, regions: { paris: { id: "paris" } } };
  assert.equal(catalog.guideRegion.louvre, "paris");
  assert.equal(api.guideCoveredBy(ents, "louvre"), true);
  const outside = Object.keys(catalog.guideCountry).find(function (id) {
    return catalog.guideCountry[id] === "france" && catalog.guideRegion[id] !== "paris";
  });
  assert.ok(outside);
  assert.equal(api.guideCoveredBy(ents, outside), false);
  assert.equal(api.passOwned(ents, "region", "paris"), true);
  assert.equal(api.passOwned(ents, "pass", "france"), false);
  assert.equal(coverage.guideCoveredBy(ents, catalog, "louvre"), true);
  assert.equal(coverage.guideCoveredBy(ents, catalog, outside), false);
});

test("an app-bought pass uses the same entitlement fields", () => {
  const ents = {
    guides: {},
    passes: { france: { id: "france", source: "apple", reference: "1000" } },
    regions: {}
  };
  assert.equal(api.guideCoveredBy(ents, "louvre"), true);
  assert.equal(coverage.guideCoveredBy(ents, catalog, "louvre"), true);
});
