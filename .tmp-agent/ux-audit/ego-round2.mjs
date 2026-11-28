const task = await taskSpace("spbf r2");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.evaluate(() => { window.__errs=[]; window.addEventListener('error',e=>__errs.push(String(e.message))); window.addEventListener('unhandledrejection',e=>__errs.push('rej:'+String(e.reason&&e.reason.message||e.reason))); });
await page.waitForTimeout(1500);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const nav = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); return b?.innerText.trim(); }, i);
const errs = async () => await page.evaluate(()=>window.__errs.slice());
const press = async (k) => page.evaluate((key)=>{ document.dispatchEvent(new KeyboardEvent('keydown',{key, bubbles:true})); document.body.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true})); window.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true})); }, k);

console.log('E@load', JSON.stringify(await errs()));
await shot('60-browse');

// SETTINGS (while header visible)
await nav(3); await page.waitForTimeout(1100); await shot('61-settings');
console.log('SETTINGS:', (await page.evaluate(()=>document.body.innerText)).slice(0,1800));
console.log('E@settings', JSON.stringify(await errs()));
// scroll settings
for (const y of [1200, 2400, 3600, 4800]) {
  await page.evaluate((yy)=>{ const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,yy); }, y);
  await page.waitForTimeout(250);
}
await shot('62-settings-bottom');
console.log('SETTINGS tail:', (await page.evaluate(()=>document.body.innerText)).slice(-1400));
await page.evaluate(()=>{ const sc=document.querySelector('.main')||document.scrollingElement; sc.scrollTo(0,0); });

// LIBRARY -> open book
await nav(1); await page.waitForTimeout(900); await shot('63-library');
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1900); await shot('64-reader');
console.log('E@reader', JSON.stringify(await errs()));

// reader toolbar: press T for catalog? toolbar needs to be visible (hover?). Use keyboard.
await press('t'); await page.waitForTimeout(700); await shot('65-reader-catalog');
console.log('catalog open:', await page.evaluate(()=>document.body.innerText.slice(0,500)));
