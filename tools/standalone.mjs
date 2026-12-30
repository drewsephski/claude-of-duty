// Package the production build so friends can exchange a single file and
// play by room code without a local server.
import { readFileSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const licenses = ['three', 'peerjs', '@msgpack/msgpack', 'eventemitter3', 'peerjs-js-binarypack', 'webrtc-adapter', 'sdp'];
const credits = [
  read('LICENSE'), read('src/assets/README.md'),
  ...licenses.map(name => {
    const file = name === 'webrtc-adapter' ? 'LICENSE.md' : 'LICENSE';
    return name + '\n' + read('node_modules/' + name + '/' + file);
  })
].join('\n\n');

const js = read('dist/game.js').replace(/<\/script/gi, '<\\/script');
const css = read('dist/game.css').replace(/<\/style/gi, '<\\/style');
const html = read('dist/index.html')
  .replace(/<script [^>]*src="\.\/game\.js"><\/script>/, () => `<script type="module">${js}</script>`)
  .replace(/<link [^>]*href="\.\/game\.css">/, () => `<style>${css}</style>`)
  .replace('</body>', () => `<script type="text/plain" id="credits">${credits.replace(/<\/script/gi, '<\\/script')}</script></body>`);
if (!html.includes(js) || !html.includes(css)) throw new Error('Cannot locate the production bundle in dist/index.html');
writeFileSync('dist/Claude-of-Duty.html', html);
console.log('Standalone game written to dist/Claude-of-Duty.html');
