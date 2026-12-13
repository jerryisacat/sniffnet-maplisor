const radians=Math.PI/180;
const clamp=(value,low,high)=>Math.min(high,Math.max(low,value));
const land=document.createElement('canvas');
land.width=2268;land.height=1146;
const mask=land.getContext('2d');
mask.scale(3,3);
const outline=new Path2D(landPath);
mask.fill(outline,'evenodd');mask.translate(756,0);mask.fill(outline,'evenodd');
const pixels=mask.getImageData(0,0,land.width,land.height).data;
function isLand(lon,lat){const column=Math.floor(((lon+396)%360)*6.3),row=Math.floor((83-lat)*6.36);return pixels[4*(row*land.width+column)+3]>80}
const sphereDots=[];
for(let lat=-79;lat<=82;lat+=.68){const cosine=Math.cos(lat*radians);for(let lon=-180;lon<180;lon+=.68/cosine){if(isLand(lon,lat))sphereDots.push([Math.sin(lon*radians)*cosine,Math.cos(lon*radians)*cosine,Math.sin(lat*radians)])}}
let width=0,height=0,scale=1,radius=0,globeView=false,baseY=0,baseHeight=0;
let trails=[],nodes=[],frame=0,lastFrame=0,elapsed=0,drag=null,hover='';
function baseCoords(){
 return regions[state.origin] || window.liveView?.origin?.coords;
}
function baseName(){
 if(state.privacy)return '本机';
 if(state.origin)return cityName(state.origin)+' · 本机';
 const location=window.liveView?.origin;
 if(!location)return window.liveView?'本机 · 未定位':'本机 · 示意';
 const country=cityName(location.country);
 const city=location.city;
 return (city && city!==country && location.country!=='SG'?escapeHtml(city):country)+' · 本机';
}
function projection(lon,lat){
 if(globeView){const angle=(lon-state.longitude)*radians,latitude=lat*radians,tilt=state.latitude*radians;
  const across=Math.sin(angle)*Math.cos(latitude),depth=Math.cos(angle)*Math.cos(latitude);
  const vertical=Math.cos(tilt)*Math.sin(latitude)-Math.sin(tilt)*depth;
  return [width/2+radius*across,height/2-radius*vertical,Math.sin(tilt)*Math.sin(latitude)+Math.cos(tilt)*depth];
 }
 const fraction=((lon+36+360)%360)/360;
 return [width*(.5+(fraction-.5)*state.zoom)+state.panX,baseY+baseHeight*(.5+((82-lat)/150-.5)*state.zoom)+state.panY,1];
}
function glow(context,across,level,size,color){const gradient=context.createRadialGradient(across,level,0,across,level,size);gradient.addColorStop(0,color);gradient.addColorStop(1,color.slice(0,7)+'00');context.fillStyle=gradient;context.fillRect(across-size,level-size,size*2,size*2)}
function ocean(context){
 context.fillStyle='#080f1b';context.fillRect(0,0,width,height);
 if(globeView){
  for(let index=1;index<550;index++){
   const across=(Math.sin(index*13.19)+1)*width/2,level=(Math.cos(index*32.41)+1)*height/2;
   context.fillStyle=index%7?'#9abbdb40':'#d9f9ff9a';context.fillRect(across,level,1,1);
  }
  glow(context,width/2,height/2,radius*1.55,'#1469b976');
  context.beginPath();context.arc(width/2,height/2,radius,0,Math.PI*2);
  context.shadowColor='#409efd';context.shadowBlur=22;context.strokeStyle='#79cfff';context.lineWidth=1.7;context.stroke();context.shadowBlur=0;context.clip();
  const shade=context.createRadialGradient(width*.5,height*.5,0,width*.5,height*.5,radius);
  shade.addColorStop(0,'#0b192d');shade.addColorStop(.82,'#0a1b31');shade.addColorStop(.96,'#10345a');shade.addColorStop(1,'#2a6d9b');context.fillStyle=shade;context.fillRect(0,0,width,height);
 }else{
  glow(context,width*.47,height*.51,width*.53,'#103154b5');
  glow(context,width*.76,height*.6,width*.28,'#0b315057');
 }
 context.strokeStyle=globeView?'#6aabf127':'#809fd914';context.lineWidth=.7;
 for(let index=-180;index<=180;index+=15){for(const parallel of [true,false]){
  if(parallel&&Math.abs(index)>80)continue;
  context.beginPath();let previous=null;
  for(let step=-180;step<=180;step+=3){
   if(!parallel&&Math.abs(step)>90)continue;
   const point=parallel?projection(step,index):projection(index,step);
   if(point[2]<=0){previous=null;continue}
   if(previous&&Math.abs(previous[0]-point[0])<width/3)context.lineTo(point[0],point[1]);else context.moveTo(point[0],point[1]);previous=point;
  }context.stroke();
 }}
}
function continents(context){
 if(globeView){const spin=state.longitude*radians,tilt=state.latitude*radians,cosine=Math.cos(spin),sine=Math.sin(spin),pitch=Math.sin(tilt),rise=Math.cos(tilt);
  context.fillStyle='#5a9acdb5';const step=clamp(radius/183,1,3.8);
  for(const [east,depth,up] of sphereDots){const rotated=depth*cosine+east*sine;if(rotated*rise+up*pitch<0)continue;
   context.fillRect(width/2+radius*(east*cosine-depth*sine),height/2-radius*(up*rise-rotated*pitch),step,step);
  }
 }else{
  const spacing=width>1000?3.35:2.75;
  const start=projection(-36,82);const stepX=360/(width*state.zoom),stepY=150/(baseHeight*state.zoom);
  const palette=['#1b344b','#213e58','#294b67','#325674','#3a607d','#477694'];
  const dotSize=spacing*.32;
  for(let level=0;level<height;level+=spacing){const lat=82-(level-start[1])*stepY;if(lat>83||lat< -73)continue;
   for(let across=0;across<width;across+=spacing){const lon=(across-start[0])*stepX-36;
    if(!isLand(lon,lat))continue;
    const noise=Math.sin(lon*6+lat*9)*.56+Math.sin(lon*.3+lat*.13)*.39+Math.cos(lat*.3)*.36;
    const light=2.75+noise+Math.cos((level/height-.44)*5)*.8;
    context.fillStyle=palette[clamp(Math.round(light),0,5)];context.beginPath();context.arc(across,level,dotSize,0,Math.PI*2);context.fill();
   }
  }
  const fade=context.createLinearGradient(0,0,0,height);
  fade.addColorStop(0,'#08101dff');fade.addColorStop(.21,'#08101d22');fade.addColorStop(.73,'#08101d00');fade.addColorStop(1,'#08101ddd');context.fillStyle=fade;context.fillRect(0,0,width,height);
 }
}
function curvePoint(curve,fraction){const [start,control,end]=curve,rest=1-fraction;
 return [0,1].map(index=>rest*rest*start[index]+2*fraction*rest*control[index]+fraction*fraction*end[index]);
}
function addRoute(context,origin,target,city,group,previous,split){
 const probe=group[0].probe;
 const key=city+(probe?':probe':':traffic');
 const down=sum(group,'down'),up=sum(group,'up');
 const incoming=primaryIncoming(group);
 const color=incoming?downColor:upColor;
 const span=target[0]-origin[0],rise=target[1]-origin[1];
 const bend=clamp(Math.abs(span)/width*.57,.05,.28);
 const lift=Math.min(baseHeight*bend,Math.abs(span)*.47+24);
 const side=Math.abs(span)<Math.abs(rise)?Math.sign(rise)*width*.054:0;
 const control=[origin[0]+span*.5+side,Math.min(origin[1],target[1])-lift*1.55+Math.max(0,rise)*.32];
 if(globeView){control[0]=origin[0]+span*.5+rise*.27;control[1]=origin[1]+rise*.5-span*.27}
 if(split&&probe){
  const length=Math.hypot(span,rise)||1;
  const shift=control[1]<height*.5?26:-26;
  control[0]-=rise/length*shift;control[1]+=span/length*shift;
 }
 const curve=incoming?[target,control,origin]:[origin,control,target];
 const weight=clamp(Math.sqrt((incoming?down:up)/1350),.75,1.8);
 context.save();
 if(probe)context.setLineDash([6,5]);
 if(!down&&!up)context.globalAlpha=probe ? .72 : .44;
 context.beginPath();context.moveTo(...origin.slice(0,2));context.quadraticCurveTo(...control,...target.slice(0,2));
 for(const [alpha,thickness] of [['0b',9],['18',4],['a8',1]]){context.strokeStyle=color+alpha;context.lineWidth=thickness*weight;context.stroke()}
 context.restore();
 if(!down&&!up)return;
 // Keep the same point on the curve when ordering, speed or direction changes.
 const cycle=2.4+Math.hypot(span,rise)/220;
 let offset=0;
 const prior=previous.get(key);
 if(prior){
  const phase=(elapsed/prior.cycle+prior.offset)%1;
  offset=((color===prior.color?phase:1-phase)+1-(elapsed/cycle)%1)%1;
 }else{
  for(const letter of key)offset=(offset*31+letter.charCodeAt(0))%997;
  offset/=997;
 }
 trails.push({city,key,probe,curve,color,weight,offset,cycle});
}
function mark(context,node){const {point,color,base}=node;const [across,level]=point;
 glow(context,across,level,base?55:28,color+(base?'4f':'32'));
 for(const [size,fill,stroke] of base?[[19,'20','55'],[12,'22','cc'],[6,'ff','ff']]:[[11,'14','41'],[6,'22','b9'],[3,'ff','ff']]){
  context.beginPath();context.arc(across,level,size,0,Math.PI*2);context.fillStyle=color+fill;context.fill();context.lineWidth=.95;context.strokeStyle=color+stroke;context.stroke();
 }
}
function mapLayer(canvas){
 const w=Math.round(width*scale),h=Math.round(height*scale);
 if(canvas.width!==w)canvas.width=w;
 if(canvas.height!==h)canvas.height=h;
 const ctx=canvas.getContext('2d');
 ctx.setTransform(scale,0,0,scale,0,0);
 return ctx;
}
function buildMap(){
 cancelAnimationFrame(pendingMap);pendingMap=0;
 const canvas=get('map');if(!canvas)return;
 width=canvas.clientWidth;height=canvas.clientHeight;if(!width||!height)return;
 globeView=state.globe;radius=Math.min(width*.42,height*.42)*state.zoom;
 baseY=Math.min(94,height*.205);
 baseHeight=height-baseY-24;
 scale=Math.min(devicePixelRatio||1,2);
 // Store the key on the canvas: re-entering the overview creates a fresh DOM.
 const terrain=get('terrain');
 const view=[width,height,scale,globeView,state.zoom,state.panX,state.panY,state.longitude,state.latitude].join(':');
 if(terrain.dataset.view!==view){
  const bg=mapLayer(terrain);
  bg.save();ocean(bg);continents(bg);bg.restore();
  terrain.dataset.view=view;
 }
 const context=mapLayer(get('routes'));
 context.clearRect(0,0,width+1,height+1);
 mapLayer(canvas);
 const previous=new Map(trails.map(trail=>[trail.key,trail]));
 trails=[];nodes=[];
 const rows=mapData(),origin=projection(...(baseCoords()||[164,16]));
 const groups=groupBy(rows,'region');
 for(const [city,group] of groups){
  if(!pointFor(city))continue;
  const [lon,lat]=pointFor(city);
  const side=lon<0?'west':'east';
  const target=projection(lon,lat);if(target[2]<=0)continue;
  const color=primaryIncoming(group)?downColor:upColor;
  if(Math.hypot(target[0]-origin[0],target[1]-origin[1])<12){target[0]+=Math.min(width*.08,70);target[1]-=30}
  if(origin[2]>0){
   const routes=groupBy(group,'probe');
   for(const route of routes.values())addRoute(context,origin,target,city,route,previous,routes.size>1);
  }
  nodes.push({city,point:target,color,side,group});
 }
 if(origin[2]>0)nodes.push({city:'base',point:origin,color:'#ffc568',side:'base',base:true,group:rows});
 const labels=[];const zones=[];
 for(const node of [...nodes].reverse()){
  const {city,point,color,side,base,group}=node;mark(context,node);
  const label=base?baseName():escapeHtml(cityName(city));
  const span=label.length*(width<830?11:13)+(base?30:2);
  const [across,level]=point;
  const offsets={west:[-29-span/2,0],east:[29+span/2,0],south:[0,27],north:[0,-27],base:[0,35]};
  const position=[side,'east','west','north','south'].find(direction=>{
   const center=across+offsets[direction][0],line=level+offsets[direction][1];
   if(center<span/2||center>width-span/2||line<10||line>height-10)return false;
   if(zones.some(([other,row,space])=>Math.abs(center-other)<(span+space)/2+2&&Math.abs(line-row)<21))return false;
   if(!base&&nodes.some(other=>other!==node&&Math.abs(center-other.point[0])<span/2+10&&Math.abs(line-other.point[1])<16))return false;
   zones.push([center,line,span]);return true;
  });
  const actionName=base?"showInfo('location')":`inspectCity('${city}')`;
  labels.push(`<button class="place" style="left:${across}px;top:${level}px;--tint:${color}" onclick="${actionName}" aria-label="${label}，${group.length} 条连接" onpointerenter="hover='${city}'" onpointerleave="hover=''">${position&&(state.labels||base)?`<span class="${position}">${base?icon('monitor',14):''}${label}</span>`:''}<small>${label} · ${group.length} 条连接</small></button>`);
 }
 const layer=get('labels'),markup=labels.join('');
 if(layer.lastMarkup!==markup){layer.innerHTML=markup;layer.lastMarkup=markup}
 paintMap();
}
function paintMap(){const canvas=get('map');if(!canvas||!canvas.width)return;
 const context=canvas.getContext('2d');context.clearRect(0,0,width+1,height+1);
 context.lineCap='round';context.globalCompositeOperation='lighter';
 for(const trail of trails){
  const {curve,color,weight,cycle,offset,city}=trail;
  if((hover&&hover!==city&&hover!=='base')||(state.city&&state.city!==city))continue;
  if(trail.probe)context.setLineDash([5,6]);
  for(let repeat=0;repeat<(weight>1.1?2:1);repeat++){
   const position=(elapsed/cycle+offset+repeat*.5)%1;
   const start=Math.max(0,position-.17),tail=curvePoint(curve,start),head=curvePoint(curve,position);
   const gradient=context.createLinearGradient(...tail,...head);gradient.addColorStop(0,color+'00');gradient.addColorStop(.77,color);gradient.addColorStop(1,'#ffffff');
   context.beginPath();context.moveTo(...tail);for(let index=1;index<=10;index++)context.lineTo(...curvePoint(curve,start+(position-start)*index/10));
   context.lineWidth=weight+1.1;context.strokeStyle=gradient;context.stroke();glow(context,...head,8,color+'a8');
   context.fillStyle='#fff';context.beginPath();context.arc(...head,weight+.6,0,Math.PI*2);context.fill();
  }
  if(trail.probe)context.setLineDash([]);
 }
 context.globalCompositeOperation='source-over';
 const origin=nodes.find(node=>node.base);if(origin){const progress=(elapsed*.54)%1;context.globalAlpha=.6*(1-progress);context.strokeStyle=origin.color;context.lineWidth=1;context.beginPath();context.arc(origin.point[0],origin.point[1],16+progress*21,0,Math.PI*2);context.stroke();context.globalAlpha=1}
}
function animate(stamp){
 if(document.hidden||!get('map')||state.paused||state.finished||!state.motion)return;
 elapsed+=Math.min(.08,Math.max(0,stamp-lastFrame)/1000);
 lastFrame=stamp;
 if(!pendingMap)paintMap();
 frame=requestAnimationFrame(animate);
}
let pendingMap=0;
function scheduleMap(){
 if(!pendingMap)pendingMap=requestAnimationFrame(()=>{pendingMap=0;buildMap()});
}
function restartAnimation(){
 cancelAnimationFrame(frame);
 if(document.hidden||!get('map')||state.paused||state.finished||!state.motion)return;
 lastFrame=performance.now();frame=requestAnimationFrame(animate);
}
document.addEventListener('visibilitychange',restartAnimation);
function resetMap(redraw=true){
 const [longitude,latitude]=baseCoords()||[162,20];
 Object.assign(state,{zoom:1,panX:0,panY:0,longitude,latitude});
 if(redraw)scheduleMap();
}
function zoomBy(factor){state.zoom=clamp(state.zoom*factor,1,globeView?2.5:4);if(state.zoom===1&&!globeView)resetMap();else scheduleMap()}
function chooseMode(mode,button){
 state.mode=mode;
 for(const item of button.parentNode.children)item.classList.toggle('selected',item===button);
 buildMap();
 refreshMapDetails();
}
function chooseGlobe(value){state.globe=value;state.city='';resetMap(false);render()}
function bindMap(){const canvas=get('map');if(!canvas)return;
 canvas.onpointerdown=event=>{canvas.setPointerCapture(event.pointerId);drag={across:event.clientX,level:event.clientY,lon:state.longitude,lat:state.latitude,left:state.panX,top:state.panY}};
 canvas.onpointermove=event=>{
  if(!drag)return;const across=event.clientX-drag.across,level=event.clientY-drag.level;
  if(globeView){state.longitude=drag.lon-across*95/radius;state.latitude=clamp(drag.lat+level*85/radius,-84,84)}else{
   const limit=state.zoom*.5-.35;state.panX=clamp(drag.left+across,-width*limit,width*limit);state.panY=clamp(drag.top+level,-height*limit,height*limit);
  }
  scheduleMap();
 };
 canvas.onlostpointercapture=()=>drag=null;
 canvas.onwheel=event=>{if(event.ctrlKey||event.metaKey){event.preventDefault();zoomBy(event.deltaY>0?.92:1.08)}};
 buildMap();restartAnimation();
}
function mapPanel(){return `<section class="stage">
 <canvas id="terrain" aria-hidden="true"></canvas><canvas id="routes" aria-hidden="true"></canvas>
 <canvas id="map" aria-label="近 60 秒连接流向图"></canvas><div class="labels" id="labels"></div>
 <div class="metrics" id="metrics">${metrics(flows)}</div>
 ${state.filter?`<button class="focus-tag map-focus" onclick="go('home')" aria-label="清除地图应用筛选">地图 · <span class="truncate">${escapeHtml(state.filter)}</span>${icon('close',14)}</button>`:''}
 <div class="between mapfoot"><div class="float">${[['all','主要流向'],['down','接收'],['up','发送']].map(([key,label])=>`<button class="${state.mode===key?'selected':''}" onclick="chooseMode('${key}',this)">${key==='all'?'':`<span class="${key==='down'?'mint':'amber'}">${icon(key,15)}</span>`}${label}</button>`).join('')}</div>
 <div class="cluster"><span class="attribution"><span style="display:inline-block;width:22px;border-top:1px dashed currentColor;vertical-align:middle"></span> 网络探测　近 60 秒 · ${snapshot?.cities?'城市 / 地区估算 · <a href="https://db-ip.com" target="_blank" rel="noreferrer" style="color:inherit">DB-IP</a>':'国家 / 地区估算'}</span><div class="float map-tools">
 ${action(state.globe?'map':'atlas',state.globe?'切换平面':'切换地球','chooseGlobe(!state.globe)')}
 ${action('minus','缩小','zoomBy(.8)')}${action('plus','放大','zoomBy(1.25)')}${action('locate','复位地图','resetMap()')}
 </div></div></div>
 <div id="map-hint"></div><div id="inspector"></div></section>`}
