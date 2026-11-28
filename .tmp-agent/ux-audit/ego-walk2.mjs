const task = await taskSpace("spbf web shell audit 2");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1300);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const text = async (n) => await page.evaluate((lim) => document.body.innerText.slice(0, lim), n);
const navClick = async (i) => page.evaluate((idx) => {
  const b = [...document.querySelectorAll('.nav-btn')][idx];
  if (b) b.click();
  return b?.innerText.trim();
}, i);

console.log('SPACE', task.spaceId);
console.log('LANDING active:', await page.evaluate(() => document.querySelector('.nav-btn.active')?.innerText.trim()));
await shot('02-browse');

console.log('LIBRARY click:', await navClick(1));
await page.waitForTimeout(800);
await shot('03-library');
console.log((await text(1200)));

console.log('SETTINGS click:', await navClick(3));
await page.waitForTimeout(900);
await shot('04-settings');
console.log((await text(2200)));
await page.evaluate(() => { const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,1400); });
await page.waitForTimeout(300); await shot('05-settings-mid');
await page.evaluate(() => { const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,3200); });
await page.waitForTimeout(300); await shot('06-settings-bottom');
await page.evaluate(() => { const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,0); });

console.log('READER click:', await navClick(2));
await page.waitForTimeout(1400);
await shot('07-reader');
console.log((await text(1800)));

console.log('BROWSE click:', await navClick(0));
await page.waitForTimeout(800);
await shot('08-browse-back');

console.log('DARK toggle');
await navClick(3);
await page.waitForTimeout(700);
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/切换到深色/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(700);
await shot('09-dark');
console.log('skin:', await page.evaluate(() => document.body.dataset.skin));
