import Alpine from "alpinejs/src/index.js";
import {
  cityOptionsFromList,
  filterDropdownOptions,
  normalizeString,
} from "../utils/inspections.js";

const CITY_OPTION_LIMIT = 20;

export function inspectionCityFilter() {
  return {
    open: false,
    query: "",
    optionsAll: [],
    optionsShown: [],

    get store() {
      return Alpine.store("inspections");
    },

    get selectedValue() {
      return this.store.currentCity || "";
    },

    get selectedText() {
      if (!this.selectedValue) return "";

      const selected = this.optionsAll.find((opt) => {
        return (
          normalizeString(opt.value) === normalizeString(this.selectedValue) ||
          normalizeString(opt.text) === normalizeString(this.selectedValue)
        );
      });

      return selected ? selected.text : this.selectedValue;
    },

    init() {
      this.refreshOptions(this.store.cities);

      window.addEventListener("inspections-cities-ready", (e) => {
        this.refreshOptions(e.detail?.cities || []);
      });

      this.$watch("$store.inspections.currentCity", () => {
        if (!this.open) this.query = "";
      });
    },

    refreshOptions(list) {
      this.optionsAll = cityOptionsFromList(list);
      this.syncShown();
    },

    syncShown() {
      this.optionsShown = filterDropdownOptions(
        this.optionsAll,
        this.query,
        CITY_OPTION_LIMIT,
      );
    },

    choose(value) {
      this.store.currentCity = (value || "").trim();
      this.open = false;
      this.query = "";
      this.syncShown();
      this.$nextTick(() => this.$refs.cityClear?.focus());
    },

    clear() {
      this.store.currentCity = "";
      this.open = false;
      this.query = "";
      this.syncShown();
      this.$nextTick(() => this.$refs.cityInput?.focus());
    },
  };
}
