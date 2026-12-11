export type PropKind = "string" | "number" | "boolean" | "other";

/** What the Vite plugin knows about a component, written by `__ekComponent`. */
export interface ComponentMeta {
  kind: "view" | "ui";
  tag: string;
  /** The key of the element in the manifest, when it is not the tag (apps that define the same tag). */
  view?: string;
  token?: string;
  props: Record<string, PropKind>;
}

export const META = Symbol("earkeep.meta");

export function metaOf(ctor: unknown): ComponentMeta | undefined {
  return (ctor as Record<symbol, ComponentMeta> | undefined)?.[META];
}
