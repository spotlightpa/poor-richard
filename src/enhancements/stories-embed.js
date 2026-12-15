import fetchJSON from "../utils/fetch-json.js";

const maxStories = 3;

export default function storiesEmbed() {
  return {
    params: new URLSearchParams(window.location.search),
    stories: [],

    get eyebrow() {
      return this.params.get("eyebrow") || "More from Spotlight PA";
    },

    async init() {
      let isPicked = this.params.get("mode") === "picked";
      try {
        this.stories = isPicked
          ? await this.pickedStories()
          : await this.latestStories();
      } catch {
        this.stories = [];
      }
    },

    async latestStories() {
      let topic = (this.params.get("topic") || "").trim().toLowerCase();
      let data = await fetchJSON(this.$refs.feed.href);
      return data.items
        .filter((item) => !topic || (item.kicker ?? "").toLowerCase() === topic)
        .slice(0, maxStories)
        .map((item) => ({ url: item.url, title: item.title }));
    },

    async pickedStories() {
      let urls = ["url1", "url2", "url3"]
        .map((name) => this.params.get(name))
        .filter(Boolean);
      let stories = await Promise.all(urls.map(fetchStory));
      return stories.filter(Boolean);
    },
  };
}

async function fetchStory(url) {
  let path = new URL(url, window.location.origin).pathname;
  let rsp = await fetch(path);
  if (!rsp.ok) return null;
  let doc = new DOMParser().parseFromString(await rsp.text(), "text/html");
  let meta = (prop) =>
    doc.querySelector(`meta[property="${prop}"]`)?.content ?? "";
  let title = meta("og:title");
  if (!title) return null;
  return { url: path, title, image: meta("og:image") };
}
