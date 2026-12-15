+++
title = "Stories Embed"
type = "embed-page"

embed-partial = "stories.html"

[[page-query-params]]
name = "mode"
hint = "Which stories to show"
options=[
  {name="Latest stories", value=""},
  {name="Picked stories", value="picked"},
]

[[page-query-params]]
name = "eyebrow"
placeholder = "More from Spotlight PA"
hint = "Text for eyebrow"

[[page-query-params]]
name = "topic"
placeholder = "Penn State"
hint = "Latest stories only: limit to one topic (optional)"

[[page-query-params]]
name = "url1"
placeholder = "https://www.spotlightpa.org/news/…"
hint = "Picked stories only: first story URL"
pattern = "https://www\\.spotlightpa\\.org/.*"

[[page-query-params]]
name = "url2"
placeholder = "https://www.spotlightpa.org/news/…"
hint = "Picked stories only: second story URL (optional)"
pattern = "https://www\\.spotlightpa\\.org/.*"

[[page-query-params]]
name = "url3"
placeholder = "https://www.spotlightpa.org/news/…"
hint = "Picked stories only: third story URL (optional)"
pattern = "https://www\\.spotlightpa\\.org/.*"
+++
