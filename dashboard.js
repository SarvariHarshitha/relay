const { randomBytes } = require('node:crypto')
const usage = require('./usage')
function page() {
  const nonce = randomBytes(18).toString('hex')
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style nonce="${nonce}">
*{box-sizing:border-box}body{font:var(--vscode-font-size) var(--vscode-font-family);color:var(--vscode-foreground);margin:0;padding:clamp(14px,4vw,46px);line-height:1.5}
main{max-width:840px;margin:auto}h1{font-size:26px;letter-spacing:-.6px;margin:6px 0 4px;font-weight:600}h2{font-size:15px;margin:0;font-weight:600}
p{margin:5px 0 12px}.dim,small,time{color:var(--vscode-descriptionForeground)}small,time{font-size:12px}
.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.spread{justify-content:space-between}
.tag{font-size:11px;letter-spacing:2px;font-weight:700;color:var(--vscode-textLink-foreground)}
button,select{font:inherit;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground);border:1px solid transparent;padding:5px 11px;border-radius:5px;cursor:pointer}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}button:disabled{opacity:.35;cursor:default}
button:focus-visible,select:focus-visible{outline:2px solid var(--vscode-focusBorder)}
.primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground)}.primary:hover{background:var(--vscode-button-hoverBackground)}
.box,article{border:1px solid var(--vscode-panel-border);border-radius:10px;margin:12px 0;padding:16px 18px}
.box{margin:22px 0 28px;background:var(--vscode-textCodeBlock-background)}
.rank{font-size:14px;font-variant-numeric:tabular-nums;color:var(--vscode-descriptionForeground)}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(205px,100%),1fr));gap:12px 24px;margin:15px 0 8px}
progress[hidden]{display:none}progress{width:100%;height:9px;display:block;accent-color:var(--vscode-textLink-foreground);margin:7px 0 5px}
.high{color:var(--vscode-editorWarning-foreground)}.high progress{accent-color:var(--vscode-editorWarning-foreground)}
footer{margin-top:18px}strong,time{font-variant-numeric:tabular-nums}
</style></head>
<body><main>
<div class="row spread"><span class="tag">RELAY / 0.4</span><button id="refresh">Refresh</button></div>
<h1>Usage &amp; switching</h1>
<p class="dim">Latest local readings across projects. Check the account in each assistant before switching.</p>
<div class="box row spread"><div><h2 id="status">Checking sessions…</h2><small id="detail"></small></div><div class="row"><button class="primary" id="watch">Watch a session</button><button id="stop" hidden>Stop</button></div></div>
<h2>Provider priority</h2><p class="dim">Move your first choice to the top. Choose a switch point for each source. Changes apply to the next watch.</p>
<section id="list"></section>
<footer class="row spread"><button id="setup">Connect usage data</button><small id="updated"></small></footer>
<p class="dim">Unknown usage can still trigger a handoff on a recorded limit error. Priority mode skips providers at their switch point. Cline always requires review. Relay never sends a prompt.</p>
</main>
<script nonce="${nonce}">
const api=acquireVsCodeApi(), $=id=>document.getElementById(id)
let state,signature
const send=(type,more={})=>api.postMessage({type,...more})
for(const key of ['refresh','watch','stop','setup'])$(key).onclick=()=>send(key)
function el(tag,parent,text,cls){
 const n=document.createElement(tag)
 if(text!==undefined)n.textContent=text
 if(cls)n.className=cls
 parent.appendChild(n);return n
}
function remaining(ms){
 const t=Math.ceil(ms/1000),d=Math.floor(t/86400),h=Math.floor(t/3600)%24,m=Math.floor(t/60)%60
 return d?d+'d '+h+'h '+m+'m':(h?h+'h ':'')+m+'m '+t%60+'s'
}
function timer(){
 for(const t of document.querySelectorAll('[data-until]')){
 const ms=Number(t.dataset.until)-Date.now()
 t.textContent=ms>0?(t.dataset.kind==='reset'?'Resets in '+remaining(ms):'Reset time unknown'):'Awaiting a fresh reading'
 if(ms<=0){t.parentElement.querySelector('progress').hidden=true;t.parentElement.querySelector('strong').textContent='—';t.parentElement.className=''}
 }
}
function draw(){
 const {prefs,readings,installed,names,active}=state
 $('status').textContent=active?active.route:'No session watched'
 $('detail').textContent=active?active.detail:'Choose a session to enable one-time failover.'
 $('watch').textContent=active?'Manage watch':'Watch a session'
 $('stop').hidden=!active
 $('updated').textContent='Checked '+new Date().toLocaleTimeString()
 const sig=JSON.stringify([prefs,readings,installed])
 if(sig===signature)return
 signature=sig
 const list=$('list');list.replaceChildren()
 prefs.order.forEach((key,i)=>{
 const r=readings[key],box=el('article',list),head=el('div',box,undefined,'row spread'),name=el('div',head,undefined,'row')
 el('span',name,'0'+(i+1),'rank')
 el('h2',name,names[key])
 if(!installed.includes(key))el('small',name,'Extension unavailable')
 const ctl=el('div',head,undefined,'row'),label=el('label',ctl,'Switch at ')
 const select=el('select',label);select.setAttribute('aria-label',names[key]+' switch point')
 for(let n=50;n<=100;n++){const opt=el('option',select,n+'%');opt.value=n;opt.selected=n===prefs.thresholds[key]}
 select.onchange=()=>send('threshold',{key,value:Number(select.value)})
 for(const dir of [-1,1]){
 const b=el('button',ctl,dir===-1?'↑':'↓');b.title='Move '+names[key]+(dir===-1?' up':' down');b.setAttribute('aria-label',b.title)
 b.disabled=i+dir<0||i+dir>=prefs.order.length;b.onclick=()=>send('move',{key,dir})
 }
 if(!r){el('p',box,'Usage unknown · No local quota reading','dim');return}
 const fields=el('div',box,undefined,'fields')
 for(const w of r.windows){
 const f=el('div',fields,undefined,w.used>=prefs.thresholds[key]?'high':'')
 const line=el('div',f,undefined,'row spread');el('span',line,w.label);el('strong',line,w.used+'% used')
 const progress=el('progress',f);progress.max=100;progress.value=w.used;progress.setAttribute('aria-label',names[key]+' '+w.label)
 const t=el('time',f);t.dataset.until=w.reset||r.time+900000;t.dataset.kind=w.reset?'reset':'unknown'
 if(w.reset)t.title=new Date(w.reset).toLocaleString()
 }
 el('small',box,'Reported '+new Date(r.time).toLocaleString())
 })
 timer()
}
window.addEventListener('message',e=>{state=e.data;draw()})
setInterval(timer,1000)
send('refresh')
</script></body></html>`
}
function open(v, ctx, controller) {
  const panel = v.window.createWebviewPanel(
    'relay.usage',
    'Relay · Usage',
    v.ViewColumn.Active,
    { enableScripts: true, localResourceRoots: [] },
  )
  let closed = false,
    running = false,
    again = false
  async function update() {
    if (closed || !panel.visible) return
    if (running) {
      again = true
      return
    }
    running = true
    try {
      const readings = await controller.snapshot()
      if (!closed)
        await panel.webview.postMessage({
          readings,
          prefs: controller.prefs(),
          installed: controller.installed(),
          names: usage.names,
          active: controller.active(),
        })
    } catch (e) {
      if (!closed) v.window.showWarningMessage('Relay · ' + e.message)
    } finally {
      running = false
      if (again) {
        again = false
        void update()
      }
    }
  }
  let writes = Promise.resolve()
  panel.webview.onDidReceiveMessage((m) => {
    writes = writes
      .then(async () => {
        if (closed) return
        if (m.type === 'watch' || m.type === 'stop' || m.type === 'setup') {
          void v.commands
            .executeCommand(
              'relay.' + (m.type === 'setup' ? 'usageSetup' : m.type),
            )
            .then(update)
          return
        }
        if (usage.keys.includes(m.key)) {
          const p = controller.prefs(),
            i = p.order.indexOf(m.key)
          if (
            m.type === 'move' &&
            [-1, 1].includes(m.dir) &&
            p.order[i + m.dir]
          ) {
            p.order.splice(i, 1)
            p.order.splice(i + m.dir, 0, m.key)
          } else if (
            m.type === 'threshold' &&
            Number.isInteger(m.value) &&
            m.value >= 50 &&
            m.value <= 100
          )
            p.thresholds[m.key] = m.value
          else return
          await ctx.globalState.update('usagePreferences', p)
        }
        await update()
      })
      .catch((e) => v.window.showErrorMessage('Relay · ' + e.message))
  })
  panel.webview.html = page()
  const timer = setInterval(update, 10000)
  panel.onDidChangeViewState(update)
  panel.onDidDispose(() => {
    closed = true
    clearInterval(timer)
  })
  ctx.subscriptions.push(panel)
  return panel
}
module.exports = { page, open }
