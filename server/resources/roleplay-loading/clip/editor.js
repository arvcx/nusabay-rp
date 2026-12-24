(()=>{
'use strict';
const $=id=>document.getElementById(id), M=CameraModel,D=CameraDirector,R=ClipRoute;
D.setGame('gta5');
const rpc=(op,data={})=>window.webkit.messageHandlers.clip.postMessage({op,...data});
let ed=new M.Editor(),pose=[0,-3,1,-5,0,0,50,10,0],index=-1,time=0,playing=false,record=null,video=false,busy=false,dirty=false;
let attach=false,aim=false,flight=5,level=1,grid='off',yaw=0,pitch=-5,clock=0,dx=0,dy=0,dz=0;
let noticeTimer,sending=false,lastPose='',lastTick=0,lastDisplay=0,videoStart=0,exporting=false;
const scene=()=>ed.scene,duration=()=>M.duration(scene()),director=()=>scene().director||D.defaults();
const main=document.querySelector('main');
function notify(msg){$('notice').textContent=msg;$('notice').hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,3200)}
function safe(fn){return async(...args)=>{try{await fn(...args)}catch(e){notify(e.message||String(e))}}}
function bind(id,f){$(id).onclick=safe(f)}
function node(tag,text){const el=document.createElement(tag);el.textContent=text;return el}
function button(name,fn,parent=main){const b=node('button',name);b.onclick=safe(fn);parent.append(b);return b}
function panel(label){$('sheet').hidden=false;$('title').textContent=label;main.replaceChildren();$('sheet').scrollTop=0;reset()}
function close(){$('sheet').hidden=true;main.replaceChildren()}
function row(name){const r=node('label','');r.className='row';r.append(node('span',name));main.append(r);return r}
function field(name,v,fn,opts){
 const r=row(name),el=node(Array.isArray(opts)?'select':'input','');
 if(Array.isArray(opts))for(const a of opts){const o=node('option',a.label??a);o.value=a.id??a;el.append(o)}
 else if(typeof v==='boolean'){el.type='checkbox';el.checked=v}
 else if(typeof v==='number'){el.type='number';el.step='any';el.inputMode='decimal';if(opts){el.min=opts.min;el.max=opts.max}}
 else el.maxLength=64;
 el.value=v;el.onchange=safe(()=>{if(!el.checkValidity()){el.value=v;throw Error('Nilai di luar batas.')}
 const next=typeof v==='boolean'?el.checked:typeof v==='number'?el.valueAsNumber:el.value;
 try{fn(next);v=next}catch(e){el.value=v;throw e}});r.append(el);return el;
}
function confirmAction(label,f){panel('Konfirmasi');main.append(node('p',label));button('Lanjutkan',()=>{close();return f()}).className='danger';button('Batal',close)}
function checkDirty(f){if(dirty)confirmAction('Perubahan belum disimpan. Tinggalkan proyek?',f);else return f()}
function setPose(v){pose=v.slice();yaw=pose[5];pitch=pose[3];velocity.fill(0)}
function position(t){time=M.clamp(t,0,duration());const p=R.sample(scene(),time);if(p)setPose(p);display()}
function display(){
 $('clock').textContent=record?'● '+M.timecode(clock-record.start):M.timecode(time)+' / '+M.timecode(duration());
 $('cursor').style.left=(duration()?time/duration()*100:0)+'%';$('seek').value=time;
 $('xyz').textContent=pose.slice(0,3).map((v,i)=>'XYZ'[i]+' '+v.toFixed(1)).join('   ')+'   '+Math.round(pose[6])+'°';
}
function controls(){
 $('play').textContent=playing?'Ⅱ Jeda':'▶ Putar';$('take').textContent=record?'■ Jalur':'◉ Jalur';
 $('take').classList.toggle('on',!!record);
 for(const id of ['save','files','gallery','undo','redo','play','add','edit','movie','seek','config','help'])
    $(id).disabled=!!record||busy||video;
 $('track').style.pointerEvents=record||video?'none':'auto';
 $('undo').disabled||=!ed.past.length;$('redo').disabled||=!ed.future.length;
 $('edit').disabled||=index<0;$('play').disabled||=!duration();$('take').disabled=busy||video;
}
function draw(){
 const frames=scene().frames;index=Math.min(index,frames.length-1);$('track').replaceChildren();
 const total=duration();
 frames.forEach((f,i)=>{
  const el=button((i+1)+'  '+f.label+' · '+f.duration.toFixed(1)+'s',()=>select(i),$('track'));
  el.style.flex=String(total?Math.max(.04,f.duration):1)+' 1 0%';el.classList.toggle('on',i===index);
 });
 $('seek').max=total||1;controls();display();style();
}
function select(i){playing=false;index=i;time=M.starts(scene())[i]||0;if(i>=0)setPose(R.pose(scene().frames[i]));draw()}
function change(fn){ed.edit(fn);dirty=true;draw()}
function append(take){
 if(scene().frames.length>=200)throw Error('Maksimal 200 klip per proyek.');
 const [x,y,z,rx,ry,rz,fov,focus,strength]=pose;
 const f={id:M.uid(),label:(take?'Jalur ':'Titik ')+(scene().frames.length+1),pos:{x,y,z},rot:{x:rx,y:ry,z:rz},fov,dof:{focus,strength,enabled:strength>0},duration:take?take.duration:3};
 if(take)f.take=take;
 change(s=>s.frames.push(f));select(scene().frames.length-1);
}
function edit(){
 const f=scene().frames[index];if(!f)return;
 playing=false;controls();panel('Klip '+(index+1));
 const update=fn=>{change(s=>fn(s.frames[index]));select(index)};
 field('Nama',f.label,v=>update(k=>k.label=v));
 field('Detik',f.duration,v=>update(k=>k.duration=v),{min:.01,max:600});
 if(!f.take){
  field('Transisi',f.transition,v=>update(k=>k.transition=v),['smooth','linear','cut','hold']);
  field('Kurva',f.easing,v=>update(k=>k.easing=v),['linear','smooth','easeIn','easeOut','easeInOut','smoother']);
  button('Pakai posisi dan lensa sekarang',()=>{update(k=>{
   const [x,y,z,a,b,c,lens,focus,strength]=pose;k.pos={x,y,z};k.rot={x:a,y:b,z:c};k.fov=lens;k.dof={focus,strength,enabled:strength>0};
  });close()});
  for(const [key,label] of [['pos','Posisi'],['rot','Rotasi'],['handleIn','Kurva masuk'],['handleOut','Kurva keluar']])
   for(const axis of 'xyz')field(label+' '+axis.toUpperCase(),f[key]?.[axis]||0,v=>update(k=>{k[key]??={x:0,y:0,z:0};k[key][axis]=v}),{min:key==='pos'?-200:-360,max:key==='pos'?200:360});
  field('FOV',f.fov,v=>update(k=>k.fov=v),{min:1,max:130});
 }else main.append(node('small',f.take.samples.length+' sampel · ubah durasi untuk mengatur kecepatan.'));
 for(const n of [-1,1])button(n<0?'Geser ke kiri':'Geser ke kanan',()=>{
    const dest=index+n;if(dest<0||dest>=scene().frames.length)return;
    change(s=>s.frames.splice(dest,0,...s.frames.splice(index,1)));select(dest);edit();
 });
 button('Duplikat',()=>{ed.paste([scene().frames[index]],f.id);dirty=true;select(index+1);edit()});
 button('Hapus klip',()=>{ed.remove(new Set([f.id]));dirty=true;select(Math.min(index,scene().frames.length-1));close()}).className='danger';
}
function style(){
 const d=director(),r=d.framing.ratio;
 const ratio=r==='native'?innerWidth/innerHeight:r.includes(':')?Number(r.split(':')[0])/Number(r.split(':')[1]):Number(r);
 const x=Math.max(0,(innerWidth-innerHeight*ratio)/2),y=Math.max(0,(innerHeight-innerWidth/ratio)/2);
 $('matte').style.borderWidth=y+'px '+x+'px';$('matte').style.opacity=d.framing.opacity;
 const tint={none:'transparent',monochrome:'#888',cinematic:'#12304c',player_camera:'#f4f4ff',flat:'#999',dusk:'#ff8f35',frontier:'#47271b',dream:'#b589dc'};
 $('look').style.background=tint[d.look.filter];$('look').style.opacity=d.look.strength*.28;
 const g=$('grid');g.style.display=grid==='off'?'none':'block';g.style.inset=y+'px '+x+'px';
 g.style.backgroundSize='';g.style.backgroundImage='';g.style.boxShadow='';
 if(grid==='center'||grid==='quarters')g.style.backgroundSize=grid==='center'?'50% 50%':'25% 25%';
 if(grid==='golden'||grid==='diagonals'){
   const angles=grid==='golden'?['to right','to bottom']:['to bottom right','to bottom left'];
   g.style.backgroundImage=angles.map(a=>'linear-gradient('+a+','+(grid==='golden'?'transparent 38%, #fffb 38.2%, transparent 38.4%, transparent 61.6%, #fffb 61.8%, transparent 62%':'transparent 49.8%, #fffb 50%, transparent 50.2%')+')').join(',');g.style.backgroundSize='100% 100%';
 }
 if(grid==='safe'){g.style.backgroundImage='none';g.style.boxShadow='inset 0 0 0 5vmin #fff2,inset 0 0 0 10vmin #fff2'}
}
function config(){
 playing=false;controls();panel('Lensa & gerak');
 const dir=(group,key,v)=>change(s=>{s.director??=D.defaults();s.director[group][key]=v});
 const d=director();
 field('Laju terbang',flight,v=>flight=v,{min:.1,max:50});
 field('Stabilitas',['off','light','medium','strong'][level],v=>level=['off','light','medium','strong'].indexOf(v),['off','light','medium','strong']);
 field('Ikuti karakter',attach,v=>attach=v);field('Arah ke karakter',aim,v=>aim=v);
 field('Panduan',grid,v=>{grid=v;style()},['off','thirds','golden','center','quarters','diagonals','safe']);
 field('Kecepatan putar',scene().speed,v=>change(s=>s.speed=v),{min:.1,max:8});
 field('Ulangi',scene().loop,v=>change(s=>s.loop=v));
 field('Preset','',id=>{const p=D.presets.find(p=>p.id===id);if(!p)return;change(s=>s.director=p.director);pose[6]=p.fov;pose[7]=p.focus;config()},[{id:'',label:'Pilih'},...D.presets.map(p=>({id:p.id,label:p.name}))]);
 field('Rasio',d.framing.ratio,v=>dir('framing','ratio',v),D.ratios);
 field('Opasitas bingkai',d.framing.opacity,v=>dir('framing','opacity',v),{min:0,max:1});
 field('Warna layar',d.look.filter,v=>dir('look','filter',v),D.filters);
 field('Intensitas',d.look.strength,v=>dir('look','strength',v),{min:0,max:1});
 field('Gerak',d.motion.type,v=>dir('motion','type',v),['none','sway','handheld']);
 for(const [k,max] of [['amplitude',2],['frequency',3],['roll',5]])field(k,d.motion[k],v=>dir('motion',k,v),{min:0,max});
 for(const [j,label,min,max] of [[6,'FOV',1,130],[4,'Kemiringan',-180,180],[7,'Jarak fokus',.01,200],[8,'Buram lensa',0,1]])field(label,pose[j],v=>pose[j]=v,{min,max});
}
function clean(on){slid=false;document.body.classList.toggle('clean',on);reset()}
async function save(){
 panel('Simpan proyek');let name=scene().name;
 field('Judul',name,v=>name=v);
 button('Simpan di tablet',async()=>{
   const data=M.validate({...scene(),name}),file=data.name+'.json';
   const store=async()=>{await rpc('save',{name:file,text:JSON.stringify(data)});ed.apply(data);dirty=false;close();notify('Proyek tersimpan')};
   if((await rpc('list')).scenes.includes(file))confirmAction('Ganti '+file+'?',store);else await store();
 });
}
async function files(videos){
 panel(videos?'Galeri klip':'Proyek');const list=await rpc('list');
 if(!videos)button('＋ Proyek baru',()=>checkDirty(()=>{ed=new M.Editor();dirty=false;select(-1);close()}));
 const entries=videos?list.videos.reverse():list.scenes;
 if(!entries.length)main.append(node('p',videos?'Video yang selesai direkam akan muncul di sini.':'Belum ada proyek tersimpan.'));
 for(const name of entries){
   const div=node('div','');main.append(div);
   const label=videos?new Date(Number(name.slice(5,-4))).toLocaleString('id-ID'):name.slice(0,-5);
   div.append(node('p',label));
   if(videos){
    button('Putar',()=>rpc('play',{name}),div);
    button('Ke Foto',async()=>{await rpc('photos',{name});notify('Tersimpan di Foto iPhone')},div);
   }else button('Buka',()=>checkDirty(async()=>{ed=new M.Editor(JSON.parse(await rpc('load',{name})));dirty=false;select(scene().frames.length?0:-1);close()}),div);
   button('Hapus',()=>confirmAction('Hapus '+label+' dari tablet?',async()=>{await rpc('delete',{name});await files(videos)}),div).className='danger';
 }
}
async function movie(playRoute){
 if(busy||video)return;
 busy=true;playing=false;exporting=playRoute;close();controls();if(playRoute)position(0);clean(true);
 try{
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   await rpc('record');video=true;videoStart=performance.now();playing=playRoute;
 }catch(e){clean(false);throw e}finally{busy=false;controls()}
}
async function finish(){
 if(!video||busy)return;
 busy=true;playing=false;
 try{await rpc('stop');notify('Video masuk Galeri klip')}
 finally{video=false;busy=false;exporting=false;clean(false);controls()}
}
function movieMenu(){
 panel('Rekam video');
 main.append(node('p','Rekam layar dan audio game tanpa mikrofon. Ketuk layar untuk berhenti. Maksimal 5 menit. Hasil tersimpan di Galeri klip.'));
 if(duration())button('Rekam satu putaran jalur',()=>movie(true));
 button('Rekam tampilan sekarang',()=>movie(false));
}
function take(){
 playing=false;
 if(!record){
   if(scene().frames.length>=200)throw Error('Maksimal 200 klip per proyek.');
   const remaining=M.MAX_SCENE_SAMPLES-scene().frames.reduce((n,f)=>n+(f.take?.samples.length||0),0);
   if(remaining<2)throw Error('Batas sampel proyek tercapai.');
   record={start:clock,samples:[],limit:Math.min(remaining,M.MAX_TAKE_SAMPLES)};sampleTake(0);controls();return}
 const data=record;record=null;controls();if(data.samples.length<2)return notify('Gerakkan kamera sedikit lebih lama.');
 append({duration:data.samples.at(-1)[0],samples:data.samples});
}
function sampleTake(t){record.samples.push([t,...pose.slice(0,8),12,0,'CLEAR'])}
const velocity=[0,0,0],stick=$('pad').firstElementChild;
let turning=0;const clearDrags=[];
function reset(){for(const cancel of clearDrags)cancel();turning=dx=dy=dz=0;velocity.fill(0);stick.style.transform=''}
function drag(el,move,end){
 let id=null;
 clearDrags.push(()=>{id=null});
 el.onpointerdown=e=>{if(id!==null)return;id=e.pointerId;
   try{el.setPointerCapture(id)}catch{} // Touch input can already have implicit capture on iOS.
   move(e,true)};
 el.onpointermove=e=>{if(e.pointerId===id)move(e,false)};
 el.onlostpointercapture=el.onpointercancel=el.onpointerup=e=>{if(e.pointerId===id){id=null;end(e)}};
}
drag($('pad'),e=>{const b=$('pad').getBoundingClientRect(),x=e.clientX-b.left-b.width/2,y=e.clientY-b.top-b.height/2;
 const n=Math.max(b.width*.4,Math.hypot(x,y));dx=x/n;dy=-y/n;stick.style.transform='translate('+dx*65+'%,'+(-dy*65)+'%)'},()=>{dx=dy=0;stick.style.transform=''});
for(const [k,v] of [['up',1],['down',-1]])drag($(k),()=>dz=v,()=>dz=0);
function manual(){
 if(busy || (video&&exporting))return false;
 if(playing){playing=false;controls()}
 if(aim){aim=false;notify('Arah kamera manual')}
 return true;
}
for(const [key,sign] of [['left',1],['right',-1]])
 drag($(key),(e,first)=>{if(first&&manual()){turning=sign;yaw+=sign*3}},()=>{if(turning===sign)turning=0});
let oldX,oldY,slid=false;
drag($('surface'),(e,first)=>{
 if(first){oldX=e.clientX;oldY=e.clientY;slid=false;return}
 const x=e.clientX-oldX,y=e.clientY-oldY;
 if(!slid&&Math.hypot(x,y)<3)return;
 slid=true;oldX=e.clientX;oldY=e.clientY;
 if(manual()){yaw-=x*.22;pitch=M.clamp(pitch-y*.22,-89,89)}
},()=>{});
$('surface').onclick=safe(()=>{if(slid){slid=false;return}if(video)return finish();if(!busy)clean(false)});
function fly(dt){
 yaw+=turning*80*dt;
 if(Math.abs(yaw)>720){const shift=Math.trunc(yaw/360)*360;yaw-=shift;pose[5]-=shift}
 pose[3]=R.stabilize(pose[3],pitch,dt,level,true);pose[5]=R.stabilize(pose[5],yaw,dt,level,true);
 const a=pose[5]*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
 const target=[dx*c-dy*s,dx*s+dy*c,dz];
 for(let i=0;i<3;i++){velocity[i]=R.stabilize(velocity[i],target[i],dt,level,false);pose[i]+=velocity[i]*flight*dt}
}
function frame(now){
 requestAnimationFrame(frame);if(now-lastTick<32)return;
 const dt=Math.min(.1,(now-lastTick)/1000);lastTick=now;clock+=dt;
 if(!playing&&!record&&!video&&!busy&&lastPose&&!turning&&!dx&&!dy&&!dz &&
    velocity.every(v=>Math.abs(v)<.00001)&&Math.abs(pose[3]-pitch)<.0001&&Math.abs(pose[5]-yaw)<.0001 &&
    (!scene().director||scene().director.motion.type==='none') && lastPose===pose.concat(+attach,+aim).map(n=>n.toFixed(4)).join(','))return;
 if(playing){
   time+=dt*scene().speed;
   if(time>=duration()){
     if(scene().loop&&!exporting)time%=duration();
     else{playing=false;time=duration();controls();if(video)safe(finish)()}
   }
   const p=R.sample(exporting&&scene().loop?{...scene(),loop:false}:scene(),time);if(p)setPose(p);
 }else fly(dt);
 if(record){
   const t=clock-record.start;
   if(t>=300||record.samples.length>=record.limit)safe(take)();
   else if(t>record.samples.at(-1)[0])sampleTake(t);
 }
 if(video&&now-videoStart>=300000)safe(finish)();
 const v=pose.slice(),motion=scene().director?.motion;
 if(motion&&motion.type!=='none'){
   const t=(playing?time:clock)*motion.frequency*Math.PI*2,k=motion.type==='handheld'?Math.sin(t*5.74)*.32:0;
   v[0]+=motion.amplitude*(Math.sin(t)+k);v[2]+=motion.amplitude*Math.cos(1.7*t);v[4]+=motion.roll*(Math.sin(1.3*t)+k);
 }
 const dist=Math.hypot(...v.slice(0,3));
 if(dist>200)for(let i=0;i<3;i++)v[i]=pose[i]=v[i]*200/dist;
 v[3]=M.clamp(v[3],-89,89);v[4]=M.clamp(v[4],-359,359);
 v.push(+attach,+aim);
 if(!sending){
   const key=v.map(n=>n.toFixed(4)).join(',');
   if(key!==lastPose){sending=true;lastPose=key;rpc('pose',{v}).catch(e=>{lastPose='';notify(e.message)}).finally(()=>sending=false)}
 }
 if(now-lastDisplay>90&&!video){display();lastDisplay=now}
}
bind('play',()=>{if(!playing&&time>=duration())position(0);playing=!playing;controls()});
bind('stop',()=>{if(record)take();playing=false;position(0);controls()});
bind('add',()=>{playing=false;append()});bind('take',take);bind('movie',movieMenu);
bind('edit',edit);bind('config',config);bind('back',close);bind('gallery',()=>files(true));bind('files',()=>files(false));bind('save',save);
async function exitEditor(){
 playing=false;reset();clean(false);
 if(video&&!busy)await finish();
 if(record)take();
 controls();
 return checkDirty(()=>rpc('close'));
}
bind('exit',exitEditor);
window.onkeydown=e=>{if(e.key==='Escape'){if(!$('sheet').hidden)close();else safe(exitEditor)()}};
bind('hide',()=>clean(true));
bind('help',()=>{panel('Kontrol sentuh');main.append(node('p','Geser layar atau tahan tombol ↶ dan ↷ untuk memutar kamera. Tahan dua jari selama satu detik untuk keluar darurat. Stik kiri untuk bergerak, + dan − untuk naik atau turun. Tambahkan dua titik lalu tekan Putar, atau ketuk Jalur untuk merekam gerakan. Pilih klip di timeline lalu Edit. Ketuk layar untuk keluar dari mode Bersih. Video tersimpan lokal. Gunakan Galeri → Ke Foto untuk menyalin ke iPhone.'))});
for(const cmd of ['undo','redo'])bind(cmd,()=>{if(ed[cmd]()){dirty=true;select(Math.min(index,scene().frames.length-1))}});
$('seek').oninput=()=>{playing=false;position(Number($('seek').value));controls()};
window.onresize=style;window.onblur=reset;
document.addEventListener?.('visibilitychange',()=>{if(document.hidden)reset()});
safe(async()=>{const h=await rpc('init');yaw=pose[5]=h<0?0:-h;const a=yaw*Math.PI/180;pose[0]=3*Math.sin(a);pose[1]=-3*Math.cos(a);draw();requestAnimationFrame(frame)})();
})();
