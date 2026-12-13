// Run with node --test web/test_dashboard.js (no npm dependencies).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = __dirname+'/../src/maplisor/ui/';
const context = vm.createContext({
  window:{ipc:{postMessage(){}},addEventListener(){}}, document:{addEventListener(){}},
  matchMedia:()=>({matches:false}), icon:()=>'', action:()=>'', metrics:()=>'', appArt:{}
});
const run = code=>vm.runInContext(code,context);
run(fs.readFileSync(ui+'map.js','utf8').split('function mapPanel(').pop().replace(/^/, 'function mapPanel('));
run(fs.readFileSync(ui+'dashboard.js','utf8'));

test('two cities in one country have distinct points, with country fallback',()=>{
  run(`setCities({CN_1:{country:'CN',name:'Shanghai',coords:[121.47,31.23]},CN_2:{country:'CN',name:'Hangzhou',coords:[120,30]}})`);
  assert.equal(run("cityName('CN_1')"),'中国 · 上海');
  assert.equal(run("cityName('CN_2')"),'中国 · 杭州');
  assert.equal(run("cityName('CN')"),'中国');
  assert.equal(run("pointFor('CN_1')[0]"),121.47);
  run('setCities({})');
});

test('only the overview has a map, including app focus',()=>{
  assert.equal(run('Object.keys(pages).join()'),'home,apps,connections');
  assert.match(run('mapPanel()'),/id="map"/);
  assert.doesNotMatch(run('mapPanel()'),/沉浸地图/);
  assert.match(run(`state.filter='Example';mapPanel()`),/Example/);
  run(`state.filter=''`);
});

test('service labels use DNS boundaries and keep tunnel ownership distinct',()=>{
  const label=(app,domain)=>run(`serviceGroup(${JSON.stringify({app,domain})})`);
  assert.equal(label('demo','WWW.GOOGLE.COM.'),'Google');
  assert.equal(label('demo','metadata.google.internal'),'Google');
  assert.equal(label('demo','demo.googleapis.com'),'Google');
  assert.equal(label('demo','derp20.tailscale.com'),'Tailscale');
  assert.equal(label('tailscaled','192.0.2.1'),'Tailscale');
  assert.equal(label('tailscaled','host.googleusercontent.com'),'Tailscale');
  assert.equal(label('demo','host.googleusercontent.com'),'Google Cloud');
  for(const name of ['notgoogle.com','google.com.example.org','192.0.2.1','nottailscale.com'])
    assert.equal(label('demo',name),'其他');
});

test('aggregate after filtering, count directions and group by exact hostname or app',()=>{
  run(`flows=[{app:'demo',domain:'A.google.com',down:5,up:0},
              {app:'demo',domain:'a.google.com.',down:0,up:9},
              {app:'other',domain:'b.google.com',down:3,up:0}]
       .map(row=>({...row,network:serviceGroup(row),host:hostname(row)}))`);
  assert.match(run('connections()'),/按主机名/);
  assert.equal(run(`clusters(flows,'network').length`),1);
  assert.equal(run(`clusters(flows,'host').length`),2);
  assert.equal(run(`clusters(flows,'app').length`),2);
  assert.equal(run(`JSON.stringify(clusters(flows.slice(0,2),'network')[0])`),
               JSON.stringify({label:'Google',count:2,down:5,up:9}));
});

test('city shares use mapped traffic and respect direction, app, privacy and idle rows',()=>{
  run(`setCities({a:{coords:[0,1]},b:{coords:[1,1]}});globalThis.regions={};
       flows=[['a','one','host',30,0],['a','two','host',0,10],['b','one','else',10,0],['local','one','private',50,0]]
        .map(([region,app,host,down,up])=>({region,app,host,down,up,incoming:down>0}))`);
  assert.equal(run(`cityStats('a').share`),'80.0%');
  assert.equal(run(`cityStats('a').groups[0].share`),'75.0%');
  assert.equal(run(`state.cityTab='host';cityStats('a').groups.length`),1);
  assert.equal(run(`state.privacy=true;cityStats('a').groups[0].label`),'one');
  assert.equal(run(`state.mode='down';cityStats('a').share`),'75.0%');
  assert.equal(run(`state.mode='all';state.filter='two';cityStats('a').share`),'100.0%');
  assert.equal(run(`flows.forEach(r=>{r.down=r.up=0});cityStats('a').groups[0].share`),'—');
});

test('network probes stay separate from ordinary traffic to the same city',()=>{
  run(`globalThis.mixed=['ICMPv4','ICMPv6','TCP','UDP','ARP'].map(protocol=>displayFlow({
    protocol,app:'其他流量',region:'CN',ip:'192.0.2.1',service:'-',bytes:4,incoming:true}))`);
  assert.equal(run(`mixed.map(r=>r.app).join()`),'网络探测,网络探测,其他流量,其他流量,其他流量');
  assert.equal(run(`mixed[0].protocol`),'ICMPv4');
  assert.equal(run(`mixed.filter(r=>r.probe).length`),2);
  assert.equal(run(`mixed.reduce((n,r)=>n+volume(r),0)`),20);
});

test('separate canvases for terrain, routes and animation',()=>{
  assert.equal(run(`(mapPanel().match(/<canvas/g)||[]).length`),3);
});

test('animation follows frame timestamps, stops when hidden and coalesces input',()=>{
  const source=fs.readFileSync(ui+'map.js','utf8');
  let draws=0, builds=0;
  const queue=new Map(); let id=0;
  const env=vm.createContext({
    document:{hidden:false,addEventListener(){}},get:()=>({}),state:{motion:true},
    frame:0,elapsed:0,lastFrame:0,performance:{now:()=>0},
    requestAnimationFrame:fn=>{queue.set(++id,fn);return id},cancelAnimationFrame:key=>queue.delete(key),
    paintMap:()=>draws++,buildMap:()=>builds++
  });
  vm.runInContext(source.slice(source.indexOf('function animate('),source.indexOf('function resetMap(')),env);
  const tick=t=>{const batch=[...queue.values()];queue.clear();batch.forEach(fn=>fn(t))};
  env.restartAnimation();tick(8);tick(16);tick(24);
  assert.equal(draws,3);
  env.document.hidden=true;tick(32);assert.equal(queue.size,0);
  env.document.hidden=false;env.state.paused=true;
  env.scheduleMap();env.scheduleMap();tick(40);
  assert.equal(builds,1);assert.equal(queue.size,0);
});
