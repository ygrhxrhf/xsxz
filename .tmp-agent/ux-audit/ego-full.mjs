const task = await taskSpace("spbf full audit");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.evaluate(() => { window.__errs=[]; window.addEventListener('error',e=>__errs.push(String(e.message))); window.addEventListener('unhandledrejection',e=>__errs.push('rej:'+String(e.reason&&e.reason.message||e.reason))); });
await page.waitForTimeout(1500);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const nav = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); return b?.innerText.trim(); }, i);
const errs = async () => await page.evaluate(()=>window.__errs);

await shot('50-browse');
console.log('E@browse', JSON.stringify(await errs()));

// library + open book
await nav(1); await page.waitForTimeout(900); await shot('51-library');
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1800); await shot('52-reader');
console.log('READER rendered:', await page.evaluate(()=>!!document.querySelector('.reader-root, [class*=reader]')));
console.log('E@reader', JSON.stringify(await errs()));

// reader top toolbar - find appearance button
const readerTop = await page.evaluate(() => {
  const t = document.querySelector('.main')?.innerText || '';
  const btns = [...document.querySelectorAll('button')].map(b=>b.innerText.trim()).filter(Boolean);
  return { hasAppearance: btns.some(x=>/外观|字体|主题|目录|书签|朗读|批注|搜索|AI|菜单|更多/.test(x)), btns: btns.slice(0,50), t: t.slice(0,400) };
});
console.log('READER UI:', JSON.stringify(readerTop.btns));

// try to find & click a "more / 目录 / 外观" button in reader
const clicked = await page.evaluate(() => {
  const cand = [...document.querySelectorAll('button')].find(b=>/目录|外观|菜单|☰|⋯/.test(b.innerText) && b.getBoundingClientRect().top < 200);
  if (cand) { cand.click(); return cand.innerText.trim(); }
  return null;
});
console.log('reader menu click:', clicked);
await page.waitForTimeout(700); await shot('53-reader-menu');
console.log('reader menu text:', await page.evaluate(()=>document.body.innerText.slice(0,800)));

// back to library via 返回书库
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/返回书库/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(700);
await nav(3); await page.waitForTimeout(900); await shot('54-settings');
console.log('SETTINGS top:', (await page.evaluate(()=>document.body.innerText)).slice(0,1500));
console.log('E@settings', JSON.stringify(await errs()));
