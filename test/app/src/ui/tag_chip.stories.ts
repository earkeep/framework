import type { Meta, UIStory } from "@earkeep/framework/gallery";
import { TagChip, type TagChipProps } from "./tag_chip";

export default {
  title: "UI/Tag chip",
  component: TagChip,
} satisfies Meta<typeof TagChip>;

export const Plain: UIStory<TagChipProps> = { props: { label: "urgent" } };

export const Removable: UIStory<TagChipProps> = { props: { label: "urgent", removable: true } };
