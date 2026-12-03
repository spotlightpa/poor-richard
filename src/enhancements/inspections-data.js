import Alpine from "alpinejs/src/index.js";
import {
  ITEMS_PER_PAGE,
  normalizeString,
  cityKey,
  parseInspectionDate,
  escapeHTML,
  simplifyAddress,
  getRiskPriority,
  riskToColorAndBadge,
  generateInspectionCardId,
} from "../utils/inspections.js";
import { scrollToStickyTop, stickyOffset } from "../utils/sticky-scroll.js";
import {
  alertButtonContent,
  applyAlertStates,
  ALERT_STATE_CLASSES,
} from "../utils/quick-alerts.js";

function groupByFacility(rows) {
  const grouped = {};
  rows.forEach((row) => {
    const id = row.id || `${row.facility}|${row.address}`;
    if (!grouped[id]) grouped[id] = [];
    grouped[id].push(row);
  });
  Object.keys(grouped).forEach((id) => {
    grouped[id].sort(
      (a, b) =>
        parseInspectionDate(b.inspection_date) -
        parseInspectionDate(a.inspection_date),
    );
  });
  return grouped;
}

function buildFacilityIndex(groupedFacilities) {
  return Object.keys(groupedFacilities).map((id) => {
    const row = groupedFacilities[id][0];
    return {
      id,
      searchText: normalizeString(
        [
          row.facility || "",
          row.address || "",
          row.city || "",
          row.inspection_date || "",
        ].join(" "),
      ),
      city: cityKey(row.city || ""),
      dateMs: parseInspectionDate(row.inspection_date).getTime(),
      violationCount: totalViolations(row.risk_level),
      levels: getRiskLevels(row.risk_level),
      nameKey: (row.facility || "").toLowerCase(),
      nameGroup: /^\p{L}/u.test((row.facility || "").trim()) ? 0 : 1,
    };
  });
}

function getRiskLevels(riskLevel) {
  const levels = { high: false, moderate: false, low: false, any: false };
  String(riskLevel || "")
    .split(/[|,]/)
    .forEach((r) => {
      const v = r.trim().toLowerCase();
      if (!v) return;
      levels.any = true;
      if (v === "high risk") levels.high = true;
      else if (v === "moderate risk") levels.moderate = true;
      else if (v === "low risk") levels.low = true;
    });
  return levels;
}

function matchesPriority(entry, priority) {
  if (!priority) return true;
  const l = entry.levels || {};
  if (priority === "none") return !l.any;
  return !!l[priority];
}

export function buildCityList(allData) {
  const facilities = {};
  const labels = {};

  for (const row of allData) {
    const raw = row.city ? String(row.city).trim() : "";
    const key = cityKey(raw);
    if (!key) continue;
    if (!facilities[key]) {
      facilities[key] = new Set();
      labels[key] = {};
    }
    facilities[key].add(row.id || `${row.facility}|${row.address}`);
    labels[key][raw] = (labels[key][raw] || 0) + 1;
  }

  return Object.keys(facilities)
    .map((key) => {
      const spellings = labels[key];
      const label = Object.keys(spellings).sort(
        (a, b) => spellings[b] - spellings[a],
      )[0];
      return { value: label, text: label, count: facilities[key].size };
    })
    .sort((a, b) => b.count - a.count);
}

function sortFacilities(filteredIds, facilityIndexMap, currentSort) {
  const sorted = [...filteredIds];

  sorted.sort((a, b) => {
    const A = facilityIndexMap[a] || {};
    const B = facilityIndexMap[b] || {};

    switch (currentSort) {
      case "alpha-asc":
      case "alphabetical":
        return (
          A.nameGroup - B.nameGroup ||
          (A.nameKey || "").localeCompare(B.nameKey || "")
        );

      case "alpha-desc":
        return (
          A.nameGroup - B.nameGroup ||
          (B.nameKey || "").localeCompare(A.nameKey || "")
        );

      case "date-asc":
        return (A.dateMs || 0) - (B.dateMs || 0);

      case "count-desc":
        return (
          (B.violationCount || 0) - (A.violationCount || 0) ||
          (B.dateMs || 0) - (A.dateMs || 0)
        );

      case "count-asc":
        return (
          (A.violationCount || 0) - (B.violationCount || 0) ||
          (B.dateMs || 0) - (A.dateMs || 0)
        );

      default:
        return (B.dateMs || 0) - (A.dateMs || 0);
    }
  });

  return sorted;
}

function filterFacilities(
  facilityIndex,
  searchQuery,
  currentCity,
  currentPriority,
) {
  const needle = normalizeString(searchQuery);
  const tokens = needle ? needle.split(/\s+/).filter(Boolean) : [];
  const nCity = cityKey(currentCity);

  return facilityIndex.filter((entry) => {
    const searchMatch =
      tokens.length === 0 || tokens.every((t) => entry.searchText.includes(t));
    if (!searchMatch) return false;
    if (!matchesPriority(entry, currentPriority)) return false;
    if (!nCity) return true;
    return entry.city === nCity;
  });
}

function rowsToMarkers(rows, startIndex) {
  const groups = {};
  const groupOrder = [];

  rows.forEach((row, i) => {
    const lat = parseFloat(row.Latitude);
    const lon = parseFloat(row.Longitude);
    if (!lat || !lon || isNaN(lat) || isNaN(lon)) return;
    const key = `${lat.toFixed(6)},${lon.toFixed(6)}`;
    if (!groups[key]) {
      groups[key] = { lat, lon, rows: [], firstIndex: startIndex + i };
      groupOrder.push(key);
    }
    groups[key].rows.push({ row, index: startIndex + i });
  });

  return groupOrder.map((key) => {
    const group = groups[key];
    const maxPriority = group.rows.reduce(
      (max, entry) =>
        Math.max(max, getRiskPriority(entry.row.risk_level || "")),
      0,
    );
    const style = riskToColorAndBadge(maxPriority);
    const id = `inspection-${group.firstIndex}`;

    const facilitiesHTML = group.rows
      .map(({ row }) => tooltipFacilityHTML(row))
      .join('<div class="h-px bg-g-3"></div>');

    return {
      lon: group.lon,
      lat: group.lat,
      color: style.color,
      inspectionId: id,
      popupHTML: `<div class="inspection-tip min-w-[220px] max-w-[280px] border-t-[3px] border-black px-3.5 pt-2.5 pb-3 font-sans">${facilitiesHTML}</div>`,
    };
  });
}

function totalViolations(riskLevel) {
  const c = countRisks(riskLevel);
  return c.high + c.moderate + c.low + c.other;
}

export function countRisks(riskLevel) {
  const counts = { high: 0, moderate: 0, low: 0, other: 0 };
  if (riskLevel) {
    riskLevel.split(" | ").forEach((r) => {
      r = r.trim().toLowerCase();
      if (r === "high risk") counts.high++;
      else if (r === "moderate risk") counts.moderate++;
      else if (r === "low risk") counts.low++;
      else if (r === "na" || r === "") counts.other++;
    });
  }
  return counts;
}

const TIP_SEGMENTS = [
  { key: "high", color: "#D70000", cls: "text-red-7", label: "high" },
  { key: "moderate", color: "#FFCB03", cls: "text-yellow", label: "moderate" },
  { key: "low", color: "#009EDB", cls: "text-blue", label: "low" },
  { key: "other", color: "#6b7280", cls: "text-g-7", label: "other" },
];

function donutSVG(counts, total) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const segments = TIP_SEGMENTS.filter((seg) => counts[seg.key] > 0);
  const gap = segments.length > 1 ? 2 : 0;
  let offset = 0;
  const arcs = segments
    .map((seg) => {
      const len = (counts[seg.key] / total) * c;
      const dash = Math.max(len - gap, 0.5);
      const arc = `<circle cx="28" cy="28" r="${r}" fill="none" stroke="${seg.color}" stroke-width="8" stroke-dasharray="${dash} ${c - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 28 28)" />`;
      offset += len;
      return arc;
    })
    .join("");
  return `<svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" class="flex-shrink-0">${arcs}<text x="28" y="33" text-anchor="middle" font-family="Merriweather, Georgia, serif" font-weight="700" font-size="15" fill="#111">${total}</text></svg>`;
}

function tooltipFacilityHTML(row) {
  const counts = countRisks(row.risk_level);
  const total = counts.high + counts.moderate + counts.low + counts.other;
  const meta = [
    row.city,
    row.inspection_date && `Inspected ${row.inspection_date}`,
  ]
    .filter(Boolean)
    .map(escapeHTML)
    .join(" · ");
  const body =
    total === 0
      ? `<div class="mt-1.5 flex items-center gap-2 text-sm font-semibold text-g-9"><svg class="h-5 w-5 fill-current text-election-green" aria-hidden="true"><use href="#circle-check-svg" /></svg>No violations</div>`
      : `<div class="flex items-center gap-3.5">${donutSVG(counts, total)}<ul class="space-y-0.5 text-[13px] text-g-8">${TIP_SEGMENTS.filter(
          (seg) => counts[seg.key] > 0,
        )
          .map(
            (seg) =>
              `<li class="flex items-center gap-1.5"><svg class="h-2.5 w-2.5 flex-shrink-0 fill-current ${seg.cls}" aria-hidden="true"><use href="#diamond-svg" /></svg><span><b class="text-g-9">${counts[seg.key]}</b> ${seg.label}</span></li>`,
          )
          .join("")}</ul></div>`;
  return `<div class="inspection-tip-item py-3 first:pt-0 last:pb-0">
    <h3 class="font-serif text-base leading-snug font-bold text-black">${escapeHTML(row.facility || "Facility")}</h3>
    ${meta ? `<p class="mt-0.5 mb-2.5 text-[11.5px] font-semibold text-g-6">${meta}</p>` : `<div class="mb-2.5"></div>`}
    ${body}
  </div>`;
}

export function createInspectionCard(data, index, allInspections) {
  const facilityName = data.facility || "Facility";
  const address = data.address || "";
  const city = data.city || "";
  const inspectionDate = data.inspection_date || "";
  const uniqueId = `inspection-${index}`;
  allInspections = allInspections || [data];

  const addressLine = simplifyAddress(address) || city;
  const facilityKey = allInspections[0]?.id
    ? generateInspectionCardId(allInspections[0].id)
    : facilityName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
  const searchIndex = [facilityName, address, city, inspectionDate]
    .join(" ")
    .toLowerCase();

  const card = document.createElement("div");
  card.setAttribute("data-card", "inspection");
  card.setAttribute("data-index", searchIndex);
  card.setAttribute("data-date", inspectionDate);
  card.setAttribute("data-city", city);
  card.setAttribute("data-inspection-id", uniqueId);
  card.setAttribute("data-risk-level", data.risk_level || "");
  card.setAttribute("data-violation-comment", data.comment || "");
  card.setAttribute("data-spotlight-pa", data.spotlight_pa || "");
  card.setAttribute(
    "data-violation-description",
    data.violation_description || "",
  );
  card.setAttribute("data-ai-summary", data.ai_summary || "");
  card.setAttribute("data-all-inspections", JSON.stringify(allInspections));
  card.setAttribute("id", uniqueId);
  if (data.Latitude && data.Longitude) {
    card.setAttribute("data-lat", data.Latitude);
    card.setAttribute("data-lon", data.Longitude);
  }
  card.className =
    "w-full h-full flex flex-col space-y-3 bg-white p-8 shadow md:p-10";

  const addressRow = addressLine
    ? `<div class="flex items-start gap-1"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-4 w-4 fill-current text-g-7"><use href="#location-svg" /></svg></span><span data-field="address">${escapeHTML(addressLine)}</span></div>`
    : "";
  const dateRow = inspectionDate
    ? `<div class="flex items-start gap-1"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-4 w-4 fill-current text-g-7"><use href="#calendar-day-svg" /></svg></span><span>Last inspection: ${escapeHTML(inspectionDate)}</span></div>`
    : "";

  const riskCounts = countRisks(data.risk_level);

  const totalViolations =
    riskCounts.high + riskCounts.moderate + riskCounts.low + riskCounts.other;
  let violationBadges = "";
  if (totalViolations === 0) {
    violationBadges = `<li class="flex items-start gap-2"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-6 w-6 fill-current text-election-green"><use href="#circle-check-svg" /></svg></span><span class="text-base font-semibold">0 violations</span></li>`;
  } else {
    if (riskCounts.high > 0)
      violationBadges += `<li class="flex items-start gap-2"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-5 w-5 fill-current text-red-7"><use href="#diamond-svg" /></svg></span><span class="text-base font-semibold">${riskCounts.high} high priority violation${riskCounts.high !== 1 ? "s" : ""}</span></li>`;
    if (riskCounts.moderate > 0)
      violationBadges += `<li class="flex items-start gap-2"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-5 w-5 fill-current text-yellow"><use href="#diamond-svg" /></svg></span><span class="text-base font-semibold">${riskCounts.moderate} moderate priority violation${riskCounts.moderate !== 1 ? "s" : ""}</span></li>`;
    if (riskCounts.low > 0)
      violationBadges += `<li class="flex items-start gap-2"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-5 w-5 fill-current text-blue"><use href="#diamond-svg" /></svg></span><span class="text-base font-semibold">${riskCounts.low} low priority violation${riskCounts.low !== 1 ? "s" : ""}</span></li>`;
    if (riskCounts.other > 0)
      violationBadges += `<li class="flex items-start gap-2"><span class="flex h-[1lh] flex-shrink-0 items-center"><svg class="h-5 w-5 fill-current text-g-7"><use href="#diamond-svg" /></svg></span><span class="text-base font-semibold">${riskCounts.other} other violation${riskCounts.other !== 1 ? "s" : ""}</span></li>`;
  }

  card.innerHTML = `<div class="list-content">
    <div class="flex items-start justify-between gap-3">
      <h2 class="min-w-0 text-3xl font-bold break-words">${escapeHTML(facilityName)}</h2>
      <button
        type="button"
        class="mt-1 hidden md:inline-flex min-h-10 flex-shrink-0 items-center rounded-full border-2 border-transparent bg-blue-2/80 px-3 py-1.5 font-sans text-sm font-semibold text-blue-9 transition hover:bg-blue-2 ${ALERT_STATE_CLASSES} focus-visible:ring-2 focus-visible:ring-blue/30 focus-visible:outline-none"
        aria-label="Get alerts for ${escapeHTML(facilityName)}"
        data-action="card-alerts"
        data-alert-facility="${escapeHTML(facilityKey)}"
      >${alertButtonContent({ label: "Get alerts" })}</button>
    </div>
    <div class="mt-2 space-y-1 text-g-6">${addressRow}${dateRow}</div>
    <ul class="mt-4 space-y-2">${violationBadges}</ul>
    <div class="mt-6 flex gap-2">
      <button
        class="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg border-2 border-transparent bg-yellow-4 px-3 py-3 font-sans max-[359px]:gap-1 max-[359px]:px-2 max-[359px]:text-sm text-[15px] font-semibold whitespace-nowrap text-yellow-9 transition hover:bg-yellow-3"
        aria-label="Read more about this inspection"
        data-read-more="${uniqueId}"
      >
        <span>Read more</span>
        <svg class="h-[18px] w-[18px] flex-shrink-0 overflow-visible fill-yellow-9 stroke-yellow-9 stroke-[30] [stroke-linejoin:round]" aria-hidden="true"><use href="#chevron-right-svg" /></svg>
      </button>
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center justify-center rounded-lg border-2 border-transparent bg-blue-2/70 px-3 font-sans text-[15px] font-semibold whitespace-nowrap text-blue-9 transition hover:bg-blue-2 max-[359px]:px-2 max-[359px]:text-sm max-[379px]:[&_[data-alert-label=already]]:text-sm max-[379px]:[&_[data-alert-label=already]_svg]:hidden md:hidden ${ALERT_STATE_CLASSES} focus-visible:ring-2 focus-visible:ring-blue/30 focus-visible:outline-none"
        aria-label="Get alerts for ${escapeHTML(facilityName)}"
        data-action="card-alerts"
        data-alert-facility="${escapeHTML(facilityKey)}"
      >${alertButtonContent({ label: "Get alerts" })}</button>
    </div>
  </div>`;

  applyAlertStates(card);
  return card;
}

export default function inspectionsData() {
  return {
    rendering: false,
    initialRender: true,
    hashHandled: false,
    facilityIndex: [],
    facilityIndexMap: {},

    get store() {
      return Alpine.store("inspections");
    },

    init() {
      if (window._inspectionsDataPrimary) return;
      window._inspectionsDataPrimary = true;
      window.addEventListener("inspections-data-ready", (event) => {
        if (this.hashHandled) return;
        this.hashHandled = true;
        this.loadData(event.detail?.data || []);
      });

      window.addEventListener("marker-click", (event) => {
        const inspectionId = event.detail?.id;
        if (!inspectionId) return;
        const nodes = Array.from(
          document.querySelectorAll(`#${CSS.escape(inspectionId)}`),
        );
        const card = nodes.find((el) => el.offsetParent !== null) || nodes[0];
        if (!card) return;
        card.querySelector("[data-read-more]")?.click();
      });

      this.$watch("store.currentSort", (value) => {
        this.leaveDetailIfOpen();
        localStorage.setItem("inspections-sort", value);
        this.store.currentPage = 1;

        if (this._sortRenderFrame) cancelAnimationFrame(this._sortRenderFrame);
        this._sortRenderFrame = requestAnimationFrame(() => {
          this.resortAndRender();
        });
      });
      this.$watch("store.searchQuery", () => {
        this.leaveDetailIfOpen();
        this.performSearch();
      });

      this.$watch("store.currentCity", () => {
        this.leaveDetailIfOpen();
        this.performSearch();
      });

      this.$watch("store.currentPriority", () => {
        this.leaveDetailIfOpen();
        this.performSearch();
      });

      window.addEventListener("inspections-refresh-search-ui", () =>
        this.updateSearchUI(),
      );

      this.$watch("store.currentPage", () => {
        if (document.querySelector(".detail-content")) return;
        this.renderPage();
        this.renderPaginationControls();
      });
    },

    loadData(allData) {
      this.store.allData = allData;
      window.__inspectionsAllData = allData;

      this.store.groupedFacilities = groupByFacility(allData);
      this.facilityIndex = buildFacilityIndex(this.store.groupedFacilities);
      this.facilityIndexMap = Object.fromEntries(
        this.facilityIndex.map((e) => [e.id, e]),
      );

      this.store.filteredData = this.facilityIndex.map((e) => e.id);
      this.store.cities = buildCityList(allData);
      window.__inspectionsCities = this.store.cities;

      window.dispatchEvent(
        new CustomEvent("inspections-cities-ready", {
          detail: { cities: this.store.cities },
        }),
      );

      this.store.currentPage = 1;
      this.rendering = false;
      this.store.markers = [];

      this.updateTotalPages();

      window.addEventListener("mobile-view-changed", (e) => {
        if (e.detail?.view === "map") this.syncMarkers();
      });

      window.addEventListener("map:ready", () => {
        this.syncMarkers();
      });

      window.addEventListener("inspections-render-pagination", () => {
        this.renderPaginationControls();
      });

      const hash = window.location.hash.slice(1);
      const qParam =
        new URLSearchParams(window.location.search).get("facility") || "";
      const target = generateInspectionCardId(hash || qParam);
      if (target) {
        queueMicrotask(() => {
          const foundPage = this.findPageForHash(target);
          if (foundPage > 0) this.store.currentPage = foundPage;
          const onRendered = () => {
            window.removeEventListener("inspections-page-rendered", onRendered);
            this.handleHashOnMobile(target);
          };
          window.addEventListener("inspections-page-rendered", onRendered);
          this.resortAndRender();
        });
        return;
      }

      this.resortAndRender();
    },

    updateTotalPages() {
      this.store.totalPages = Math.max(
        1,
        Math.ceil(this.store.filteredData.length / ITEMS_PER_PAGE),
      );
    },

    updateSearchUI() {
      const banners = document.querySelectorAll("[data-results-banner]");
      const noResults = document.querySelectorAll("[data-no-results]");

      const hasAppliedSearch =
        !!(this.store.searchQuery && this.store.searchQuery.trim()) ||
        !!(this.store.currentCity && this.store.currentCity.trim()) ||
        !!this.store.currentPriority ||
        !!(this.store.currentSort && this.store.currentSort !== "date-desc");

      const hasResults = this.store.filteredData.length > 0;
      const detailOpen = !!document.querySelector(".detail-content");

      banners.forEach((el) =>
        el.classList.toggle("hidden", !hasAppliedSearch || detailOpen),
      );
      noResults.forEach((el) =>
        el.classList.toggle("hidden", !hasAppliedSearch || hasResults),
      );
    },

    leaveDetailIfOpen() {
      if (document.querySelector(".detail-content")) {
        window.dispatchEvent(new CustomEvent("inspections-back-to-results"));
      }
    },

    resortAndRender() {
      this.store.sortedFilteredData = sortFacilities(
        Alpine.raw(this.store.filteredData),
        Alpine.raw(this.facilityIndexMap),
        this.store.currentSort,
      );
      this.renderPage();
      this.renderPaginationControls();
      this.updateSearchUI();
    },

    performSearch() {
      if (this._searchTimer) clearTimeout(this._searchTimer);
      this._searchTimer = setTimeout(() => {
        if (this._searchRenderFrame)
          cancelAnimationFrame(this._searchRenderFrame);
        this._searchRenderFrame = requestAnimationFrame(() => {
          const matched = filterFacilities(
            Alpine.raw(this.facilityIndex),
            this.store.searchQuery,
            this.store.currentCity,
            this.store.currentPriority,
          );
          const newFilteredData = matched.map((e) => e.id);

          const sameLength =
            newFilteredData.length ===
            Alpine.raw(this.store.filteredData).length;
          const unchanged =
            sameLength &&
            newFilteredData.every(
              (id, i) => id === Alpine.raw(this.store.filteredData)[i],
            );

          if (unchanged) {
            this.updateSearchUI();
            return;
          }

          this.store.filteredData = newFilteredData;
          this.store.currentPage = 1;
          this.store.markers = [];
          this.updateTotalPages();
          this.resortAndRender();
        });
      }, 50);
    },
    renderPage() {
      if (document.querySelector(".detail-content")) return;
      if (this.rendering) return;
      this.rendering = true;

      const start = (this.store.currentPage - 1) * ITEMS_PER_PAGE;
      const end = Math.min(
        start + ITEMS_PER_PAGE,
        this.store.sortedFilteredData.length,
      );
      const pageIds = this.store.sortedFilteredData.slice(start, end);
      const grouped = Alpine.raw(this.store.groupedFacilities);
      const pageGroups = pageIds.map((id) => grouped[id]);

      this.clearMounts();

      if (pageGroups.length === 0) {
        this.store.markers = [];
        this.syncMarkers();
        this.rendering = false;
        this.updateSearchUI();
        return;
      }

      this.appendCards(pageGroups, start);

      const flatRows = pageGroups.map((g) => g[0]);
      this.store.markers = rowsToMarkers(flatRows, start);
      this.syncMarkers();
      window.dispatchEvent(new CustomEvent("inspections-page-rendered"));

      if (!this.initialRender) {
        this.updateSearchUI();
        const mounts = document.querySelectorAll(".inspections-mount");
        const scrollTarget = Array.from(mounts).find(
          (m) => m.offsetParent !== null,
        );
        if (scrollTarget) {
          const banner = Array.from(
            document.querySelectorAll(
              "[data-results-banner], [data-mobile-results]",
            ),
          ).find((b) => b.offsetParent !== null);
          const target = banner || scrollTarget;
          const top = target.getBoundingClientRect().top;
          const inView =
            window.innerWidth < 850 &&
            top >= stickyOffset() - 1 &&
            top < window.innerHeight * 0.6;
          if (!inView) scrollToStickyTop(target, { smooth: true });
        }
      }
      this.initialRender = false;
      this.rendering = false;
      setTimeout(() => {
        if (!document.querySelector(".detail-content")) this.syncMarkers();
      }, 100);
    },

    appendCards(groupedInspections, startIndex) {
      const mounts = this.getMountPoints();
      mounts.forEach((mount) => {
        groupedInspections.forEach((inspections, i) => {
          const sorted = [...inspections].sort(
            (a, b) =>
              parseInspectionDate(b.inspection_date) -
              parseInspectionDate(a.inspection_date),
          );
          mount.appendChild(
            createInspectionCard(sorted[0], startIndex + i, sorted),
          );
        });
      });
    },

    getMountPoints() {
      return Array.from(document.querySelectorAll(".inspections-mount"));
    },

    clearMounts() {
      this.getMountPoints().forEach((m) => (m.innerHTML = ""));
    },

    syncMarkers() {
      window.__inspectionsMarkers = this.store.markers;
      window.dispatchEvent(
        new CustomEvent("update-map-markers", {
          detail: { markers: this.store.markers },
        }),
      );
    },

    renderPaginationControls() {
      document
        .querySelectorAll(".pagination-controls")
        .forEach((el) => el.remove());

      if (document.querySelector(".detail-content")) return;

      if (this.store.filteredData.length === 0 || this.store.totalPages <= 1)
        return;

      const controls = document.createElement("div");
      controls.className =
        "pagination-controls flex items-center justify-center gap-2 bg-white px-4 py-6 shadow mt-3";

      const currentPage = this.store.currentPage;
      const totalPages = this.store.totalPages;

      controls.innerHTML = `
        <button class="pagination-btn pagination-prev flex h-12 w-12 sm:h-10 sm:w-10 items-center justify-center rounded-full border-2 border-g-4 bg-white text-g-7 transition-all duration-200 hover:border-g-6 hover:bg-g-2 disabled:cursor-not-allowed disabled:opacity-40 flex-shrink-0" ${currentPage === 1 ? "disabled" : ""} aria-label="Previous page">
          <svg class="h-5 w-5 fill-current" viewBox="0 0 24 24"><path d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>
        </button>
        <div class="pagination-numbers hidden sm:flex flex-1 items-center justify-evenly gap-2 md:gap-3 lg:gap-4 px-2 md:px-6 lg:px-8"></div>
        <div class="flex sm:hidden flex-1 items-center justify-center gap-2 text-sm font-sans font-semibold text-g-7">
          <span>Page ${currentPage.toLocaleString()} of ${totalPages.toLocaleString()}</span>
        </div>
        <button class="pagination-btn pagination-next flex h-12 w-12 sm:h-10 sm:w-10 items-center justify-center rounded-full border-2 border-g-4 bg-white text-g-7 transition-all duration-200 hover:border-g-6 hover:bg-g-2 disabled:cursor-not-allowed disabled:opacity-40 flex-shrink-0" ${currentPage === totalPages ? "disabled" : ""} aria-label="Next page">
          <svg class="h-5 w-5 fill-current" viewBox="0 0 24 24"><path d="M8.59 16.59L10 18l6-6-6-6-1.41 1.41L13.17 12z"/></svg>
        </button>`;

      const numbersContainer = controls.querySelector(".pagination-numbers");
      this.getPageNumbers(currentPage, totalPages).forEach((pageNum) => {
        if (pageNum === "...") {
          const ellipsis = document.createElement("span");
          ellipsis.className = "px-2 text-g-5";
          ellipsis.textContent = "...";
          numbersContainer.appendChild(ellipsis);
        } else {
          const btn = document.createElement("button");
          btn.className =
            pageNum === currentPage
              ? "flex h-10 min-w-10 items-center justify-center rounded-full bg-g-9 px-4 font-sans text-sm font-bold text-white transition-all duration-200"
              : "flex h-10 min-w-10 items-center justify-center rounded-full px-4 font-sans text-sm font-medium text-g-7 transition-all duration-200 hover:bg-g-2";
          btn.textContent = pageNum.toLocaleString();
          btn.setAttribute("aria-label", `Page ${pageNum.toLocaleString()}`);
          if (pageNum === currentPage) btn.setAttribute("aria-current", "page");
          btn.addEventListener("click", () => {
            this.store.currentPage = pageNum;
          });
          numbersContainer.appendChild(btn);
        }
      });

      controls
        .querySelector(".pagination-prev")
        .addEventListener("click", () => {
          if (this.store.currentPage > 1) this.store.currentPage--;
        });
      controls
        .querySelector(".pagination-next")
        .addEventListener("click", () => {
          if (this.store.currentPage < this.store.totalPages)
            this.store.currentPage++;
        });

      this.getMountPoints().forEach((mount) => {
        const clone = controls.cloneNode(true);
        clone
          .querySelector(".pagination-prev")
          .addEventListener("click", () => {
            if (this.store.currentPage > 1) this.store.currentPage--;
          });
        clone
          .querySelector(".pagination-next")
          .addEventListener("click", () => {
            if (this.store.currentPage < this.store.totalPages)
              this.store.currentPage++;
          });
        clone
          .querySelectorAll(".pagination-numbers button")
          .forEach((btn, idx) => {
            const pageNums = this.getPageNumbers(
              currentPage,
              totalPages,
            ).filter((p) => p !== "...");
            const pageNum = pageNums[idx];
            if (pageNum)
              btn.addEventListener("click", () => {
                this.store.currentPage = pageNum;
              });
          });
        mount.parentNode.insertBefore(clone, mount.nextSibling);
      });
    },

    getPageNumbers(current, total) {
      const pages = [];
      if (total <= 7) {
        for (let i = 1; i <= total; i++) pages.push(i);
      } else {
        pages.push(1);
        let start = Math.max(2, current - 1);
        let end = Math.min(total - 1, current + 1);
        if (current <= 3) {
          start = 2;
          end = 4;
        }
        if (current >= total - 2) {
          start = total - 3;
          end = total - 1;
        }
        if (start > 3) pages.push("...");
        else for (let j = 2; j < start; j++) pages.push(j);
        for (let j = start; j <= end; j++) pages.push(j);
        if (end < total - 2) pages.push("...");
        else for (let j = end + 1; j < total; j++) pages.push(j);
        pages.push(total);
      }
      return pages;
    },

    findPageForHash(hash) {
      const store = this.store;
      const ordered = sortFacilities(
        Alpine.raw(store.filteredData),
        Alpine.raw(this.facilityIndexMap),
        store.currentSort,
      );
      for (let i = 0; i < ordered.length; i++) {
        const inspections = store.groupedFacilities[ordered[i]];
        if (inspections?.[0]) {
          const cardId = generateInspectionCardId(
            (inspections[0].id || "").trim(),
          );
          if (cardId === hash) return Math.floor(i / ITEMS_PER_PAGE) + 1;
        }
      }
      return -1;
    },

    handleHashOnMobile(hash) {
      if (window.innerWidth >= 850) return;
      const mobileMounts = Array.from(
        document.querySelectorAll(".inspections-mount"),
      ).filter(
        (m) => m.classList.contains("space-y-3") && m.offsetParent !== null,
      );
      if (!mobileMounts.length) return;

      const cards = mobileMounts[0].querySelectorAll(
        '[data-card="inspection"]',
      );
      for (const card of cards) {
        const first =
          JSON.parse(card.getAttribute("data-all-inspections") || "[]")[0] ||
          {};
        if (first.id && generateInspectionCardId(first.id) === hash) {
          card.querySelector("[data-read-more]")?.click();
          setTimeout(
            () => window.scrollTo({ top: 0, behavior: "smooth" }),
            200,
          );
          break;
        }
      }
    },
  };
}
