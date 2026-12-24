/* Server-side pass catalog: prices and which guides a country or region pass covers.
   Never trust a price or coverage list from the browser. */
import passes from "./passes.json";
import { createPassApi } from "./passes-logic.js";

const api = createPassApi(passes);

export const lookupPass = api.lookupPass;
export const guideCountry = api.guideCountry;
export const guideRegion = api.guideRegion;
export const guideCoveredBy = api.guideCoveredBy;
export const passOwned = api.passOwned;
export function passCatalog() {
  return passes;
}
export { createPassApi };
