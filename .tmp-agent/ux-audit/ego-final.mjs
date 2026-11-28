const task = await taskSpace("spbf final audit");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1500);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const text = async (n) => await page.evaluate((lim) => document.body.innerText.slice(0, lim), n);
const navClick = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); return b?.innerText.trim(); }, i);
const errs = [];
page.events(); // noop
await page.evaluate(() => { window.__errs=[]; window.addEventListener('error',e=>__errs.push(String(e.message))); window.addEventListener('unhandledrejection',e=>__errs.push('rej:'+String(e.reason&&e.reason.message||e.reason))); });

await shot('40-browse');
console.log('ERR@browse:', JSON.stringify(await page.evaluate(()=>window.__errs)));
console.log('BROWSE tail:', (await text(400)).slice(-300));

await navClick(1); await page.waitForTimeout(900); await shot('41-library');
console.log('LIBRARY:'); console.log(await text(1200));

await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1800); await shot('42-reader');
console.log('READER:'); console.log(await text(1400));
console.log('ERR@reader:', JSON.stringify(await page.evaluate(()=>window.__errs)));

// reader toolbar: appearance panel
const toolBtns = await page.evaluate(() => [...document.querySelectorAll('.reader-tools button, .reader-toolbar button, button')].map(b=>b.innerText.trim()).filter(Boolean).slice(0,40));
console.log('READER btns:', JSON.stringify(toolBtns));

// go back to library then settings
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/返回书库/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(700);
await navClick(3); await page.waitForTimeout(900); await shot('43-settings');
console.log('SETTINGS:'); console.log(await text(2400));
console.log('ERR@settings:', JSON.stringify(await page.evaluate(()=>window.__errs)));
