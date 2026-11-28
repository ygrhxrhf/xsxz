const task = await taskSpace("spbf verify r2");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const nav = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); }, i);

// P0 siterules
await nav(3); await page.waitForTimeout(900);
await page.evaluate(() => { const el=[...document.querySelectorAll('.settings-nav-item')].find(e=>e.innerText.trim()==='站点规则'); if(el) el.click(); });
await page.waitForTimeout(900); await shot('g1-siterules');
console.log('noise textarea:', await page.evaluate(() => {
  const ta=[...document.querySelectorAll('textarea')].find(t=>(t.placeholder||'').includes('本章未完'));
  const lbl=[...document.querySelectorAll('.field-label')].find(l=>/噪音正则/.test(l.innerText));
  return JSON.stringify({ ta: !!ta, label: !!lbl, help: !!document.querySelector('.field-help') });
}));

// dark → night reader
await page.evaluate(() => { const el=[...document.querySelectorAll('.settings-nav-item')].find(e=>e.innerText.trim()==='外观'); if(el) el.click(); });
await page.waitForTimeout(500);
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/切换到深色/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(1000);
console.log('after dark, theme stored:', await page.evaluate(async()=> (await window.api.settings.get()).reader.theme));
await nav(1); await page.waitForTimeout(800);
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1600); await shot('g2-dark-reader');
console.log('dark reader paper:', await page.evaluate(() => getComputedStyle(document.querySelector('.reader-wrap')).getPropertyValue('--reader-paper').trim()));
