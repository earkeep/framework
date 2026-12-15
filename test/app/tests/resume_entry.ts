/** The runtime entry of a test page (what a build would generate): the tables, the loader of each tag, and `wake`. */
import { configureResume, wake } from "../../../src/resume/runtime.ts";
import { define } from "./resume_elements.ts";
import { tables } from "./resume_pages.ts";

// A build would load the module of the tag with a dynamic import; the test page runs in an iframe that has no module loader of the test runner's.
configureResume({ tables, load: async (tag) => define(tag), patience: 400 });

export { wake };
