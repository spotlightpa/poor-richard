export const ITEMS_PER_PAGE = 10;
export const DESKTOP_QUERY = "(min-width: 850px)";

export function hasActiveFilters(store) {
  return !!(
    (store.searchQuery || "").trim() ||
    (store.currentCity || "").trim() ||
    store.currentPriority ||
    (store.currentSort && store.currentSort !== "date-desc")
  );
}

export async function reverseGeocode(lat, lon) {
  const res = await fetch(
    `https://viz-sample-ballot-2024.data.spotlightpa.org/api/geolocate?latlng=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`,
  );
  if (!res.ok) throw new Error("Reverse geocode failed");
  const data = await res.json();
  if (data.status !== "OK" || !data.results?.length)
    throw new Error("No results");
  const components = data.results[0].address_components || [];
  const find = (...types) =>
    components.find((c) => types.some((t) => c.types.includes(t)));
  return {
    city:
      (find("locality") || find("sublocality", "administrative_area_level_3"))
        ?.long_name || "",
    zip: find("postal_code")?.short_name || "",
    state: find("administrative_area_level_1")?.short_name || "",
  };
}

const RECENT_KEY = "inspections-recent";
const RECENT_LIMIT = 5;

export function saveSort(value) {
  try {
    localStorage.setItem("inspections-sort", value);
  } catch {
    return;
  }
}

export function recentSearches() {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.slice(0, RECENT_LIMIT) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(type, label) {
  const text = (label || "").trim();
  if (!text) return recentSearches();
  const list = [
    { type, label: text },
    ...recentSearches().filter(
      (r) => r.label.toLowerCase() !== text.toLowerCase(),
    ),
  ].slice(0, RECENT_LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    return list;
  }
  return list;
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    return [];
  }
  return [];
}

export function isDesktop() {
  return window.matchMedia(DESKTOP_QUERY).matches;
}

const HTML_ESCAPE_LOOKUP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHTML(str) {
  if (str == null) return "";
  return String(str).replace(/[&<>"']/g, (char) => HTML_ESCAPE_LOOKUP[char]);
}

export function normalizeString(str) {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const CITY_WORDS = { st: "saint", mt: "mount", ft: "fort", twp: "township" };

export function cityKey(str) {
  return normalizeString(str)
    .split(" ")
    .map((w) => CITY_WORDS[w] || w)
    .join("");
}

export function levenshtein(a, b) {
  a = normalizeString(a);
  b = normalizeString(b);

  if (!a && !b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;

  const m = a.length;
  const n = b.length;
  const dp = new Array(n + 1);

  for (let j = 0; j <= n; j++) dp[j] = j;

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;

    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }

  return dp[n];
}

export function parseInspectionDate(str) {
  if (!str) return new Date(0);

  const s = String(str)
    .replace(/Jan\./g, "January")
    .replace(/Feb\./g, "February")
    .replace(/Aug\./g, "August")
    .replace(/Sept\./g, "September")
    .replace(/Oct\./g, "October")
    .replace(/Nov\./g, "November")
    .replace(/Dec\./g, "December");

  const d = new Date(s);
  return isNaN(d.getTime()) ? new Date(0) : d;
}

export function simplifyAddress(fullAddress) {
  try {
    const parts = String(fullAddress || "").split(",");
    if (parts.length >= 3) return parts.slice(0, 2).join(",").trim();
    if (parts.length === 2) return parts[0].trim();
    return String(fullAddress || "").trim();
  } catch {
    return String(fullAddress || "").trim();
  }
}

export function getRiskPriority(riskLevels) {
  const risks = (riskLevels || "")
    .split(" | ")
    .map((s) => s.trim().toLowerCase());

  if (risks.some((r) => r === "high risk")) return 3;
  if (risks.some((r) => r === "moderate risk")) return 2;
  if (risks.some((r) => r === "low risk")) return 1;
  return 0;
}

export function riskToColorAndBadge(priority) {
  if (priority === 3) {
    return { color: "#D70000", badgeText: "High Priority Violation" };
  }
  if (priority === 2) {
    return { color: "#FFCB03", badgeText: "Moderate Priority Violation" };
  }
  if (priority === 1) {
    return { color: "#009EDB", badgeText: "Low Priority Violation" };
  }
  return { color: "#1b998b", badgeText: "No Violations" };
}

export function generateInspectionCardId(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function generateFacilitySlug(facility, address) {
  const combined = [facility, address].filter(Boolean).join(" ");
  return generateInspectionCardId(combined);
}

export function cityOptionsFromList(list = []) {
  return list
    .map((item) => {
      if (typeof item === "string") {
        return { value: item, text: item };
      }

      return {
        value: item?.value || item?.text || "",
        text: item?.text || item?.value || "",
      };
    })
    .filter((item) => item.text);
}

export function filterDropdownOptions(options, query, limit = 20) {
  const q = normalizeString(query);

  if (!q) {
    return options.slice(0, limit);
  }

  const exactMatches = [];
  const partialMatches = [];

  for (const opt of options) {
    const normalized = normalizeString(opt.text);

    if (normalized === q) {
      exactMatches.push(opt);
    } else if (normalized.includes(q)) {
      partialMatches.push(opt);
    }
  }

  const hits = exactMatches.concat(partialMatches);

  if (hits.length > 0) {
    return hits.slice(0, limit);
  }

  if (q.length < 3) {
    return [];
  }

  const fuzzyMatches = [];

  for (const opt of options) {
    const normalized = normalizeString(opt.text);
    if (!normalized) continue;
    if (normalized.charAt(0) !== q.charAt(0)) continue;
    if (Math.abs(normalized.length - q.length) > 3) continue;

    if (levenshtein(normalized, q) <= 2) {
      fuzzyMatches.push(opt);
      if (fuzzyMatches.length >= limit) break;
    }
  }

  return fuzzyMatches;
}

// iOS Safari ignores overflow: hidden on <html> for touch scrolling, so pin
// <body> in place while the search sheet is open and restore the position.
const LOCK_PROPS = ["position", "top", "left", "right"];
let lockedScrollY = null;

export function lockPageScroll() {
  if (lockedScrollY !== null) return;
  lockedScrollY = window.scrollY;
  const s = document.body.style;
  s.position = "fixed";
  s.top = `-${lockedScrollY}px`;
  s.left = "0";
  s.right = "0";
}

export function unlockPageScroll() {
  if (lockedScrollY === null) return;
  for (const prop of LOCK_PROPS) document.body.style.removeProperty(prop);
  window.scrollTo({ top: lockedScrollY, behavior: "instant" });
  lockedScrollY = null;
}
