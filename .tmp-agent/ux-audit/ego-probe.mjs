const task = await taskSpace("spbf web shell audit");
const page = task.page("p1");
await page.goto("about:blank");
console.log({ taskSpaceId: task.spaceId, page: page.label, url: await page.url() });
await task.finish({ keep: [] });
