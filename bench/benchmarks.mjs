// The js-framework-benchmark operations: how to prepare the page and what one measured step does.
// Page helpers, run inside the page.
const click = (page, selector) => page.evaluate((s) => document.querySelector(s).click(), selector);
const rowCount = (page) => page.evaluate(() => document.querySelectorAll("tbody tr").length);
const waitRows = (page, n) => page.waitForFunction((n) => document.querySelectorAll("tbody tr").length === n, n, { polling: 5 });
const cellText = (page, row, col) =>
  page.evaluate(([r, c]) => document.querySelector(`tbody tr:nth-of-type(${r}) td:nth-of-type(${c})`)?.textContent?.trim(), [row, col]);
const waitText = (page, row, col, test) =>
  page.waitForFunction(
    ([r, c, t]) => {
      const text = document.querySelector(`tbody tr:nth-of-type(${r}) td:nth-of-type(${c})`)?.textContent?.trim() ?? "";
      return new Function("text", `return ${t}`)(text);
    },
    [row, col, test],
    { polling: 5 },
  );

export const benchmarks = [
  {
    id: "01_run1k",
    label: "create rows",
    throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
    },
    run: async (page) => {
      await click(page, "#run");
      await waitRows(page, 1000);
    },
  },
  {
    id: "02_replace1k",
    label: "replace all rows",
    throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
      }
    },
    async run(page) {
      const before = await cellText(page, 1, 1);
      await click(page, "#run");
      await waitText(page, 1, 1, `text !== ${JSON.stringify(before)} && text !== ""`);
    },
  },
  {
    id: "03_update10th1k_x16",
    label: "partial update",
    throttle: 4,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 3; i++) {
        await click(page, "#update");
        await waitText(page, 991, 2, `text.endsWith(${JSON.stringify(" !!!".repeat(i + 1))})`);
      }
    },
    async run(page) {
      await click(page, "#update");
      await waitText(page, 991, 2, `text.endsWith(${JSON.stringify(" !!!".repeat(4))})`);
    },
  },
  {
    id: "04_select1k",
    label: "select row",
    throttle: 4,
    // The official runner adds 10 runs here too: the result is noisy.
    additionalRuns: 10,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        await click(page, `tbody tr:nth-of-type(${i + 5}) td:nth-of-type(2) a`);
        await page.waitForFunction((i) => document.querySelector(`tbody tr:nth-of-type(${i + 5})`).className.includes("danger"), i, {
          polling: 5,
        });
      }
    },
    async run(page) {
      await click(page, "tbody tr:nth-of-type(2) td:nth-of-type(2) a");
      await page.waitForFunction(() => document.querySelector("tbody tr:nth-of-type(2)").className.includes("danger"), null, {
        polling: 5,
      });
    },
  },
  {
    id: "05_swap1k",
    label: "swap rows",
    throttle: 4,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        const before = await cellText(page, 2, 1);
        await click(page, "#swaprows");
        await waitText(page, 2, 1, `text !== ${JSON.stringify(before)}`);
      }
    },
    async run(page) {
      const before = await cellText(page, 2, 1);
      await click(page, "#swaprows");
      await waitText(page, 2, 1, `text !== ${JSON.stringify(before)}`);
    },
  },
  {
    id: "06_remove-one-1k",
    label: "remove row",
    throttle: 2,
    async init(page) {
      await click(page, "#run");
      await waitRows(page, 1000);
      for (let i = 0; i < 5; i++) {
        const n = await rowCount(page);
        await click(page, `tbody tr:nth-of-type(${5 - i + 4}) td:nth-of-type(3) a`);
        await waitRows(page, n - 1);
      }
    },
    async run(page) {
      const n = await rowCount(page);
      await click(page, "tbody tr:nth-of-type(4) td:nth-of-type(3) a");
      await waitRows(page, n - 1);
    },
  },
  {
    id: "07_create10k",
    label: "create many rows",
    throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#runlots");
        await waitRows(page, 10000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
    },
    run: async (page) => {
      await click(page, "#runlots");
      await waitRows(page, 10000);
    },
  },
  {
    id: "08_create1k-after1k_x2",
    label: "append rows to large table",
    throttle: 1,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#add");
        await waitRows(page, 2000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
      await click(page, "#run");
      await waitRows(page, 1000);
    },
    run: async (page) => {
      await click(page, "#add");
      await waitRows(page, 2000);
    },
  },
  {
    id: "09_clear1k_x8",
    label: "clear rows",
    throttle: 4,
    async init(page) {
      for (let i = 0; i < 5; i++) {
        await click(page, "#run");
        await waitRows(page, 1000);
        await click(page, "#clear");
        await waitRows(page, 0);
      }
      await click(page, "#run");
      await waitRows(page, 1000);
    },
    run: async (page) => {
      await click(page, "#clear");
      await waitRows(page, 0);
    },
  },
];
