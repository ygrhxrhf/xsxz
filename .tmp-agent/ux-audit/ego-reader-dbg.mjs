const task = await taskSpace("spbf reader dbg");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
await page.evaluate(() => { const b=[...document.querySelectorAll('.nav-btn')][1]; if(b) b.click(); });
await page.waitForTimeout(800);
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1800);
const dbg = await page.evaluate(() => ({
  errors: window.__errs,
  readerRoot: !!document.querySelector('.reader-root, .reader, [class*=reader]'),
  bodyText: document.querySelector('.main')?.innerText?.slice(0, 1200),
}));
console.log(JSON.stringify(dbg, null, 1));
const shot = await page.screenshot({ path: "C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/34-reader-dbg.png" });
console.log('SHOT', shot);
