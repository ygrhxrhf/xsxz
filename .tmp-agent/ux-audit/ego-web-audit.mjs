const task = await taskSpace("spbf web shell audit");
const page = task.page("p1");
await page.goto("http://127.0.0.1:5299/", { timeout: 20000 });
await page.waitForSelector(".app-shell", { timeout: 15000 });
await page.waitForTimeout(1200);
const shot1 = await page.screenshot({ path: "C:/codes/xsxz/.tmp-agent/ux-audit/ego-shots/01-app.png" });
const dom = await page.evaluate(() => ({
  title: document.title,
  tabs: [...document.querySelectorAll('.nav-btn')].map(b => b.innerText.trim()),
  active: document.querySelector('.nav-btn.active')?.innerText.trim(),
  inputs: [...document.querySelectorAll('input')].map(i => i.placeholder || i.value).slice(0, 20),
  btns: [...document.querySelectorAll('button')].map(b => b.innerText.trim()).filter(Boolean).slice(0, 60),
  errors: (window.__errs||[]),
}));
console.log(JSON.stringify(dom, null, 1).slice(0, 3000));
console.log("SHOT", shot1);
