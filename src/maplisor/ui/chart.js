function spark(rows,key){const values=series(rows,key,36,48),peak=Math.max(...values,1);const color=key==='down'?downColor:upColor;const path=values.map((value,index)=>`${index*2},${(30-value/peak*27).toFixed(1)}`).join(' ');return `<svg viewBox="0 0 94 32" preserveAspectRatio="none" class="spark"><defs><linearGradient id="spark-${key}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".24"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><path d="M${path}V32H0Z" fill="url(#spark-${key})"/><polyline points="${path}" stroke="${color}" fill="none" stroke-linejoin="round" stroke-width="1.5"/></svg>`}
function metrics(rows){return [['down','接收速率','mint'],['up','发送速率','amber'],['connections','连接 · 60s',''],['atlas','国家 / 地区','']].map(([key,label,color],index)=>{
 const value=index<2?rate(sum(rows,key)).split(' '):[index===2?rows.length:new Set(rows.map(row=>cityPoints.get(row.region)?.country || (regions[row.region]&&row.region)).filter(Boolean)).size,''];
 return `<div class="metric"><div class="caption flex"><span class="${color}">${icon(key,17)}</span>${label}</div><div class="value">${value[0]}<em>${value[1]}</em></div>${index<2?spark(rows,key):''}</div>`
}).join('')}
function chartPanel(){return `<section class="panel"><div class="between panel-title"><h2>流量趋势</h2><div class="seg">${[60,300,900].map(seconds=>`<button class="${state.range===seconds?'selected':''}" onclick="changeRange(${seconds},this)">${seconds/60} 分钟</button>`).join('')}</div></div><div class="flex legend"><span class="flex"><i class="dot mint"></i>接收</span><span class="flex"><i class="dot amber"></i>发送</span><span class="grow"></span><span id="axisUnit"></span></div><svg class="chart" id="chart" role="img" aria-label="收发速率趋势"></svg></section>`}
function changeRange(seconds,button){state.range=seconds;for(const item of button.parentNode.children)item.classList.toggle('selected',item===button);drawChart()}
function drawChart(){const chart=get('chart');if(!chart)return;
 const width=chart.clientWidth-5,height=chart.clientHeight-29,left=31,top=7;
 const rows=state.page==='apps'?flows.filter(row=>row.app===state.app):flows;
 const maximum=Math.max(1,...series(rows,'down',state.range),...series(rows,'up',state.range));
 const divisor=maximum>=1e6?1e6:maximum>=1e3?1e3:1;
 get('axisUnit').textContent=divisor===1?'B/s':divisor===1e3?'KB/s':'MB/s';
 const peak=Math.ceil(maximum/divisor/4)*divisor*4;
 let markup='';
 for(let index=0;index<=4;index++){
  const level=top+(height-top)*index/4,across=left+(width-left)*index/4;
  const seconds=Math.round(state.range*(1-index/4));
  markup+=`<text x="1" y="${level+4}">${peak/divisor*(1-index/4)}</text><path d="M${left} ${level}H${width}" stroke="#ffffff12" stroke-dasharray="${index===4?'none':'3 4'}"/><text x="${across}" y="${height+23}" text-anchor="${index===4?'end':index===0?'start':'middle'}">${seconds?'-'+(seconds>=60&&seconds%60===0?seconds/60+'m':seconds+'s'):'现在'}</text>`;
 }
 for(const key of ['down','up']){
  const color=key==='down'?downColor:upColor,values=series(rows,key,state.range);
  const points=values.map((value,index)=>[left+(width-left)*index/(values.length-1),height-(height-top)*value/peak]);
  const path=points.map(([across,level])=>`${across.toFixed(1)},${level.toFixed(1)}`).join(' ');
  markup+=`<defs><linearGradient id="fill-${key}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".25"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs><path d="M${path}V${height}H${left}Z" fill="url(#fill-${key})"/><polyline points="${path}" fill="none" stroke="${color}" stroke-width="1.9" stroke-linejoin="round"/><circle cx="${width}" cy="${points.at(-1)[1]}" r="3" fill="${color}"/>`;
 }
 chart.innerHTML=markup;
}
