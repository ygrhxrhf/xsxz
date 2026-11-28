const task = await taskSpace("spbf dark");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
await page.evaluate(() => { const b=[...document.querySelectorAll('.nav-btn')][3]; if(b) b.click(); });
await page.waitForTimeout(900);
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/切换到深色/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(800);
await shot('90-dark-settings');
console.log('skin:', await page.evaluate(()=>document.body.dataset.skin));
// dark browse
await page.evaluate(() => { const b=[...document.querySelectorAll('.nav-btn')][0]; if(b) b.click(); });
await page.waitForTimeout(800); await shot('91-dark-browse');
// dark library
await page.evaluate(() => { const b=[...document.querySelectorAll('.nav-btn')][1]; if(b) b.click(); });
await page.waitForTimeout(800); await shot('92-dark-library');
// dark reader
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1800); await shot('93-dark-reader');
// keyboard: font panel (a = appearance)
await page.keyboard.press('a');
await page.waitForTimeout(700); await shot('94-dark-reader-font');
