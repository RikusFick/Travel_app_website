/* Pass price lookup and coverage. Catalog is injected so Node tests can load JSON
   without Worker import attributes. The Worker wraps this with src/passes.json. */
const ID = /^[a-z0-9-]+$/;

export function createPassApi(catalog) {
  const data = catalog || {};

  function lookupPass(kind, id) {
    const key = String(id || "").trim();
    if (!ID.test(key)) return null;
    if (kind === "pass") {
      const row = data.countryPasses && data.countryPasses[key];
      const eur = row ? Number(row.EUR) : 0;
      if (!row || !(eur > 0)) return null;
      return { kind: "pass", id: key, title: key, eurPrice: eur, country: key };
    }
    if (kind === "region") {
      const row = data.regionPasses && data.regionPasses[key];
      const eur = row && row.price ? Number(row.price.EUR) : 0;
      if (!row || !(eur > 0)) return null;
      const name = (row.names && row.names.en) || key;
      return { kind: "region", id: key, title: name, eurPrice: eur, country: row.country || "" };
    }
    return null;
  }

  function guideCountry(guideId) {
    return (data.guideCountry && data.guideCountry[guideId]) || "";
  }

  function guideRegion(guideId) {
    return (data.guideRegion && data.guideRegion[guideId]) || "";
  }

  function guideCoveredBy(entitlements, guideId) {
    if (!guideId || !entitlements) return false;
    if (entitlements.guides && entitlements.guides[guideId]) return true;
    const country = guideCountry(guideId);
    if (country && entitlements.passes && entitlements.passes[country]) return true;
    const region = guideRegion(guideId);
    if (region && entitlements.regions && entitlements.regions[region]) return true;
    return false;
  }

  function passOwned(entitlements, kind, id) {
    if (!entitlements || !id) return false;
    if (kind === "pass") return !!(entitlements.passes && entitlements.passes[id]);
    if (kind === "region") {
      if (entitlements.regions && entitlements.regions[id]) return true;
      const row = data.regionPasses && data.regionPasses[id];
      const country = row && row.country;
      return !!(country && entitlements.passes && entitlements.passes[country]);
    }
    return false;
  }

  return { lookupPass, guideCountry, guideRegion, guideCoveredBy, passOwned };
}
