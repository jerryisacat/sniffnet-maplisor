const pages = {home:'网络总览',apps:'应用详情',connections:'连接列表'};
const downColor='#5ae6cc', upColor='#ffae6c';
const state = {
  page:'home', cityTab:'app', app:'', filter:'', city:'', origin:'', mode:'all', globe:false,
  zoom:1,panX:0,panY:0,longitude:162,latitude:20,paused:false,finished:false,
  privacy:false,motion:!matchMedia('(prefers-reduced-motion: reduce)').matches,
  labels:true,range:60,group:'network',drill:'',query:'',protocol:'',sort:'total',asc:false,offset:0
};
const rates = new Map();
const regionNames = new Intl.DisplayNames(['zh-CN'],{type:'region'});
const pageSize = 100;
let snapshot = null;
let flows = [];
let apps = [];
let displayed = [];

function send(action,params={}) {
  window.ipc.postMessage(JSON.stringify({action,...params}));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
}

function privateText(value) { return state.privacy?'••••••':escapeHtml(value) }
// DB-IP Lite generally supplies English names. Prefer native zh-CN when available.
const cityLabels=new Map(Object.entries({
  CN:{Shanghai:'上海',Hangzhou:'杭州',Beijing:'北京',Tianjin:'天津',Guangzhou:'广州',Shenzhen:'深圳',Chengdu:'成都',Wuhan:'武汉',Nanjing:'南京',Chongqing:'重庆',Suzhou:'苏州',Qingdao:'青岛',Xiamen:'厦门',Fuzhou:'福州',Changsha:'长沙',Ningbo:'宁波'},
  US:{'Mountain View':'山景城',Newark:'纽瓦克','New York':'纽约','Los Angeles':'洛杉矶',Chicago:'芝加哥',Dallas:'达拉斯',Seattle:'西雅图','San Jose':'圣何塞','San Francisco':'旧金山',Miami:'迈阿密',Ashburn:'阿什本','Santa Clara':'圣克拉拉',Denver:'丹佛','Washington D.C.':'华盛顿特区'},
  JP:{Tokyo:'东京','Shibuya City':'东京涩谷区',Osaka:'大阪'},SG:{Singapore:'新加坡'},HK:{'Hong Kong':'香港'},
  DE:{'Frankfurt am Main':'法兰克福',Nuremberg:'纽伦堡'},CA:{Toronto:'多伦多',Montreal:'蒙特利尔'},
  IN:{Mumbai:'孟买'},GB:{London:'伦敦'},AU:{Sydney:'悉尼'},FR:{Paris:'巴黎'},AE:{Dubai:'迪拜'},NL:{Amsterdam:'阿姆斯特丹'}
}));
let cityPoints=new Map();
function setCities(points){cityPoints=new Map(Object.entries(points||{}))}
function pointFor(key){return cityPoints.get(key)?.coords||regions[key]}
function cityName(code) {
  const point=cityPoints.get(code);
  if(point){
    const country=regionNames.of(point.country);
    const labels=cityLabels.get(point.country);
    const name=labels && Object.hasOwn(labels,point.name)?labels[point.name]:point.name;
    return name===country?country:`${country} · ${name}`;
  }
  if (code==='local') return '局域网';
  return /^[A-Z]{2}$/.test(code)?regionNames.of(code):'未知位置';
}
function rate(bytes) {
  if (bytes<1000) return `${bytes} B/s`;
  if (bytes<1e6) return `${(bytes/1000).toFixed(1)} KB/s`;
  if (bytes<1e9) return `${(bytes/1e6).toFixed(2)} MB/s`;
  return `${(bytes/1e9).toFixed(2)} GB/s`;
}
function speed(value,key) { return `<span class="${key==='down'?'mint':'amber'}">${rate(value)}</span>` }
function sum(rows,key) {
  if(rows===flows) return snapshot[key];
  return rows.reduce((total,row)=>total+row[key],0);
}
function volume(row) { return row.down+row.up }
function groupBy(rows,key) {
  const groups=new Map();
  for(const row of rows){
    if(!groups.has(row[key])) groups.set(row[key],[]);
    groups.get(row[key]).push(row);
  }
  return groups;
}
function appGroups(rows) {
  return [...groupBy(rows,'app')].map(([app,group])=>({
    app,down:sum(group,'down'),up:sum(group,'up'),count:group.length
  })).sort((first,second)=>volume(second)-volume(first)||first.app.localeCompare(second.app));
}
function mapData() {
  return flows.filter(row=>(!state.filter||row.app===state.filter) &&
    (state.mode==='all'||row.incoming===(state.mode==='down')));
}
function primaryIncoming(group) {
  const down=sum(group,'down'),up=sum(group,'up');
  if(down!==up) return down>up;
  return group.reduce((last,row)=>row.age<last.age?row:last).incoming;
}
function recordRates(data) {
  for(const [second,down,up] of data.samples) rates.set(second,{down,up});
  if(data.second) rates.set(data.second,{down:data.down,up:data.up,apps:new Map(apps.map(group=>[group.app,group]))});
  for(const second of rates.keys()) if(second<=data.second-900) rates.delete(second);
}
function series(rows,key,seconds,count=seconds) {
  return Array.from({length:count},(_,index)=>{
    const second=snapshot.second-Math.round((seconds-1)*(1-index/(count-1)));
    const point=rates.get(second);
    if(!point) return 0;
    if(rows===flows||snapshot.offline) return point[key];
    return point.apps?.get(state.app)?.[key]||0;
  });
}
function badge(app,large=false) {
  const art=Object.hasOwn(appArt,app)?appArt[app]:`<rect x="1" y="1" width="30" height="30" rx="8" fill="#24425c"/><text x="16" y="21" text-anchor="middle" font-size="15" fill="#b9deff">${escapeHtml(Array.from(app)[0]||'?')}</text>`;
  return `<span class="app-badge ${large?'large':''}"><svg viewBox="0 0 32 32" aria-hidden="true">${art}</svg></span>`;
}
function ranking(rows,limit=7) {
  const groups=rows===flows?apps:appGroups(rows);
  if(!groups.length) return '<div class="empty">最近 60 秒暂无连接</div>';
  const peak=Math.max(1,volume(groups[0]));
  return groups.slice(0,limit).map(group=>`<button class="ranking" data-app="${escapeHtml(group.app)}">
    <span class="flex">${badge(group.app)}<span class="truncate">${escapeHtml(group.app)}</span></span>
    <span class="track"><i style="width:${100*group.down/peak}%;background:var(--mint)"></i><i style="width:${100*group.up/peak}%;background:var(--amber)"></i></span>
    ${speed(group.down,'down')}${speed(group.up,'up')}</button>`).join('');
}
function overview() {
  return `<div class="overview">${mapPanel()}<div class="split">${chartPanel()}
    <section class="panel"><div class="between panel-title"><div class="flex"><h2>活跃应用</h2><span class="count" id="app-count"></span></div>
    <button class="link" onclick="go('apps')">查看全部 ${icon('right',14)}</button></div><div id="ranking"></div></section></div></div>`;
}
function cityStats(code){
  const mapped=mapData().filter(row=>pointFor(row.region));
  const rows=mapped.filter(row=>row.region===code);
  const bytes=list=>list.reduce((n,row)=>n+volume(row),0);
  const percent=(part,total)=>total?`${(100*part/total).toFixed(1)}%`:'—';
  const total=bytes(rows),field=state.privacy?'app':state.cityTab;
  const groups=clusters(rows,field).sort((a,b)=>volume(b)-volume(a)||a.label.localeCompare(b.label));
  for(const item of groups)item.share=percent(volume(item),total);
  return {rows,field,groups,total,share:percent(total,bytes(mapped))};
}
function cityTab(field){
  state.cityTab=field;
  get('city-list').scrollTop=0;
  inspectCity(state.city);
}
function cityConnections(button){
  const key=button?.dataset.key;
  const host=key&&state.cityTab==='host'&&!state.privacy;
  go('connections',host||!key?state.filter:key,state.city,'',state.mode,host?key:'');
}
function inspectCity(code) {
  const panel=get('inspector');
  if(!panel)return;
  hover='';
  if(code!==state.city||state.privacy)state.cityTab='app';
  const {rows,groups,share,total,field}=cityStats(code);
  state.city=rows.length?code:'';
  if(!state.city){panel.replaceChildren();paintMap();return}
  const left=nodes.find(node=>node.city===code)?.point[0]>width*.55;
  if(!panel.firstChild||panel.dataset.city!==code){
    panel.dataset.city=code;
    panel.innerHTML=`<section class="inspector city-card ${left?'west-panel':''}">
      <div class="between"><h2 class="truncate">${escapeHtml(cityName(code))}</h2>${action('close','关闭地区面板',"inspectCity('')")}</div>
      <div class="between small" id="city-total"></div>
      <div class="between city-tabs"><div class="flex"><button onclick="cityTab('app')">应用</button><button onclick="cityTab('host')">主机</button></div><span class="dim small">实时速率 · 区内占比</span></div>
      <div id="city-list"></div>
      <button class="btn" id="city-all" onclick="cityConnections()"></button></section>`;
  }
  get('city-total').innerHTML=`<span>占地图流量 <b>${share}</b></span><span>↓ ${speed(sum(rows,'down'),'down')}　↑ ${speed(sum(rows,'up'),'up')}</span>`;
  const [appTab,hostTab]=panel.querySelectorAll('.city-tabs button');
  appTab.setAttribute('aria-pressed',field==='app');hostTab.setAttribute('aria-pressed',field==='host');
  hostTab.disabled=state.privacy;hostTab.title=state.privacy?'隐藏地址时不可用':'按主机名或 IP 查看';
  const list=get('city-list'),scroll=list.scrollTop;
  list.innerHTML=groups.map(item=>{
    const name=escapeHtml(item.label);
    return `<button class="city-row" data-key="${name}" onclick="cityConnections(this)">
      <span class="truncate" title="${name}">${name}</span><span>${rate(volume(item))}</span><b>${item.share}</b>
      <i style="width:${total?100*volume(item)/total:0}%"></i></button>`;
  }).join('');
  list.scrollTop=scroll;
  get('city-all').textContent=`查看近 60 秒连接 · ${rows.length} 条 ›`;
  paintMap();
}
function appDetail() {
  const rows=flows.filter(row=>row.app===state.app);
  const list=apps.map(group=>`<button data-app="${escapeHtml(group.app)}" class="${group.app===state.app?'selected':''}">
    ${badge(group.app)}<span class="grow truncate">${escapeHtml(group.app)}<small>${group.count} 条连接</small></span><strong>${rate(volume(group))}</strong></button>`).join('');
  if(!state.app) return '<div class="empty">最近 60 秒暂无应用流量</div>';
  const groups=groupBy(rows,'domain');
  const hosts=[...groups].map(([domain,group])=>`<button class="hosts" data-host="${escapeHtml(domain)}">
    <span>${privateText(domain)}</span><span>${escapeHtml(cityName(group[0].region))}</span><span>${group.length}</span>
    ${speed(sum(group,'down'),'down')}${speed(sum(group,'up'),'up')}${icon('right',14)}</button>`).join('');
  const located=rows.some(row=>pointFor(row.region));
  return `<div class="applications"><section class="app-list"><h2 class="flex">应用 <span class="count">${apps.length}</span></h2>${list}</section>
    <section class="app-detail"><div class="between"><div class="cluster">${badge(state.app,true)}<div><h2>${escapeHtml(state.app)}</h2>
    <div class="dim small">${rows.length} 条连接 · ${groups.size} 个主机</div></div></div>
    <button class="btn" ${located?'':'disabled'} onclick="go('home',state.app)">${icon('atlas',16)}在首页地图查看</button></div>
    <div class="metrics" id="metrics">${metrics(rows)}</div><div class="box">${chartPanel()}</div>
    <div class="between head-row"><h2>远端主机</h2><button class="link" onclick="go('connections',state.app)">查看连接 ${icon('right',14)}</button></div>
    <div class="box"><div class="hosts heads"><span>主机名</span><span>位置</span><span>连接数</span><span>接收</span><span>发送</span></div>${hosts}</div>
    ${located?'':'<p class="dim small head-row">本地和未定位的连接只在列表中显示。</p>'}</section></div>`;
}
const networks = [
  ['Tailscale',['tailscale.com','tailscale.io','ts.net']],
  ['Google Cloud',['googleusercontent.com','cloud.goog','run.app','appspot.com']],
  ['Google',['google.com','google.internal','googleapis.com','gstatic.com','1e100.net','googlevideo.com','google.net','googleapis.cn']],
  ['AWS',['amazonaws.com','amazonaws.com.cn','cloudfront.net']],
  ['Linode',['linodeusercontent.com','linode.com']],
  ['Cloudflare',['cloudflare.com','cloudflare.net','cloudflare-dns.com','one.one.one.one']],
  ['GitHub',['github.com','githubusercontent.com','githubassets.com']]
];
function hostname(row){return (row.domain||row.ip||'').toLowerCase().replace(/\.$/,'')}
function remoteNetwork(row){
  const host=hostname(row);
  return networks.find(([,zones])=>zones.some(zone=>host===zone||host.endsWith('.'+zone)))?.[0]||'其他';
}
function serviceGroup(row){
  return /^(tailscaled|tailscale)$/i.test(row.app)?'Tailscale':remoteNetwork(row);
}
function clusters(rows,field){
  return [...groupBy(rows,field)].map(([label,group])=>({
    label,count:group.length,down:sum(group,'down'),up:sum(group,'up')
  }));
}
function switchGroup(key){state.drill='';refine('group',key)}
function openGroup(index){refine('drill',displayed[index].label)}
function connections() {
  return `<div class="connections"><div class="flex filters"><label class="field flex">${icon('search',17)}
    <input type="search" id="query" placeholder="搜索应用、服务商、域名、IP 或端口" aria-label="搜索连接" oninput="refine('query',this.value)"></label>
    <select id="filter" aria-label="全部应用" onchange="refine('filter',this.value)"></select>
    <select id="city" aria-label="全部位置" onchange="refine('city',this.value)"></select>
    <select id="protocol" aria-label="全部协议" onchange="refine('protocol',this.value)"></select>
    <button class="link" onclick="go('connections')">重置</button></div>
    <div class="groupbar flex"><select id="group" aria-label="连接分组" onchange="switchGroup(this.value)">
      <option value="network">按服务商</option><option value="app">按应用</option>
      <option value="host" ${state.privacy?'disabled':''}>按主机名</option><option value="">不分组</option></select>
      <div id="group-info" class="small dim"></div></div>
    <div class="table-wrap" id="table"></div><div class="footer between dim small" id="summary"></div></div>`;
}
function refine(key,value){ state[key]=value;state.offset=0;refreshTable(true) }
function sortBy(key){ state.asc=state.sort===key?!state.asc:false;refine('sort',key) }
function filterOptions(key,field,label) {
  const select=get(key);
  const values=new Set(flows.map(row=>row[field]));
  if(state[key])values.add(state[key]);
  const options=[...values].sort(key==='city'?(a,b)=>cityName(a).localeCompare(cityName(b),'zh-CN'):undefined);
  const identity=JSON.stringify(options);
  if(select.dataset.options!==identity){
    select.replaceChildren(new Option(label,''),...options.map(value=>new Option(key==='city'?cityName(value):value,value)));
    select.dataset.options=identity;
  }
  select.value=state[key];
}
function address(ip,port) {
  const host=ip.includes(':')?`[${ip}]`:ip;
  return `${privateText(host)}${port==null?'':':'+port}`;
}
function refreshTable(reset=false) {
  filterOptions('filter','app','全部应用');filterOptions('city','region','全部位置');filterOptions('protocol','protocol','全部协议');
  const query=state.query.toLowerCase().trim();
  const rows=flows.filter(row=>{
    if(state.filter&&row.app!==state.filter||state.city&&row.region!==state.city||state.protocol&&row.protocol!==state.protocol)return false;
    if(state.mode!=='all'&&row.incoming!==(state.mode==='down'))return false;
    if(state.drill&&row[state.group]!==state.drill)return false;
    return [row.app,row.network,row.service,row.protocol,cityName(row.region),row.port,...(state.privacy?[]:[row.ip,row.source,row.domain])].join(' ').toLowerCase().includes(query);
  });
  get('group').value=state.group;
  const grouping=state.group&&!state.drill;
  const list=grouping?clusters(rows,state.group):rows;
  const tips={network:'按应用和主机名推断 · Tailscale 隧道优先',app:'按进程或系统服务归类',host:'未解析的主机按 IP 归类'};
  get('group-info').innerHTML=state.drill?
    `<button class="link" onclick="refine('drill','')">${icon('left',14)}全部分组</button><span class="truncate">${escapeHtml(state.drill)}</span>`:
    (tips[state.group]||'逐条显示单向连接');
  if(state.mode!=='all')get('group-info').insertAdjacentHTML('afterbegin',
    `<button class="link" onclick="refine('mode','all')">仅${state.mode==='down'?'接收':'发送'} ×</button>`);
  const score=row=>state.sort==='total'?volume(row):row[state.sort];
  list.sort((first,second)=>(score(first)-score(second))*(state.asc?1:-1)||
    (grouping?first.label.localeCompare(second.label):first.ip.localeCompare(second.ip)||first.source-second.source));
  const sortable=(key,label)=>`<button onclick="sortBy('${key}')">${label} ${state.sort===key?(state.asc?'↑':'↓'):icon('sort',13)}</button>`;
  if(state.offset>=list.length)state.offset=0;
  displayed=list.slice(state.offset,state.offset+pageSize);
  const table=get('table');
  const scroll=reset?0:table.scrollTop;
  const groupedHeader=`<div class="group-line heads"><span>${{network:'服务商',app:'应用',host:'主机名'}[state.group]}</span><span>连接数</span>${sortable('down','接收')}${sortable('up','发送')}<span></span></div>`;
  const groupedRows=displayed.length&&grouping?displayed.map((row,index)=>`<button class="group-line" onclick="openGroup(${index})">
    <span class="truncate" title="${escapeHtml(row.label)}">${escapeHtml(row.label)}</span><span class="dim">${row.count}</span>
    ${speed(row.down,'down')}${speed(row.up,'up')}${icon('right',14)}</button>`).join(''):'';
  table.innerHTML=groupedRows?groupedHeader+groupedRows:`<div class="table-line heads"><span>应用</span><span>主机名</span><span>远端地址</span><span>位置</span><span>协议</span><span>服务</span>${sortable('down','接收')}${sortable('up','发送')}<span></span></div>`+
    (displayed.length?displayed.map((row,index)=>`<button class="table-line" onclick="showFlow(${index})"><span class="flex truncate">${badge(row.app)}${escapeHtml(row.app)}</span>
    <span class="truncate">${privateText(row.domain)}</span><span class="mono truncate">${address(row.ip,row.port)}</span><span class="truncate">${escapeHtml(cityName(row.region))}</span>
    <span class="dim">${escapeHtml(row.protocol)}</span><span class="dim truncate">${escapeHtml(row.service)}</span>${speed(row.down,'down')}${speed(row.up,'up')}${icon('right',14)}</button>`).join(''):
    '<div class="empty">最近 60 秒没有符合条件的连接<button class="btn" onclick="go(\'connections\')">清空筛选</button></div>');
  table.scrollTop=scroll;
  const pagination=list.length<=pageSize?'':`<span class="flex"><button ${state.offset?'':'disabled'} onclick="state.offset-=pageSize;refreshTable(true)">${icon('left',15)}</button>
    ${state.offset/pageSize+1} / ${Math.ceil(list.length/pageSize)}<button ${state.offset+pageSize>=list.length?'disabled':''} onclick="state.offset+=pageSize;refreshTable(true)">${icon('right',15)}</button></span>`;
  get('summary').innerHTML=`<span>近 60 秒 · ${grouping?list.length+' 组 · ':''}${rows.length} / ${flows.length} 条连接</span>${pagination}<span class="cluster">${speed(sum(rows,'down'),'down')}${speed(sum(rows,'up'),'up')}</span>`;
}

function closeDrawer() {
  get('overlay').replaceChildren();
  for(const element of document.querySelectorAll('aside,header,#page'))element.inert=false;
}
function drawer(title,content) {
  get('overlay').innerHTML=`<div class="shade" onclick="if(event.target===this)closeDrawer()"><section class="drawer" role="dialog" aria-modal="true" aria-label="${title}">
    <div class="between"><h2>${title}</h2>${action('close','关闭','closeDrawer()')}</div>${content}</section></div>`;
  for(const element of document.querySelectorAll('aside,header,#page'))element.inert=true;
  get('overlay').querySelector('button').focus({preventScroll:true});
}
function item(label,value){return `<div class="item between"><span class="dim">${label}</span><span>${value}</span></div>`}
function showFlow(index) {
  const row=displayed[index];
  drawer('连接快照',`<div class="cluster head-row">${badge(row.app,true)}<h3>${escapeHtml(row.app)}</h3></div>
    <div class="endpoint"><div class="flex">${icon('monitor')}本机 <span class="mono dim">${address(row.local,row.source)}</span></div>
    <span class="arrow">${row.incoming?'↑ 接收':'↓ 发送'}</span><div class="flex">${icon('pin')}${escapeHtml(cityName(row.region))} <span class="mono dim">${address(row.ip,row.port)}</span></div></div>
    ${item('应用依据',row.probe?'ICMP 协议分类 · 含控制与差错通知':row.attribution==='systemd'?'系统服务 · 套接字归属':row.app==='未识别应用'?'未匹配到进程或服务':snapshot.offline?'离线文件':row.app==='其他流量'?'非应用流量':'采集进程')}
    ${item('服务商分组',escapeHtml(row.network))}${item('远端网络（主机名推断）',escapeHtml(remoteNetwork(row)))}
    ${item('主机名',privateText(row.domain))}${item('协议 / 服务',escapeHtml(row.protocol+' · '+row.service))}${item('最后活动',row.age?`${row.age} 秒前`:'本秒')}
    ${item('接收速率',speed(row.down,'down'))}${item('发送速率',speed(row.up,'up'))}
    <div class="cluster"><button class="btn" data-app="${escapeHtml(row.app)}">应用详情</button>${pointFor(row.region)?`<button class="btn" id="locate-flow">${icon('atlas',16)}在首页地图查看</button>`:''}</div>`);
  if(get('locate-flow'))get('locate-flow').onclick=()=>go('home',row.app,row.region);
}
function toggleSetting(key,button) {
  state[key]=!state[key];button.classList.toggle('on',state[key]);button.setAttribute('aria-checked',String(state[key]));buildMap();restartAnimation();
}
function locationSelect(id) {
  const options=Object.keys(regions).sort((first,second)=>cityName(first).localeCompare(cityName(second),'zh-CN'));
  return `<select id="${id}" aria-label="本机位置" onchange="state.origin=this.value;resetMap()"><option value="">${window.liveView?'自动 · 服务器公网 IP':'仅示意位置'}</option>${options.map(code=>`<option value="${code}" ${state.origin===code?'selected':''}>${cityName(code)} · ${code}</option>`).join('')}</select>`;
}
function showInfo(type) {
  if(type==='settings'){
    const setting=(key,label)=>item(label,`<button role="switch" aria-label="${label}" aria-checked="${state[key]}" class="switch ${state[key]?'on':''}" onclick="toggleSetting('${key}',this)"><i></i></button>`);
    drawer('显示设置',`${setting('motion','流动光轨')}${setting('labels','地区名称')}${item('本机位置',locationSelect('position'))}<button class="btn" onclick="resetMap();closeDrawer()">复位地图</button>`);
  }else if(type==='location' && window.liveView){
    const origin=window.liveView.origin;
    const info=origin?`${privateText(origin.ip)} · ${escapeHtml(origin.city)} · ${cityName(origin.country)}`:'未定位';
    drawer('数据源与位置',`${item('数据源',privateText(snapshot.source))}${item('服务器出口',info)}${item('本机位置',locationSelect('position'))}<p>自动位置按服务器公网 IP 估算，不是浏览器的位置。连线并非实际路由。暂停仅影响本页显示。${snapshot.cities?'远端城市为 IP 估算，缺失时按国家或地区显示。<br><a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a>':''}</p>`);
  }else if(type==='location'){
    drawer('数据源与位置',`${item('数据源',privateText(snapshot.source))}${item('本机位置',locationSelect('position'))}<p>本机默认为示意点，可手动选择地区。远端使用本地 IP 数据库估算，弧线不代表实际路由。</p><button class="btn" onclick="send('stop')">停止并切换数据源</button>`);
  }else drawer('关于 Maplisor',`<div class="article"><p>速率按每秒流量统计。每条单向连接自最后一次出现起保留 60 秒。静止的线表示本秒没有流量。</p><p>本地和未知位置的连接仍计入列表。隐藏地址只遮挡文字，不改变地图位置。</p><p>文件视图显示抓包末尾的 60 秒，速率取最后一个采集秒。文件不包含应用名称。</p><div class="mono">Map · Natural Earth<br>Network · Sniffnet<br>IP geolocation by MaxMind</div></div>`);
}
function updateBar() {
  get('title').textContent=pages[state.page];
  get('navigation').innerHTML=Object.keys(pages).map((key,index)=>`<button class="${state.page===key?'selected':''}" onclick="go('${key}')">${icon(key,21)}${['总览','应用','连接'][index]}</button>`).join('');
  get('tools').innerHTML=action('info','关于与使用说明',"showInfo('about')")+action('settings','显示设置',"showInfo('settings')");
  const status=state.finished?'文件末尾':state.paused?'已暂停':snapshot.offline?'正在导入':snapshot.second?'监测中':'等待流量';
  get('controls').innerHTML=`<span class="status"><i class="dot ${state.paused||state.finished?'amber':'live'}"></i>${status}</span><span class="sep"></span>
    <button class="network" title="数据源与位置" onclick="showInfo('location')">${icon(snapshot.offline?'pulse':'wifi',17)}<span class="truncate">${privateText(snapshot.source)}</span></button>
    <span class="sep"></span>${action(state.privacy?'hidden':'eye',state.privacy?'显示地址':'隐藏地址文字','togglePrivacy()',state.privacy)}
    ${state.finished?'':`<button class="run" onclick="send('pause')">${icon(state.paused?'play':'pause',14)}${state.paused?'继续':'暂停'}</button>`}
    ${window.liveView?'':`<button class="btn small" onclick="send('stop')">${state.finished?'切换来源':'停止'}</button>`}`;
}
function togglePrivacy(){
  state.privacy=!state.privacy;state.query='';state.offset=0;
  if(state.privacy&&state.group==='host'){state.group='network';state.drill=''}
  render();
}
function go(page,filter='',city='',query='',mode='all',host='') {
  if(!snapshot)return;
  closeDrawer();
  Object.assign(state,{page,filter,city,query,group:host?'host':filter||city||query?'':'network',drill:host,protocol:'',sort:'total',asc:false,offset:0,mode,globe:false,zoom:1,panX:0,panY:0,longitude:162,latitude:20});
  const coords=baseCoords();
  if(coords)[state.longitude,state.latitude]=coords;
  get('page').scrollTop=0;
  render();
}
function render() {
  cancelAnimationFrame(frame);drag=null;hover='';updateBar();
  get('page').innerHTML=({home:overview,apps:appDetail,connections})[state.page]();
  if(get('query'))get('query').value=state.query;
  if(get('map'))bindMap();
  refresh(false);
}
function refresh(update=true) {
  if(update)updateBar();
  if(state.page==='connections'){refreshTable();return}
  if(state.page==='apps'&&update){
    const scroll=get('page').scrollTop, list=document.querySelector('.app-list')?.scrollTop||0;
    get('page').innerHTML=appDetail();get('page').scrollTop=scroll;
    if(document.querySelector('.app-list'))document.querySelector('.app-list').scrollTop=list;
  }
  if(state.page==='home'){
    get('metrics').innerHTML=metrics(flows);get('app-count').textContent=apps.length;get('ranking').innerHTML=ranking(flows,5);
  }
  drawChart();
  if(get('map')){
    if(update)buildMap();
    refreshMapDetails();
  }
}
function refreshMapDetails() {
  if(state.city)inspectCity(state.city);
  const hint=get('map-hint');
  hint.textContent=mapData().some(row=>pointFor(row.region))?'':!snapshot.second?'等待首个数据包…':'近 60 秒暂无可定位的连接';
}
function chooseSource({adapters,preferred,error}) {
  cancelAnimationFrame(frame);closeDrawer();snapshot=null;flows=[];apps=[];displayed=[];rates.clear();
  for(const id of ['navigation','tools','controls'])get(id).replaceChildren();
  get('title').textContent='选择数据源';
  const permission=/permission|not permitted|access denied|privileges/i.test(error||'');
  get('page').innerHTML=`<div class="chooser"><section class="box source-card"><span class="mint">${icon('atlas',34)}</span>
    <h2>查看网络连接</h2><p>选择网络接口开始监测，或打开已有的抓包文件。</p>
    ${error?`<div role="alert">${escapeHtml(error)}${permission?'<br>当前用户没有抓包权限。请检查系统或容器的抓包权限，或导入 PCAP。':''}</div>`:''}
    ${item('网络接口','<select id="adapter" aria-label="网络接口"></select>')}${item('本机位置',locationSelect('anchor'))}
    <div class="cluster"><button class="btn primary" ${adapters.length?'':'disabled'} onclick="send('adapter',{name:get('adapter').value})">开始监测</button><button class="btn" onclick="send('import')">打开 PCAP</button></div>
    <p class="small">不自动定位本机。远端位置按国家或地区估算。</p></section></div>`;
  get('adapter').replaceChildren(...adapters.map(name=>new Option(name,name,false,name===preferred)));
}
function displayFlow(row){
  const probe=/^ICMP(?:v[46])?$/i.test(row.protocol);
  return {...row,probe,app:probe?'网络探测':row.app,service:probe?'网络探测':row.service,
    region:cityPoints.has(row.cityKey)?row.cityKey:row.region,
    network:serviceGroup(row),host:hostname(row),down:row.incoming?row.bytes:0,up:row.incoming?0:row.bytes};
}
window.receive=(event,data)=>{
  if(event==='choose'){chooseSource(data);return}
  if(event==='start'){rates.clear();state.app=''}
  const pauseChanged=state.paused!==data.paused||state.finished!==data.finished;
  snapshot=data;state.paused=data.paused;state.finished=data.finished;
  setCities(data.cities);
  flows=data.flows.map(displayFlow);
  apps=appGroups(flows);recordRates(data);
  if(!state.app)state.app=apps[0]?.app||'';
  if(event==='start')go('home');else refresh();
  if(pauseChanged)restartAnimation();
};
document.addEventListener('click',event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.dataset.app){state.app=button.dataset.app;go('apps')}
  if(button.dataset.host)go('connections',state.app,'',state.privacy?'':button.dataset.host);
});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||!snapshot)return;
  if(get('overlay').firstChild)closeDrawer();else if(state.city&&get('map'))inspectCity('');else if(state.page!=='home')go('home');else resetMap();
});
window.addEventListener('resize',()=>{if(get('map'))scheduleMap();drawChart()});
send('ready');
