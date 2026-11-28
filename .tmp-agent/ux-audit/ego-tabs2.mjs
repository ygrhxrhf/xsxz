const task = await taskSpace("spbf tab audit 3");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const text = async (n) => await page.evaluate((lim) => document.body.innerText.slice(0, lim), n);
const navClick = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); return b?.innerText.trim(); }, i);

await shot('20-landing-browse');
console.log('=== BROWSE ===');
console.log(await text(1500));

console.log('=== LIBRARY ===');
await navClick(1); await page.waitForTimeout(900);
await shot('21-library');
console.log(await text(2000));

console.log('=== open demo book ===');
const clicked = await page.evaluate(() => {
  const card = [...document.querySelectorAll('*')].find(e => e.children.length && /残经/.test(e.innerText) && e.innerText.length < 400 && e.tagName !== 'BODY');
  const target = card || [...document.querySelectorAll('button, [role=button], .book-card, .n-card')].find(e => /残经/.test(e.innerText));
  if (target) { target.click(); return target.innerText.slice(0, 80); }
  return null;
});
console.log('clicked card:', clicked);
await page.waitForTimeout(1500);
await shot('22-reader-book');
console.log('=== READER ===');
console.log(await text(2200));

console.log('=== SETTINGS ===');
// reader hides header; go back to library first if needed
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/返回书库|书库/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(700);
await navClick(3); await page.waitForTimeout(900);
await shot('23-settings');
console.log(await text(2600));
await page.evaluate(() => { const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,1500); });
await page.waitForTimeout(300); await shot('24-settings-mid');
await page.evaluate(() => { const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,3400); });
await page.waitForTimeout(300); await shot('25-settings-bottom');
console.log('settings bottom:', await page.evaluate(() => document.body.innerText.slice(-1200)));
