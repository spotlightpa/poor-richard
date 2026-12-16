export default function sidebarEmbed() {
  let params = new URLSearchParams(window.location.search);
  let blocks = [];
  let entries = [];
  for (let [key, value] of params) {
    if (key === "p") {
      blocks.push({ type: "p", text: value });
    } else if (key === "li") {
      let last = blocks.at(-1);
      if (last?.type === "ul") {
        last.items.push(value);
      } else {
        blocks.push({ type: "ul", items: [value] });
      }
    } else if (key === "date") {
      entries.push({ date: value, event: "" });
    } else if (key === "event" && entries.length) {
      entries.at(-1).event = value;
    }
  }
  return {
    hed: params.get("hed") || "",
    isTimeline: params.get("type") === "timeline",
    blocks,
    entries,
  };
}
