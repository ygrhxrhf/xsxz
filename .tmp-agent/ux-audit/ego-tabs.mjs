const task = await taskSpace("spbf tab audit");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1400);
const shot = async (n) => await page.screenshot({ path: `C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/${n}.png` });
const text = async (n) => await page.evaluate((lim) => document.body.innerText.slice(0, lim), n);
const info = async () => await page.evaluate(() => ({
  active: document.querySelector('.nav-btn.active')?.innerText.trim() || null,
  tabs: [...document.querySelectorAll('.nav-btn')].map(b => b.innerText.trim()),
  headerShown: !!document.querySelector('.app-bar'),
  h1: document.querySelector('.main h1, .main h2')?.innerText || document.querySelector('.main')?.innerText.slice(0, 80),
}));

console.log('LANDING:', JSON.stringify(await info()));
await shot('10-landing');
const navClick = async (i) => page.evaluate((idx) => {
  const b = [...document.querySelectorAll('.nav-btn')][idx];
  if (b) b.click();
  return b?.innerText.trim() || null;
}, i);

for (const [idx, name] of [[1,'library'],[2,'reader'],[3,'settings'],[0,'browse']]) {
  console.log('CLICK', name, '->', await navClick(idx));
  await page.waitForTimeout(900);
  console.log('  state:', JSON.stringify(await info()));
  await shot(`11-${name}`);
}
