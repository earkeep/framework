/** How the gallery's single story view ended up: "ready", "error", or undefined while it renders. Sent to the
 * page as source text by `earkeep screenshot`, so it uses nothing from outside its body. */
export function storyState(): string | undefined {
  return document.documentElement.dataset.earkeepStory;
}
