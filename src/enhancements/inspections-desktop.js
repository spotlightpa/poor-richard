import { SORT_ICONS, SORT_LABELS } from "./inspections-mobile.js";
import { isDesktop, hasActiveFilters } from "../utils/inspections.js";

const FIT_LEVELS = [
  [],
  ["compact"],
  ["nocard"],
  ["nocard", "compact"],
  ["nocard", "compact", "nofaq"],
  ["nocard", "compact", "nofaq", "scroll"],
];

export function trackerHeader() {
  return {
    stuck: false,
    expandedH: 0,
    expandedW: 0,

    init() {
      const sentinel = this.$el.previousElementSibling;
      const io = new IntersectionObserver(
        ([entry]) => {
          this.stuck = !entry.isIntersecting;
          this.$nextTick(() => this.syncOffset());
        },
        { rootMargin: "-74px 0px 0px 0px" },
      );
      io.observe(sentinel);
      new ResizeObserver(() => this.syncOffset()).observe(this.$el);
    },

    measureExpanded() {
      this.$el.dataset.stuck = "false";
      const h = this.$el.offsetHeight;
      this.$el.dataset.stuck = "true";
      return h;
    },

    syncOffset() {
      const desktop = isDesktop();
      const h = this.$el.offsetHeight;
      const w = this.$el.offsetWidth;
      const spacer = this.$el.nextElementSibling;
      if (!this.stuck || !desktop) {
        this.expandedH = h;
        this.expandedW = w;
        spacer.style.height = "0px";
      } else {
        this.$el.dataset.pinnedH = h;
        if (w !== this.expandedW) {
          this.expandedH = this.measureExpanded();
          this.expandedW = w;
        }
        spacer.style.height = Math.max(0, (this.expandedH || h) - h) + "px";
      }
      document.documentElement.style.setProperty(
        "--tracker-bar-h",
        this.stuck && desktop ? h + "px" : "0px",
      );
    },
  };
}

export function inspectionsSidebar() {
  return {
    sortOpen: false,
    priorities: [
      { value: "", label: "All" },
      { value: "high", label: "High", color: "text-red-7" },
      { value: "moderate", label: "Moderate", color: "text-yellow" },
      { value: "low", label: "Low", color: "text-blue" },
      { value: "none", label: "No violations" },
    ],
    sortOptions: Object.entries(SORT_LABELS).map(([value, label]) => ({
      value,
      label,
      group: value.split("-")[0],
      icon: SORT_ICONS[value],
    })),

    init() {
      const el = this.$el;
      const overflows = () => {
        const kids = [...el.children].filter((c) => c.offsetParent !== null);
        const last = kids[kids.length - 1];
        if (!last) return false;
        const pad = parseFloat(getComputedStyle(el).paddingBottom) || 0;
        return (
          last.getBoundingClientRect().bottom + pad >
          el.getBoundingClientRect().bottom + 0.5
        );
      };
      const measure = () => {
        for (const level of FIT_LEVELS) {
          ["compact", "nocard", "nofaq", "scroll"].forEach((k) =>
            el.toggleAttribute("data-" + k, level.includes(k)),
          );
          if (!overflows()) break;
        }
      };
      new ResizeObserver(measure).observe(el);
      document.fonts?.ready.then(measure);
    },

    get hasFilters() {
      return hasActiveFilters(this.$store.inspections);
    },

    get sortLabel() {
      return (
        SORT_LABELS[this.$store.inspections.currentSort] ||
        SORT_LABELS["date-desc"]
      );
    },

    get sortIcon() {
      return (
        SORT_ICONS[this.$store.inspections.currentSort] ||
        SORT_ICONS["date-desc"]
      );
    },

    movePriority(group, step) {
      const radios = [...group.querySelectorAll("[role=radio]")];
      const i = radios.indexOf(document.activeElement);
      const next = radios[(i + step + radios.length) % radios.length];
      next.click();
      next.focus();
    },

    chooseSort(value) {
      this.$store.inspections.currentSort = value;
      this.sortOpen = false;
      this.$nextTick(() => this.$refs.sortButton?.focus());
    },
  };
}
