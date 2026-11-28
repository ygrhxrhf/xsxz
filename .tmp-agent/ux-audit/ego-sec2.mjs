const task = await taskSpace("spbf sec2");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
await page.evaluate(() => { const b=[...document.querySelectorAll('.nav-btn')][3]; if(b) b.click(); });
await page.waitForTimeout(1000);
const secClick = async (name) => page.evaluate((n) => {
  const el = [...document.querySelectorAll('.settings-nav-item')].find(e => e.innerText.trim() === n);
  if (el) { el.click(); return true; } return false;
}, name);
for (const sec of ['书库','网络代理','听书','站点规则','备份与恢复','关于']) {
  const ok = await secClick(sec);
  await page.waitForTimeout(900);
  await shot('80-' + sec);
  console.log('=== ' + sec + ' ok=' + ok + ' ===');
  console.log((await page.evaluate(() => document.querySelector('.main')?.innerText || '')).slice(0, 1400));
}
