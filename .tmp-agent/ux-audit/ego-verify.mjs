const task = await taskSpace("spbf verify fixes");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const nav = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); }, i);

// P0: 站点规则表单布局
await nav(3); await page.waitForTimeout(900);
await page.evaluate(() => { const el=[...document.querySelectorAll('.settings-nav-item')].find(e=>e.innerText.trim()==='站点规则'); if(el) el.click(); });
await page.waitForTimeout(900); await shot('f1-siterules');
console.log('SITERULES layout ok:', await page.evaluate(() => {
  const ta = [...document.querySelectorAll('textarea')].find(t=>/噪音正则/.test(t.placeholder||''));
  const r = ta && ta.getBoundingClientRect();
  return JSON.stringify({ textarea: !!ta, w: r && Math.round(r.width), h: r && Math.round(r.height) });
}));

// P2: reader 浮动返回 — 打开书后 toolsVisible 默认收起 → 按钮应出现
await nav(1); await page.waitForTimeout(900);
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1800); await shot('f2-reader');
console.log('float-back:', await page.evaluate(() => {
  const b = document.querySelector('.reader-float-back');
  if (!b) return 'NONE';
  const r = b.getBoundingClientRect();
  return JSON.stringify({ show: true, x: Math.round(r.left), y: Math.round(r.top), text: b.innerText.trim() });
}));

// P3: 切深色 → reader theme 应 night
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/返回书库|书库/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(600);
await nav(3); await page.waitForTimeout(800);
await page.evaluate(() => { const el=[...document.querySelectorAll('.settings-nav-item')].find(e=>e.innerText.trim()==='外观'); if(el) el.click(); });
await page.waitForTimeout(500);
await page.evaluate(() => { const b=[...document.querySelectorAll('button')].find(x=>/切换到深色/.test(x.innerText)); if(b) b.click(); });
await page.waitForTimeout(900);
await nav(1); await page.waitForTimeout(800);
await page.evaluate(() => { const b=document.querySelector('.book-open-area'); if(b) b.click(); });
await page.waitForTimeout(1600); await shot('f3-dark-reader');
console.log('dark reader skin+paper:', await page.evaluate(() => ({ skin: document.body.dataset.skin, paper: getComputedStyle(document.querySelector('.reader-wrap')||document.body).getPropertyValue('--reader-paper').trim() })));
