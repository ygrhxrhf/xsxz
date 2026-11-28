const task = await taskSpace("spbf sections");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const nav = async (i) => page.evaluate((idx) => { const b=[...document.querySelectorAll('.nav-btn')][idx]; if(b) b.click(); }, i);
await nav(3); await page.waitForTimeout(1000);
const secClick = async (name) => page.evaluate((n) => {
  const el = [...document.querySelectorAll('button, a, [role=tab], li, div')].find(e => e.innerText && e.innerText.trim() === n && e.getBoundingClientRect().left < 380);
  if (el) { el.click(); return n; }
  return null;
}, name);
for (const sec of ['AI','书库','站点规则','备份与恢复','关于']) {
  const c = await secClick(sec);
  await page.waitForTimeout(800);
  await shot('70-sec-' + sec);
  console.log('=== ' + sec + ' (clicked ' + c + ') ===');
  console.log(await page.evaluate(() => document.querySelector('.settings-main, .settings, main, .main')?.innerText?.slice(0, 1600) || document.body.innerText.slice(0,1600)));
}
