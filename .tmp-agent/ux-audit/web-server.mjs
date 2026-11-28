import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../out/renderer')
const MIME = { '.html':'text/html; charset=utf-8', '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml', '.woff':'font/woff', '.woff2':'font/woff2', '.webp':'image/webp', '.ico':'image/x-icon', '.map':'application/json', '.ttf':'font/ttf' }

const MOCK = `<script>
(function(){
  const ok = (v) => () => Promise.resolve(v)
  const fakeSettings = {
    appearance:{skin:'light'},
    ai:{ provider:'custom', thinkingEnabled:false, autoBookOverview:true, overviewModel:'', autoReadingFollow:true, followMaxChaptersPerRun:3, budgetWarningTokens:0, autoMonthlyTokenLimit:0, trustedCustomOrigins:[], promptMode:{}, customPrompts:{} },
    reader:{ fontSize:18, lineHeight:1.8, theme:'paper', fontFamily:'serif', contentWidth:'medium', paragraphSpacing:'normal', paragraphIndent:true, focusMode:'off', readingMode:'scroll', dim:0 },
    baseUrl:'http://127.0.0.1:18080/v1', model:'mock-1',
    embedding:{ baseUrl:'', model:'' },
    tts:{ onlineEndpoint:'', onlineModel:'', onlineVoice:'' },
    libraryPath:'C:/demo/library', downloadPace:'standard',
    autoUpdateCheck:{ enabled:true, intervalHours:24 },
    coverGen:{ enabled:false, autoOnImport:false, model:'', size:'', style:'' },
    proxy:{ mode:'off' },
    autoBackup:{ enabled:false },
  }
  const chapters=[{id:'c1',index:1,title:'第一章 破庙夜雨',status:'ready',url:'http://demo/c1'},{id:'c2',index:2,title:'第二章 半卷残经',status:'ready',url:'http://demo/c2'},{id:'c3',index:3,title:'第三章 城隍庙前',status:'ready',url:'http://demo/c3'}]
  const demoBook = { id:'b_demo', title:'残经（演示）', author:'佚名', tags:['武侠'], sourceHost:'demo.local', sourceUrl:'http://demo/', status:'ready', importType:'download', createdAt:'2026-11-22T00:00:00Z', updatedAt:'2026-11-22T00:00:00Z', chapterCount:3, chapters }
  const bodyText = Array.from({length:40},(_,i)=>'第'+(i+1)+'段：沈砚在破庙里醒来的时候，雨已经下了整整一夜。檐角垂下的雨帘把夜色切成碎片，远处一盏将灭未灭的灯笼。').join('\\n\\n')
  const chain = (v)=> new Proxy(v||{}, { get:(t,k)=> k in t ? t[k] : (typeof k==='string' ? chain() : undefined) })
  const apiBase = {
    settings: {
      get: () => Promise.resolve(JSON.parse(JSON.stringify(fakeSettings))),
      set: (patch) => { const deep=(t,s)=>{for(const k in s){if(s[k]&&typeof s[k]==='object'&&!Array.isArray(s[k])){t[k]=t[k]||{};deep(t[k],s[k])}else t[k]=s[k]}}; deep(fakeSettings,patch); return Promise.resolve(JSON.parse(JSON.stringify(fakeSettings))) },
    },
    library: {
      list: ok({ books:[demoBook] }), get: ok({ book: demoBook }),
      readChapter: (bid,cid)=>Promise.resolve({ chapter:{ title:(chapters.find(c=>c.id===cid)||chapters[0]).title, body:bodyText, status:'ready' } }),
      listTrash: ok({ items:[] }), delete: ok({ok:true}),
      getReadingStats: ok({ totalMinutes:0, todayMinutes:0, byBook:[], days:[] }),
      readBookStats: ok({ stats: chapters.map(c=>({chapterId:c.id, chars: 2400})) }),
      import: ok({ok:true}), setProgress: ok({ok:true}), getReadFrontier: ok(null),
      markReadFrontier: ok({ok:true}), confirmLegacyReadRange: ok({ok:true}),
      updateMeta: ok({ok:true}), setCover: ok({ok:true}),
      updateChapterBody: ok({ok:true}), audit: ok({ issues:[] }),
      searchInBook: ok({ hits:[] }),
    },
    browse: { load: ok({ok:true}), setVisible: ok({ok:true}), back:ok({ok:true}), forward:ok({ok:true}), reload:ok({ok:true}), stop:ok({ok:true}), readingPage: ok(null), chapterCatalog: ok(null), setReadingMode: ok({ok:true}), getReadingPos: ok(null), saveReadingPos: ok({ok:true}), zoom: ok({ok:true}), find: ok({ok:true}), stopFind: ok({ok:true}), onState: ()=>()=>{}, onNav: ()=>()=>{} },
    download: { preview: ok({}), confirm: ok({}), cancel: ok({}), onProgress: ()=>()=>{} },
    ai: { onJobEvent: ()=>()=>{}, getMaterialCoverage: ok({coverage:[]}), getReadingFollow: ok({mode:'off', queue:[]}), onReadingFollow: ()=>()=>{}, getEvidenceQa: ok(null), getMonthlyUsage: ok({used:0}), getUsage: ok({tokens:0, cost:0}), getChapterNote: ok(null), getRecap: ok(null), getResumeCard: ok(null), summarize: ok({ok:true}), chat: ok({ok:true}), cleanChapter: ok({ok:true}), translate: ok({ok:true}), testConnection: ok({ok:true}), onFollowEvent: ()=>()=>{}, onStream: ()=>()=>{}, getAiMemory: ok(null), getAiUsage: ok({used:0}), getBudget: ok(null), onProgress: ()=>()=>{} },
    shelf: { list: ok({items:[]}) },
    mirror: { state: ok(null) },
    siteRules: { list: ok({ rules:[] }) },
    ruleMarket: { listSubscriptions: ok({ subscriptions:[] }) },
    proxy: { kernelState: ok({ running:false }) },
    tts: { getPosition: ok(null) },
    annotations: { list: ok({ items:[] }) },
    webAnnotations: { list: ok({ items:[] }) },
    aiMemory: { read: ok(null) },
    mapPlaces: { read: ok({ places:[] }) },
    ocr: { engineReady: ok({ ready:false }) },
  }
  window.api = new Proxy(apiBase, { get:(t,k)=> k in t ? t[k] : chain() })
})();
</script>`

http.createServer(async (req,res)=>{
  try{
    let p = decodeURIComponent(req.url.split('?')[0])
    if (p === '/' || p === '/index.html') {
      const html = await readFile(path.join(ROOT,'index.html'),'utf8')
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'})
      res.end(html.replace('<title>', MOCK + '<title>'))
      return
    }
    const f = path.join(ROOT, p)
    const data = await readFile(f)
    res.writeHead(200, {'content-type': MIME[path.extname(f)] || 'application/octet-stream'})
    res.end(data)
  } catch(e){ res.writeHead(404,{'content-type':'text/plain'}); res.end('nf') }
}).listen(5299,'127.0.0.1',()=>console.log('web shell on http://127.0.0.1:5299'))
