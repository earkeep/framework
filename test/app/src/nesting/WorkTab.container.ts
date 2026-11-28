import type { Props } from "@earkeep/framework";
import type { WorkTabProps } from "./WorkTab";
import { TabInfo } from "./types";

export const tabInfo = (props: Props<WorkTabProps>): TabInfo => new TabInfo(props.tabId);
