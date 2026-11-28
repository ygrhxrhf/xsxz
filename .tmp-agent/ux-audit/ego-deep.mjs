const task = await taskSpace("spbf deep audit");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const text = async (n) => await page.evaluate((lim) => document.body.innerText.slice(0, lim), n);
const navClick = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); return b?.innerText.trim(); }, i);

await shot('30-browse');
console.log('BROWSE:'); console.log(await text(1200));

await navClick(1); await page.waitForTimeout(900); await shot('31-library');
console.log('LIBRARY:'); console.log(await text(1600));

// open the demo book via the real card open-area
const opened = await page.evaluate(() => {
  const b = document.querySelector('.book-open-area');
  if (b) { b.click(); return 'open-area clicked'; }
  const c = [...document.querySelectorAll('button')].find(x=>/开始阅读|继续阅读|打开/.test(x.innerText)); if(c){c.click();return 'btn';}
  return null;
});
console.log('open:', opened);
await page.waitForTimeout(1600);
await shot('32-reader');
console.log('READER header state:', await page.evaluate(() => ({ header: !!document.querySelector('.app-bar'), text: document.body.innerText.slice(0,900) })));

// reader toolbar / appearance
const tools = await page.evaluate(() => [...document.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean));
console.log('READER buttons:', JSON.stringify(tools));
await shot('33-reader-top');
