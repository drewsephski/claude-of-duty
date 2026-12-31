// Diagnostic counterfactuals on a frozen gameplay frame. Never enable these
// substitutions in the game. Blank pixels change overdraw and tile resolves.
import { chromium } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
process.env.GAME_FRAME_LIMIT = 'browser';
if (process.platform === 'darwin') process.env.GAME_ANGLE = 'metal';
const { default: config } = await import('../playwright.config.js');
const browser = await chromium.launch(config.use.launchOptions);
try {
  const page = await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2});
  const url = pathToFileURL(process.env.GAME_FILE || 'dist/Claude-of-Duty.html');
  await page.goto(url+'?auto=1&quality=3&dynres=0');
  await page.waitForFunction(()=>window.__ready,null,{timeout:120000});
  const results = await page.evaluate(async () => {
    const g=window.__game, h=window.__harness, r=g.renderer, graph=g.graph, gl=r.getContext();
    const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext || graph.renderWidth!==2880 || graph.renderHeight!==1800) throw new Error('Native GPU timers required');
    g.loop.stop();
    const raf=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const samples={}, pool=[], pending=[];
    const render=r.render, shadow=graph.shadows.render, sky=graph.sky.renderSky, post=graph.compositePass.render;
    const leaves=g.world.meshes.filter(m=>m.name==='foliage');
    const skip=()=>{};
    let mode='base';
    r.render=function(scene,camera) {
      if (mode==='street' && scene===g.scenes.world && camera===g.camera) return;
      return render.call(this,scene,camera);
    };
    function configure(label) {
      mode=label;
      graph.shadows.render=label==='shadows'?skip:shadow;
      graph.sky.renderSky=label==='sky'?skip:sky;
      graph.compositePass.render=label==='composite'?skip:post;
      graph.quality.bloom=label!=='bloom';
      for(const mesh of leaves)mesh.visible=label!=='foliage';
      r.setOpaqueSort(label==='front' ? (a,b)=>a.groupOrder-b.groupOrder||a.renderOrder-b.renderOrder||
        a.z-b.z||a.id-b.id : null);
    }
    function poll() {
      const disjoint=gl.getParameter(ext.GPU_DISJOINT_EXT);
      while(pending.length && (disjoint || gl.getQueryParameter(pending[0].query,gl.QUERY_RESULT_AVAILABLE))) {
        const {query,label}=pending.shift();
        if(!disjoint) (samples[label]??=[]).push(gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6);
        pool.push(query);
      }
    }
    const order=['base','front','shadows','composite','sky','bloom','street','foliage','base'];
    for (const x of [2,-3]) {
      h.teleport(x,.2,-16);
      h.aimAt(0,1,15);
      g._render(1/60,1);
      for(const label of x>0?order:order.slice().reverse()) {
        configure(label);
        for(let i=0;i<48;i++) {
          await raf();
          poll();
          const q=i>=8 && pending.length<12 && (pool.pop()||gl.createQuery());
          if(q) gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
          graph.render(g.camera,g.vmCamera,g.scenes,1/60,{time:g.time});
          if(q){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push({query:q,label});}
        }
      }
    }
    for(let i=0;i<24 && pending.length;i++){await raf();poll();}
    for(const q of pool) gl.deleteQuery(q);
    return samples;
  });
  for(const [label,a] of Object.entries(results)) {
    a.sort((a,b)=>a-b);
    console.log(label,a.length,...[.5,.95].map(f=>a[Math.ceil(f*a.length)-1].toFixed(3)));
  }
  if(process.env.REPORT)await writeFile(process.env.REPORT,JSON.stringify(results));
} finally {await browser.close();}
