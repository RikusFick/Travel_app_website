/* Which guides a signed-in account can play: a single purchase, a country pass,
   or a region pass. Catalog membership comes from /data/passes.json. */
(function (root) {
  function ownedMap(map, id) {
    return !!(map && id && map[id]);
  }

  function guideCoveredBy(entitlements, catalog, guideId) {
    if (!guideId || !entitlements) return false;
    if (ownedMap(entitlements.guides, guideId)) return true;
    if (!catalog) return false;
    var country = catalog.guideCountry && catalog.guideCountry[guideId];
    if (country && ownedMap(entitlements.passes, country)) return true;
    var region = catalog.guideRegion && catalog.guideRegion[guideId];
    if (region && ownedMap(entitlements.regions, region)) return true;
    return false;
  }

  function passOwned(entitlements, catalog, kind, id) {
    if (!entitlements || !id) return false;
    if (kind === "pass") return ownedMap(entitlements.passes, id);
    if (kind === "region") {
      if (ownedMap(entitlements.regions, id)) return true;
      var row = catalog && catalog.regionPasses && catalog.regionPasses[id];
      var country = row && row.country;
      return !!(country && ownedMap(entitlements.passes, country));
    }
    return false;
  }

  function coveredGuideIds(entitlements, catalog) {
    var ids = {};
    Object.keys((entitlements && entitlements.guides) || {}).forEach(function (id) { ids[id] = true; });
    if (!catalog) return Object.keys(ids);
    Object.keys(catalog.guideCountry || {}).forEach(function (id) {
      if (guideCoveredBy(entitlements, catalog, id)) ids[id] = true;
    });
    return Object.keys(ids);
  }

  var api = {
    guideCoveredBy: guideCoveredBy,
    passOwned: passOwned,
    coveredGuideIds: coveredGuideIds
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.earwisePassCoverage = api;
})(typeof window !== "undefined" ? window : globalThis);
