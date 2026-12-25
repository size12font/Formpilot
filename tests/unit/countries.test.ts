import { describe, expect, it } from "vitest";
import { countryCandidates, countryIso2, countryName } from "@/shared/countries";

describe("country semantics", () => {
  it.each([
    ["España", "ES"], ["ประเทศไทย", "TH"], ["日本", "JP"],
    ["Indonesia", "ID"], ["Việt Nam", "VN"], ["الإمارات العربية المتحدة", "AE"]
  ])("resolves localized country %s", (name, code) => {
    expect(countryIso2(name)).toBe(code);
  });

  it.each([
    ["  uk ", "GB"], ["Great Britain", "GB"], ["usa", "US"],
    ["United States of America", "US"], ["UAE", "AE"],
    ["Korea, Republic of", "KR"], ["Czech Republic", "CZ"]
  ])("accepts the same alias in the profile as on the page: %s", (alias, code) => {
    expect(countryIso2(alias)).toBe(code);
  });

  it("offers canonical and localized options for a profile alias", () => {
    expect(countryCandidates("USA", "de-DE")).toEqual(
      expect.arrayContaining(["USA", "US", "United States", "Vereinigte Staaten"])
    );
    expect(countryIso2("USA territory")).toBe("");
  });

  it("does not fabricate a code for unknown labels", () => {
    expect(countryIso2("Not a country")).toBe("");
    expect(countryCandidates("Not a country", "en")).toEqual(["Not a country"]);
  });

  it("uses Intl for names outside the compact reviewed dictionary", () => {
    expect(countryName("TH", "th")).toBe("ประเทศไทย");
    expect(countryIso2("Alemanha", "pt-PT")).toBe("DE");
  });

  it("tolerates invalid language attributes and inherited object properties", () => {
    for (const lang of ["constructor", "__proto__", "pt_PT"]) {
      expect(countryName("US", lang)).toBe("United States");
      expect(countryIso2("United States", lang)).toBe("US");
    }
  });
});
