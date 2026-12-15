import type { Story, UIStory } from "@earkeep/framework/gallery";

export interface Backend {
  call(): number;
}
export interface Model {
  name: string;
}

// Stories are type checked against the interface: a story that no longer matches it does not compile.
// rule: GAL-5
export interface Greeting {
  readonly text: string;
  shout(): void;
}
export const storyMatchingTheInterface: Story<Greeting> = { vm: { text: "hi", shout() {} } };
// @ts-expect-error a member of the interface is missing from the story's vm
export const storyMissingAMember: Story<Greeting> = { vm: { text: "hi" } };
// @ts-expect-error a member of the vm has the wrong type
export const storyWithAWrongMember: Story<Greeting> = { vm: { text: 1, shout() {} } };
// @ts-expect-error the props of a UI story are checked against the element's props
export const uiStoryWithWrongProps: UIStory<{ label: string }> = { props: { label: 1 } };
