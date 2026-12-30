(function () {
  function T(text, vars) {
    if (window.earwiseT) return window.earwiseT(text, vars);
    return text.replace("{n}", vars.n);
  }
  function label(n) {
    var lang = document.documentElement.getAttribute("data-lang") || "en";
    var locale = lang === "zh" ? "zh-Hans" : document.documentElement.lang || lang;
    var cat = n === 1 ? "one" : "other";
    try { cat = new Intl.PluralRules(locale).select(n); } catch (e) {}
    if (cat === "one") return T("{n} destination", { n: n });
    if (lang === "ru" && cat === "few") return T("{n} destinations (few)", { n: n });
    if (lang === "ru" && cat === "many") return T("{n} destinations (many)", { n: n });
    return T("{n} destinations", { n: n });
  }

  var regions = Array.prototype.slice.call(document.querySelectorAll("main.guides-index .region-block"));

  function isSoon(card) { return !!card.querySelector(".badge.soon"); }

  regions.forEach(function (region) {
    var grid = region.querySelector(".grid-cards");
    if (!grid) return;
    var cards = Array.prototype.slice.call(grid.querySelectorAll(".country-card"));
    var available = cards.filter(function (card) { return !isSoon(card); });
    var soon = cards.filter(isSoon);
    available.concat(soon).forEach(function (card, i) {
      if (grid.children[i] !== card) grid.insertBefore(card, grid.children[i] || null);
    });
  });

  /* Count visible tiles, including when a search filters the list. */
  var counts = regions.map(function (region) {
    var count = region.querySelector(".region-count");
    if (!count) {
      count = document.createElement("p");
      count.className = "region-count";
      var heading = region.querySelector("h2");
      heading.insertAdjacentElement("afterend", count);
    }
    return count;
  });
  function updateCounts() {
    regions.forEach(function (region, i) {
      var n = region.querySelectorAll(".country-card:not([hidden])").length;
      var text = label(n);
      if (counts[i].textContent !== text) counts[i].textContent = text;
    });
  }
  updateCounts();

  var input = document.getElementById("q");
  if (input) {
    input.addEventListener("input", updateCounts);
    input.addEventListener("search", updateCounts);
    window.addEventListener("pageshow", updateCounts);
  }
})();
