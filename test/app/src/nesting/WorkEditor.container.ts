import type { Props } from "@earkeep/framework";
import type { WorkEditorProps } from "./WorkEditor";
import { EditorDoc, TabInfo } from "./types";

export const editorDoc = (props: Props<WorkEditorProps>, tab: TabInfo): EditorDoc =>
  new EditorDoc(props.docId, tab.id);
