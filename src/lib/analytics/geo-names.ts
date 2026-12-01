// Country / state names and tile-map layouts for the Analytics sales map.
// Pure data, no DB access.

const COUNTRY_ALIASES: Record<string, string> = {
  "UNITED STATES": "US", "UNITED STATES OF AMERICA": "US", USA: "US", "U.S.": "US", "U.S.A.": "US",
  AUSTRALIA: "AU", "UNITED KINGDOM": "GB", UK: "GB", "GREAT BRITAIN": "GB", ENGLAND: "GB", SCOTLAND: "GB", WALES: "GB",
  CANADA: "CA", "NEW ZEALAND": "NZ", IRELAND: "IE", GERMANY: "DE",
};

export function normCountry(v: string | null | undefined): string | null {
  const t = v?.trim().toUpperCase();
  if (!t) return null;
  if (/^[A-Z]{2}$/.test(t)) return t === "UK" ? "GB" : t;
  return COUNTRY_ALIASES[t] ?? t.slice(0, 40);
}

export const COUNTRY_NAMES: Record<string, string> = {
  US: "United States", AU: "Australia", GB: "United Kingdom", CA: "Canada", NZ: "New Zealand", IE: "Ireland", DE: "Germany",
};

export const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  PR: "Puerto Rico",
};

export const AU_STATES: Record<string, string> = {
  NSW: "New South Wales", VIC: "Victoria", QLD: "Queensland", WA: "Western Australia", SA: "South Australia",
  TAS: "Tasmania", ACT: "Australian Capital Territory", NT: "Northern Territory",
};

export const GB_NATIONS: Record<string, string> = { ENG: "England", SCT: "Scotland", WLS: "Wales", NIR: "Northern Ireland" };

const STATE_SETS: Record<string, Record<string, string>> = { US: US_STATES, AU: AU_STATES, GB: GB_NATIONS };

/** State/region code for a country ("California" → "CA", "nsw" → "NSW"); unknown values kept as typed. */
export function normState(country: string | null, v: string | null | undefined): string | null {
  const t = v?.trim();
  if (!t) return null;
  const set = country ? STATE_SETS[country] : undefined;
  if (!set) return t.slice(0, 60);
  const up = t.toUpperCase().replace(/\./g, "");
  if (set[up]) return up;
  const byName = Object.entries(set).find(([, name]) => name.toUpperCase() === up);
  if (byName) return byName[0];
  if (country === "AU" && /^AU-/.test(up) && set[up.slice(3)]) return up.slice(3);
  if (country === "US" && /^US-/.test(up) && set[up.slice(3)]) return up.slice(3);
  return t.slice(0, 60);
}

export function stateName(country: string | null, code: string): string {
  return (country && STATE_SETS[country]?.[code]) ?? code;
}

export function normCity(v: string | null | undefined): string | null {
  const t = v?.trim().replace(/\s+/g, " ");
  if (!t) return null;
  return t
    .toLowerCase()
    .replace(/(^|[\s\-'])([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase())
    .slice(0, 80);
}

/** Tile-grid positions [row, col]: every state the same size, so small states stay visible. */
export const TILE_LAYOUTS: Record<string, { cols: number; rows: number; tiles: Record<string, [number, number]> }> = {
  US: {
    cols: 12,
    rows: 8,
    tiles: {
      AK: [0, 0], ME: [0, 11],
      WI: [1, 6], VT: [1, 10], NH: [1, 11],
      WA: [2, 1], ID: [2, 2], MT: [2, 3], ND: [2, 4], MN: [2, 5], IL: [2, 6], MI: [2, 7], NY: [2, 9], MA: [2, 10],
      OR: [3, 1], NV: [3, 2], WY: [3, 3], SD: [3, 4], IA: [3, 5], IN: [3, 6], OH: [3, 7], PA: [3, 8], NJ: [3, 9], CT: [3, 10], RI: [3, 11],
      CA: [4, 1], UT: [4, 2], CO: [4, 3], NE: [4, 4], MO: [4, 5], KY: [4, 6], WV: [4, 7], VA: [4, 8], MD: [4, 9], DE: [4, 10],
      AZ: [5, 2], NM: [5, 3], KS: [5, 4], AR: [5, 5], TN: [5, 6], NC: [5, 7], SC: [5, 8], DC: [5, 9],
      OK: [6, 4], LA: [6, 5], MS: [6, 6], AL: [6, 7], GA: [6, 8],
      HI: [7, 0], TX: [7, 4], FL: [7, 9],
    },
  },
  AU: {
    cols: 4,
    rows: 4,
    tiles: { NT: [0, 1], QLD: [0, 2], WA: [1, 0], SA: [1, 1], NSW: [1, 2], ACT: [1, 3], VIC: [2, 2], TAS: [3, 2] },
  },
  GB: {
    cols: 2,
    rows: 3,
    tiles: { SCT: [0, 1], NIR: [1, 0], ENG: [1, 1], WLS: [2, 0] },
  },
};
