const escapeText = value => $('<span>').text(String(value)).html();
let insurance,lastPlace,lastPumpHint, lastSearch, lastSequence=-1, postalPoint, quickFrame, quickData;
let hudRiding=false, lastPaint, postalOrder;
// A legacy event can overwrite individual widgets between native frames.
window.addEventListener?.('message',event=>{
  if(event.source===window && event.data?.action)lastPaint=undefined;
});
window.cityVitalsReady=false;
// One reminder at 20% and one on empty per meter. A refill above
// the threshold arms it again. Missing samples never reset an alert.
let needsOwner,mealAlert=0,drinkAlert=0;
const needsBand=n=>n<=0?2:n<=20?1:0;
function needsNotice(id,health,food,water){
  if(!Number.isSafeInteger(id)||id<=0||!(health>0))return;
  if(id!==needsOwner){needsOwner=id;mealAlert=drinkAlert=0;}
  const meal=Number.isFinite(food)?needsBand(food):mealAlert;
  const drink=Number.isFinite(water)?needsBand(water):drinkAlert;
  const hungry=meal>mealAlert,thirsty=drink>drinkAlert;
  mealAlert=meal;drinkAlert=drink;
  if(hungry||thirsty)Notification('warning',hungry&&thirsty?'Lapar dan haus':hungry?'Lapar':'Haus',
    hungry&&thirsty?'Buka tas untuk makan dan minum.':hungry?'Makan satu porsi dari tas.':'Minum air atau jus dari tas.',5000);
}
function hudLocation(d,riding) {
  const label = value => typeof value==='string' && value.trim()!=='—' ? value.trim() : '';
  const street=label(d.street), cross=label(d.crossStreet);
  const zone=label(d.zone)||label(d.area);
  const heading=Number.isFinite(d.heading) ? ((d.heading%360)+360)%360 : null;
  let direction='—';
  if(heading!==null){
    const cardinal=['N','NE','E','SE','S','SW','W','NW'][Math.round(heading/45)%8];
    direction=riding?cardinal:cardinal+' '+(Math.round(heading)%360)+'°';
  }
  const coords=riding && Number.isFinite(d.x) && Number.isFinite(d.y)
    ? 'X '+d.x.toFixed(1)+'   Y '+d.y.toFixed(1) : '';
  return {direction,street:riding && cross && street && cross!==street?street+' × '+cross:street||'—',
    zone:zone||'—',coords};
}
function postal(d) {
  if(!Number.isFinite(d.x)||!Number.isFinite(d.y)||typeof cityPostals==='undefined')return d.area||'—';
  if(!postalPoint||Math.hypot(d.x-postalPoint.x,d.y-postalPoint.y)>1) {
    // Keep the supplied table in its original order for equal-distance ties.
    // Binary-search x and stop each scan when x alone exceeds the best radius.
    if(!postalOrder)postalOrder=cityPostals.map((_,i)=>i).sort((a,b)=>cityPostals[a][0]-cityPostals[b][0]);
    let lo=0,hi=postalOrder.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(cityPostals[postalOrder[mid]][0]<d.x)lo=mid+1;
      else hi=mid;
    }
    let best=Infinity, nearest=-1;
    for(const step of [1,-1]){
      for(let i=step===1?lo:lo-1;i>=0 && i<postalOrder.length;i+=step){
        const index=postalOrder[i],point=cityPostals[index];
        const dx2=(point[0]-d.x)**2;
        if(dx2>best)break;
        const dist=dx2+(point[1]-d.y)**2;
        if(dist<best || (dist===best && index<nearest)){best=dist;nearest=index;}
      }
    }
    postalPoint={x:d.x,y:d.y,code:nearest<0?'':cityPostals[nearest][2]};
  }
  return postalPoint.code;
}
// ---- Chat transcript -------------------------------------------------------
// The native composer owns the keyboard; this strip is the readable mirror.
// It is pointer-events:none so the engine touch pad keeps receiving gestures,
// and it caps at CHAT_MAX lines so a busy street cannot grow the HUD.
const CHAT_MAX = 8;
let chatLog = [];
let chatLogEl;
function chatLogElement() {
  if (chatLogEl && chatLogEl.isConnected) return chatLogEl;
  chatLogEl = document.getElementById('chat-log');
  return chatLogEl;
}
function chatLineNode(line) {
  const node = document.createElement('div');
  const kind = String(line.kind || 'chat').toLowerCase();
  node.className = 'chat-line kind-' + (kind === 'chat' ? 'say' : kind);
  const author = line.author ? String(line.author) : '';
  if (author) {
    const who = document.createElement('span');
    who.className = 'chat-author';
    who.textContent = author;
    node.append(who);
  }
  let body = String(line.text || '');
  if (kind === 'me') body = '* ' + body;
  else if (kind === 'do') body = '> ' + body;
  else if (kind === 'ooc') body = '((' + body + '))';
  else if (kind === 'system') body = '» ' + body;
  else if (kind === 'command') body = '⌘ ' + body;
  node.append(document.createTextNode(body));
  return node;
}
function chatRender(d) {
  const host = chatLogElement();
  if (!host) return;
  // A full history replaces the strip; a single line appends.
  const incoming = Array.isArray(d) ? d : Array.isArray(d?.lines) ? d.lines : [d];
  const replace = Array.isArray(d) || d?.replace === true;
  if (replace) {
    chatLog = incoming.slice(-CHAT_MAX);
    host.replaceChildren(...chatLog.map(chatLineNode));
  } else {
    for (const line of incoming) {
      if (!line || !line.text) continue;
      chatLog.push(line);
      if (chatLog.length > CHAT_MAX) chatLog.shift();
      host.append(chatLineNode(line));
    }
    while (host.childElementCount > CHAT_MAX) host.firstElementChild.remove();
  }
  host.hidden = host.childElementCount === 0;
  // Older lines recede; the newest line stays fully opaque.
  const nodes = host.children;
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].classList.toggle('fade', i < nodes.length - 3);
  }
}
window.cityEvent = (name,d) => {
  if(name==='received')return window.FIItemPreview?.show(d);
  if(name==='chat')return chatRender(d);
  if(name==='hotbar'){
    quickData=d;
    if(!quickFrame && d.open){quickFrame=document.createElement('iframe');quickFrame.src='../inventory/index.html#hotbar';
      quickFrame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0;background:transparent;pointer-events:none';
      quickFrame.onload=()=>quickFrame.contentWindow.postMessage({cityQuick:quickData},'*');document.body.append(quickFrame);}
    if(quickFrame){quickFrame.hidden=!d.open;quickFrame.contentWindow.postMessage({cityQuick:d},'*');}return;
  }
  if(name==='notice'){
    // Only the latest connection state matters. Keep unrelated messages.
    if(d.session)document.querySelector('.session-notice')?.remove();
    Notification('info','INFO',escapeText(d.text),4000,d.session===true);
    return;
  }
  if (name==='announce') {Announcement('normal','ANNOUNCE',escapeText(d.text),6000);return;}
  if (name!=='hud') return;
  if(Number.isSafeInteger(d.sequence)) {
    if(d.sequence<=lastSequence)return;
    lastSequence=d.sequence;
  }
  // Only the current seated state can show the panel. A late fuel reply or
  // a cached HUD restored after opening another screen must not keep it up.
  const riding=d.car===true || d.car===1;
  window.cityVitalsReady=false;
  hudRiding=riding;
  if(!riding)SetSpeedo(false,{});
  if(!insurance) {
    insurance=document.createElement('div');
    insurance.className='insurance';
    document.body.append(insurance);
  }
  // Updating identical jQuery text still replaces text nodes. Diff the visible
  // values, but always check the health fallback, tank and layout below.
  const prev=lastPaint;
  const seconds=d.insurance?.seconds>0 && d.insurance.seconds<=300 ? d.insurance.seconds|0 : null;
  if(!prev || prev.seconds!==seconds){
    insurance.hidden=seconds===null;
    if(!insurance.hidden)insurance.textContent='Asuransi  '+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  const {cash,bank,id,role,health,armor,hasVest,hunger=d.food,thirst=d.water,stamina,online,weapon,clip,ammo}=d;
  if(!prev || prev.cash!==cash || prev.bank!==bank || prev.id!==id || prev.role!==role)
    SetPlayerData({money:cash,bank,source:id,fraction:{name:role}});
  if(!prev || prev.health!==health)SetStatus(health,'health');
  if(!prev || prev.armor!==armor || prev.hasVest!==hasVest)SetStatus(armor,'armor',hasVest);
  if(!prev || prev.hunger!==hunger)SetStatus(hunger,'hunger');
  if(!prev || prev.thirst!==thirst)SetStatus(thirst,'thirst');
  if(!prev || prev.stamina!==stamina)SetStatus(stamina,'stamina');
  needsNotice(id,health,hunger,thirst);
  const position=hudLocation(d,riding);
  if(!prev || prev.riding!==riding)$('.hud-location').toggleClass('in-vehicle',riding);
  if(!prev || prev.position.direction!==position.direction)$('.hud-direction').text(position.direction);
  if(!prev || prev.position.street!==position.street)$('.hud-street').text(position.street);
  if(!prev || prev.position.coords!==position.coords)$('.hud-xy').text(position.coords);
  if(!prev || prev.position.zone!==position.zone)$('.hud-zone').text(position.zone);
  const range=d.range<=5?1:d.range<=15?2:3, talk=!!d.talk, code=postal(d);
  // The three dots show the selected radius. Only fresh codec input drives the meter.
  const micLevel=talk && Number.isFinite(d.micLevel) && d.micLevel>=0 && d.micLevel<=100 ? d.micLevel : 0;
  if(!prev || prev.range!==range){
    SetVoiceRange(range);
    $('.mic-distance').text([3,10,20][range-1]+' m');
  }
  if(!prev || prev.micLevel!==micLevel)
    $('.mic-signal').css('transform','scaleX('+(micLevel/100)+')').toggleClass('strong',micLevel>=90);
  if(!prev || prev.talk!==talk)$('.mic-icn').toggleClass('mic-active',talk).toggleClass('mic-muted',!talk);
  if(!prev || prev.online!==online)$('.player').text(online);
  if(!prev || prev.code!==code)$('.location').text(code);
  if(!prev || prev.weapon!==weapon || prev.clip!==clip || prev.ammo!==ammo)
    SetWeapon(weapon>=0,{name:['Pistol','Pistol .50','Ceramic Pistol'][weapon],ammo:{ammo:clip,clip:Math.max(0,ammo-clip)}});
  if(riding) {
    const speed=Number.isFinite(d.kmh)?String(Math.min(999,Math.max(0,Math.round(d.kmh)))).padStart(3,'0'):'---';
    SetSpeedo(true,{speed,maxspeed:Number.isFinite(d.max)&&d.max>0?d.max:null,
      fuel:d.fuel,engine:d.engine,lights:d.lights,key:d.locked,damage:d.damaged});
  }
  if(lastPlace!==d.place || lastSearch!==d.search || lastPumpHint!==d.pumpHint) {
    lastPumpHint=d.pumpHint;
    lastSearch=d.search;
    lastPlace=d.place;
    const place=d.place||'';
    const kind=place.startsWith('bin') ?
      (/^bin:prop_[a-z0-9_]+:-?\d+:-?\d+:-?\d+$/.test(place)?'bin':'') : place.replace(/\d+$/,'');
    if(!kind && d.pumpHint){
      HelpNotification(true,'i',d.pumpHint===1?'Turun dan dekati pompa':'Dekati pompa di samping kendaraan');
    } else if(kind==='fuel'){
      HelpNotification(true,'Use','Isi bensin atau daya · E');
    } else if(kind==='parkKey'||kind==='parkWalk') {
      HelpNotification(true,'2×',kind==='parkWalk'?'Kunci untuk parkir · E untuk garasi':'Kunci untuk parkir');
    } else if(kind==='bin') {
      const prompt=d.search>0?`Menggeledah · ${d.search} detik`:d.search===0?'Memeriksa hasil…':d.search===-2?'Bersiap menggeledah…':'Mulung di tempat sampah';
      const canCancel=d.search>0||d.search===-2;
      HelpNotification(true,d.search===0?'…':'Use',prompt+(canCancel?' · E untuk batal':d.search===0?'':' · E'));
    } else if(kind==='clothes'||kind==='barber'){
      HelpNotification(true,'Use',kind==='barber'?'Potong rambut · E':'Ganti pakaian · E');
    } else HelpNotification(!!kind,'E',({home:'Masuk rumah',homeExit:'Keluar rumah',publicDoor:'Masuk gedung',publicExit:'Keluar gedung',starter:'Garasi LSIA',garage:'Garasi kendaraan',bike:'Parkir sepeda · Sewa BMX',bank:'Layanan bank',arms:'Ammu-Nation',surgery:'Operasi plastik · $500',market:'Belanja di minimarket'})[kind]||'');
  }
  if(d.layout) updateHudLayout(d.layout);
  if(!prev)document.body.style.opacity=1;
  lastPaint={seconds,cash,bank,id,role,health,armor,hasVest,hunger,thirst,stamina,position,riding,range,talk,micLevel,online,code,weapon,clip,ammo};
  // Keep the engine fallback until a real sample has a visible replacement.
  const heart=document.getElementById?.('meter-health');
  window.cityVitalsReady=Number.isFinite(d.health) && hudParts?.[0].style.visibility!=='hidden' &&
    !!heart?.getBoundingClientRect().width &&
    !!heart.querySelector('.arc') && heart.hasAttribute('aria-valuenow');
};

// HUD geometry uses the window safe area, the RP radar band and the FPS
// readout only (the native counter is hidden in Roleplay). Touch buttons draw
// over the HUD, so their positions and default lanes are deliberately ignored,
// even during the first frame. Native speaker and download bounds are only
// used for transient messages. Fixed widgets keep one size: a longer amount
// or street name never rescales them or moves another widget.
let hudLayout, hudKey, hudObserver, hudParts;
function updateHudLayout({safe=[],map=[],fps=[],talkers=[],download=[]}) {
  const key=JSON.stringify([safe,map,fps,talkers,download,hudRiding]);
  if(key===hudKey)return;
  hudLayout={safe,map,fps,talkers,download};
  hudKey=key;
  if(!hudParts) {
    document.body.classList.add('ios');
    hudParts=['hud-vitals','container-items-top-left','items-top-right-items-top',
      'money-ammo-flex','container-speedo','insurance','container-helpnotify','container-announces',
      'container-notifies','container-teamchat-notifies','hud-location'].map(name=>document.querySelector('.'+name));
    hudObserver=new ResizeObserver(positionHud);
    for(const el of hudParts) {
      el.classList.add('hud-part');
      hudObserver.observe(el);
    }
    window.addEventListener('resize',positionHud);
  }
  positionHud();
}

function positionHud() {
  const {safe,map,fps,talkers,download}=hudLayout;
  const [sx,sy,sw,sh]=safe.length?safe:[0,0,innerWidth,innerHeight];
  if(sw<1 || sh<1)return;
  const gap=Math.max(4,Math.round(sh*.011));
  const left=sx+gap, top=sy+gap, right=sx+sw-gap, bottom=sy+sh-gap;
  const cx=sx+sw*.5;
  // Tablets have a row of map controls underneath the radar. In dual
  // screen mode the controls live in a separate view, outside the game.
  const tablet=sw<sh*1.7 && sh>=500;
  const below=map.length?Math.max(top,map[1]+map[3]+gap+(tablet?52:0)):top;
  const accountTop=fps.length?Math.max(top,fps[1]+fps[3]+gap):top;
  const areas=[map,fps,talkers,download].filter(r=>r.length);
  // Measure every readout before writing transforms, including after fonts
  // load. Undo the previous fit so repeated resize events cannot cause drift.
  const sizes=hudParts.map(el=>{
    const {width,height}=el.getBoundingClientRect();
    const fit=Number(el.style.getPropertyValue('--fit'))||1;
    return [width/fit,height/fit];
  });
  function place(i,x,y,fit=1) {
    const [w,h]=sizes[i];
    if(!w || !h)return;
    // Measuring divides by the last fit. Rounding stops float drift between passes.
    fit=Math.round(fit*1e4)/1e4;
    const el=hudParts[i];
    el.style.visibility='';
    el.style.setProperty('--x',x+'px');
    el.style.setProperty('--y',y+'px');
    el.style.setProperty('--fit',String(fit));
    areas.push([x,y,w*fit,h*fit]);
  }

  // One scale per screen, never per content. Landscape phones and iPads
  // keep 1. Narrower game views (Vertical Mode, Split View) shrink every
  // widget alike. A longer amount, name or street never rescales a widget.
  const scale=Math.min(1,sw/(sh*1.3));
  // Keep in sync with FiveIndHUDAnchors and PlaceTalkers. Like the city's
  // script, the corners are fixed: amounts grow to the left of the right edge.
  place(2,right-sizes[2][0]*scale,accountTop,scale);
  place(3,right-sizes[3][0]*scale,accountTop+sizes[2][1]*scale+gap,scale);

  // The lower right is reserved for pedals. The lower left always has
  // the same footprint so that the navigation strip cannot obscure a key.
  place(4,cx-sizes[4][0]*scale/2,bottom-sizes[4][1]*scale,scale);
  // The rings have a minimum size in px. Fit all five, so a vest never rescales them.
  const leftWidth=sw*.37-gap*2, ring=Math.max(1,sizes[0][1]);
  const vitalFit=Math.min(1,leftWidth/(ring*5.76),sh*.10/ring);
  const vitalTop=bottom-sizes[0][1]*vitalFit;
  place(0,left,vitalTop,vitalFit);
  // A long street is cut with an ellipsis inside a fixed slot. The strip
  // shares the rings' scale, so a narrow view still leaves the street room.
  // Only the walking or driving layout (one or two lines) adds a height limit.
  const locationFit=Math.min(vitalFit,sh*.12/Math.max(1,sizes[10][1]));
  const slot=Math.round(leftWidth/locationFit)+'px';
  if(hudParts[10].style.maxWidth!==slot){
    hudParts[10].style.maxWidth=slot;
    sizes[10]=[Math.min(sizes[10][0],parseFloat(slot)),sizes[10][1]];
  }
  place(10,left,vitalTop-gap-sizes[10][1]*locationFit,locationFit);

  // Time, occupation, postal code and insurance read as a single column,
  // on the same left edge as the street strip and vitals, above the
  // lower-left band FIResourceHUDZones reserves.
  const column=Math.max(1,bottom-(sh*.22+gap*2)-below-gap);
  const infoFit=Math.min(scale,column*.62/Math.max(1,sizes[1][1]));
  const timerFit=Math.min(scale,column*.32/Math.max(1,sizes[5][1]));
  place(1,left,below,infoFit);
  place(5,left,below+sizes[1][1]*infoFit+gap,timerFit);

  // Default controls use fixed lanes. A moved button never rearranges the
  // HUD. These rectangles only guide short-lived notices away from thumbs.
  const lanes=[];
  if(sw>=520 && sw>=sh){
    lanes.push([cx-126,sy,252,124],[right-Math.min(180,sw*.26),bottom-sh*.55,180,sh*.55]);
    if(!tablet)lanes.push([cx+72,sy+130,48,48]);
  }
  function notice(i,ax,ay,minY=top) {
    const [width,height]=sizes[i];
    if(!width || !height)return;
    // Very compact windows may use a control lane as a last resort; never
    // let a help label cover the radar, the readouts, or the download.
    for(const obstacles of [areas.concat(lanes),areas]){
      for(const fit of [1,.85,.7]) {
        const w=width*fit,h=height*fit;
        const x=left+(right-left-w)*ax, y=minY+(bottom-minY-h)*ay;
        const point=hudPoint(x,y,w,h,left,minY,right,bottom,obstacles,gap)
          || hudPoint(x,y,w,h,left,minY,right,bottom,obstacles,1);
        if(point){ place(i,...point,fit);return; }
      }
    }
    hudParts[i].style.visibility='hidden';
  }
  notice(6,.5,1);
  notice(7,.5,0,top+Math.min(sh*.32,122));
  notice(8,0,.76,below);
  notice(9,1,.66);
}

// Each nearest available slot is bounded by a screen edge or an earlier HUD group.
// Search those boundaries instead of stepping across every pixel.
function hudPoint(x,y,w,h,left,top,right,bottom,obstacles,gap) {
  if(w>right-left || h>bottom-top)return null;
  const minY=Math.min(top,bottom-h), maxX=Math.max(left,right-w);
  const rows=[y,minY,bottom-h];
  for(const [,t,,height] of obstacles)rows.push(t-gap-h,t+height+gap);
  let best=Infinity,position=null;
  for(const row of rows) {
    const py=Math.min(bottom-h,Math.max(minY,row));
    const vertical=(py-y)**2;
    if(vertical>=best)continue;
    const blocked=obstacles.filter(([,t,,height])=>py<t+height+gap && py+h>t-gap);
    const cols=[x,left,maxX];
    for(const [l,,width] of blocked)cols.push(l-gap-w,l+width+gap);
    for(const col of cols) {
      const px=Math.min(maxX,Math.max(left,col));
      const score=vertical+(px-x)**2;
      if(score>=best || blocked.some(([l,,width])=>px<l+width+gap-.01 && px+w>l-gap+.01))continue;
      best=score; position=[px,py];
      if(!best)return position;
    }
  }
  return position;
}
