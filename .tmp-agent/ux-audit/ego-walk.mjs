const task = await taskSpace(12);
const page = task.page("p1");
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const snap = async () => await page.snapshot();
const text = async () => await page.evaluate(() => document.body.innerText.slice(0, 1500));

// tab helper: click nav button by index
const navClick = async (i) => page.evaluate((idx) => {
  const b = [...document.querySelectorAll('.nav-btn')][idx];
  if (b) b.click();
  return b?.innerText.trim();
}, i);

console.log('=== LANDING ===');
console.log('active:', await page.evaluate(() => document.querySelector('.nav-btn.active')?.innerText.trim()));
await shot('02-browse');

console.log('=== LIBRARY ===');
console.log('clicked:', await navClick(1));
await page.waitForTimeout(800);
await shot('03-library');
console.log((await text()).slice(0, 1200));

console.log('=== SETTINGS ===');
console.log('clicked:', await navClick(3));
await page.waitForTimeout(900);
await shot('04-settings');
console.log((await text()).slice(0, 2000));
await page.evaluate(() => { const sc = document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,1400); });
await page.waitForTimeout(300);
await shot('05-settings-mid');
await page.evaluate(() => { const sc = document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,3000); });
await page.waitForTimeout(300);
await shot('06-settings-bottom');
await page.evaluate(() => { const sc = document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,0); });

console.log('=== READER (has demo book) ===');
console.log('clicked:', await navClick(2));
await page.waitForTimeout(1200);
await shot('07-reader');
console.log((await text()).slice(0, 1500));

console.log('=== back to BROWSE ===');
console.log('clicked:', await navClick(0));
await page.waitForTimeout(800);
await shot('08-browse-back');

// dark mode
console.log('=== DARK ===');
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find(x => /深色|切换到深色/.test(x.innerText));
  if (b) b.click();
});
await page.waitForTimeout(700);
await shot('09-dark');
console.log('skin:', await page.evaluate(() => document.body.dataset.skin));
