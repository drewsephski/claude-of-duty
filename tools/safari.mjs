// macOS only. Run the same production page and sampler without changing
// Safari settings. A fitted viewport measures backing pixels, not scanout.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { sample, report } from './measurement.mjs';
import { installTraversal } from './traversal.mjs';
import { installStalls, monitorPaging } from './stalls.mjs';

if (process.platform !== 'darwin') throw new Error('Requires Safari on macOS');
const game = await readFile(process.env.GAME_FILE || 'dist/Claude-of-Duty.html');
const [width,height] = process.env.PANEL ? [2560,1664] : [2880,1800];
const duration = Number(process.env.DURATION || 30);
if (!(duration > 0 && duration <= 120)) throw new Error('Use 1–120 seconds for this foreground check');
const token = '/' + randomUUID();
let critical = false;
const stop = await monitorPaging(() => { critical = true; });
const page = `<!doctype html><meta charset="utf-8"><title>Retina gameplay check</title>
<style>body{margin:0;background:#111;color:white;font:16px system-ui}iframe{border:0;transform-origin:0 0}</style>
<iframe title="Production game"></iframe>
<script>
const frame = document.querySelector('iframe');
frame.width = ${width} / devicePixelRatio;
frame.height = ${height} / devicePixelRatio;
const scale = Math.min(1,innerWidth/frame.width,innerHeight/frame.height);
frame.style.transform = 'scale('+scale+')';
async function run() {
  // Measure this window's idle callback cadence before loading any game JS.
  const idle = [];
  for (let i = 0; i <= 90; i++) idle.push(await new Promise(resolve => requestAnimationFrame(resolve)));
  const idleHz = 90000 / (idle[90] - idle[0]);
  const start = performance.now();
  frame.src = '${token}/game?quality=3&dynres=0';
  await new Promise(resolve=>frame.onload=resolve);
  const w = frame.contentWindow;
  while (!w.__ready) {
    if (performance.now() - start > 90000) throw Error('Startup timed out');
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  w.readyMs = performance.now()-start;
  w.displayInfo = { width:innerWidth,height:innerHeight,dpr:devicePixelRatio,scale,idleHz,ua:navigator.userAgent };
  // Safari can initially focus the outer page while loading the frame.
  // A pause during sampling invalidates the run.
  frame.focus();
  w.document.body.tabIndex = -1;
  w.document.body.focus();
  await new Promise(resolve => requestAnimationFrame(resolve));
  const g = w.__game;
  // Match the WebDriver branch of Input.requestLock. Scripted steering
  // does not need the desktop cursor or permission to enter fullscreen.
  g.input.requestLock = async function() { this.active = true; };
  g.startMatch();
  g.player.spawnProtect = 1e9;
  g.match.scoreLimit = Math.max(g.match.scoreLimit, ${duration} * 2);
  if (!${!!process.env.COLD}) await new Promise(resolve=>setTimeout(resolve,5100));
  const poll = setInterval(async()=>{
    try { if (!(await fetch('${token}/health')).ok) w.stopBenchmark = 'Critical memory pressure'; }
    catch { w.stopBenchmark = 'Sampler closed'; }
  },2000);
  try {
    w.installTraversal();
    w.installStalls();
    return await w.sample({width:${width},height:${height},duration:${duration}});
  } finally { clearInterval(poll); }

}
run().catch(e=>({error:String(e)})).then(async data=>{
  frame.remove();
  document.body.textContent = data.error || 'Gameplay check finished. This tab can be closed.';
  await fetch('${token}/report',{method:'POST',body:JSON.stringify(data)});
});
</script>`;

let resolve, reject;
const done = new Promise((yes,no) => { resolve = yes; reject = no; });
const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  const path = req.url.split('?')[0];
  if (path === token || path === token+'/game') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    if (path === token) return res.end(page);
    res.write(game);
    return res.end(`<script>${installTraversal}\n${installStalls}\n${sample}</script>`);
  }
  if (path === token+'/health') return res.writeHead(critical ? 503 : 200).end();
  if (path === token+'/report' && req.method === 'POST') {
    try {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8e6) throw Error('Unexpected report size');
      }
      const result = JSON.parse(body);
      res.end();
      resolve(result);
    } catch (error) { res.writeHead(400).end(); reject(error); }
    return;
  }
  res.writeHead(404).end();
});
const timeout = setTimeout(() => reject(Error('Safari did not return a sample')), (125+duration)*1000);
try {
  server.on('error', reject).listen(0, '127.0.0.1', () => {
    execFile('open', ['-a','Safari','http://127.0.0.1:'+server.address().port+token], e => { if(e) reject(e); });
  });
  const result = await done;
  if (result.error) throw Error(result.error);
  result.paging = await stop();
  const data = { mode:'safari', ...report(result) };
  console.log(JSON.stringify(data));
  if (process.env.REPORT) await writeFile(process.env.REPORT,JSON.stringify([data],null,2));
  if (data.stopped || data.native !== data.frames || data.unfocused || data.hidden) process.exitCode = 1;
} finally {
  clearTimeout(timeout);
  server.close();
}
