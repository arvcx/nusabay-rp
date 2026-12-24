// The local HT frame and screen follow the supplied radio. Channel access,
// ownership, tuning and voice routes are always resolved outside the page.
'use strict';
const categories=[
  {name:'Polisi',color:'#3b82f6',items:[[1,'Patroli 1'],[2,'Patroli 2'],[3,'Taktis'],[4,'Detektif'],[5,'Komando'],[6,'Lalu lintas'],[7,'Lokasi kejadian']]},
  {name:'Medis',color:'#ef4444',items:[[10,'Darurat 1'],[11,'Darurat 2'],[12,'Rumah sakit'],[13,'Unit udara']]},
  {name:'Gabungan',color:'#f59e0b',items:[[20,'Operasi gabungan']]},
  {name:'Warga',color:'#22c55e',items:[[50,'Umum 1'],[51,'Umum 2'],[52,'Umum 3']]}
];
const labels=new Map(categories.flatMap(c=>c.items));
const tabs=[['radio','Radio'],['channels','Kanal'],['listen','Pantau'],['settings','Setelan']];
const paths={
  radio:'M5 4Q-1 11 5 18M19 4Q25 11 19 18M8 7Q5 11 8 15M16 7Q19 11 16 15M10 11a2 2 0 1 0 4 0a2 2 0 1 0-4 0M8 22l4-9 4 9M10 19h4',
  channels:'M4 4v7h5M4 11v8h5M13 5h8M13 11h8M13 19h8',
  listen:'M3 14v-2a9 9 0 1 1 18 0v2M3 14h5v7H5a2 2 0 0 1-2-2zM21 14h-5v7h3a2 2 0 0 0 2-2z',
  settings:'M9 4l1-2h4l1 2 2 1 3 .3 1.5 3-1.5 2v3l1.5 2-1.5 3-3 .4-2 1-1 2.3h-4l-1-2.3-2-1-3-.4-1.5-3 1.5-2v-3l-1.5-2 1.5-3L7 5zM8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0',
  mic:'M9 5a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4',
  muted:'M3 3l18 18M9 4a3 3 0 0 1 6 1v5M9 9v2a3 3 0 0 0 4 3M5 10v1a7 7 0 0 0 11 6M19 10v2M12 18v4',
  grip:'M8 5h1M8 12h1M8 19h1M15 5h1M15 12h1M15 19h1',
  star:'M12 2l3 6.4 7 .9-5 5 1.1 7L12 18l-6.1 3.3 1.1-7-5-5 7-.9z',
  users:'M4 9a4 4 0 1 0 8 0a4 4 0 1 0-8 0M2 21c0-8 13-8 13 0M16 5q7 4 0 8M18 16q4 1 4 5',
  power:'M12 2v10M6 5a9 9 0 1 0 12 0',x:'M5 5l14 14M19 5L5 19',
  check:'M4 12l5 5L20 6',delete:'M9 5h13v14H9l-7-7zM12 9l6 6M18 9l-6 6',
  volume:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8M19 5q6 7 0 14',
  signal:'M3 16h2v5H3zM8 13h2v8H8zM13 9h2v12h-2zM18 4h2v17h-2z',
  battery:'M2 6h17v12H2zM22 10v4M6 10v4M10 10v4M14 10v4',
  leave:'M10 3H3v18h7M9 12h12M16 7l5 5-5 5',lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3',
  zoom:'M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6',
  shrink:'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6',
  moon:'M20 14A9 9 0 1 1 10 3a8 8 0 0 0 10 11z',
  sun:'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M5 19l1-1M19 5l-1 1M19 19l-1-1',
  alarm:'M6 17V12a6 6 0 1 1 12 0v5M3 18h18v3H3zM12 2v1M3 5l1 1M21 5l-1 1',
  palette:'M12 22a10 10 0 1 1 10-10c0 6-11-1-9 6q2 4-1 4M7 9h1M12 6h1M16 9h1M6 14h1'
};
const pad=(v,d=2)=>String(v).padStart(d,'0');
const clamp=(n,max=1)=>Math.max(0,Math.min(max,n));
const defaults={theme:'dark',size:110,listSize:70,showList:true,volume:50,micClicks:true,devicePos:null,listPos:null};
const post=(action,data={})=>window.webkit.messageHandlers.radio.postMessage({action,...JSON.parse(JSON.stringify(data))});
const display=(x,y,scale)=>({left:x+'px',top:y+'px',transform:'scale('+scale+')'});
const ht=Vue.createApp({
  data:()=>({
    tabs,categories,emergency:[1,2,3,10,11,20],tab:'radio',ready:false,failure:'',busy:false,
    r:{members:[],listen:[],favorites:[],channel:0},volume:null,digits:'',monitor:'',call:'',
    notice:'',time:'',zoom:false,w:innerWidth||568,h:innerHeight||320,drag:null,press:null,pttEpoch:0,draft:null
  }),
  computed:{
    prefs(){return {...defaults,...this.r.settings,...this.draft};},
    members(){return this.people(this.r.channel);},
    hud(){
      const heard=this.r.members.filter(m=>m.channel>0 && this.r.listen.includes(m.channel) && m.talking);
      return [...this.members,...heard].slice(0,12);
    },
    deviceStyle(){
      const w=this.w,h=this.h;
      // For landscape phones the antenna may extend above the window. Keep all keys reachable.
      if(this.zoom){
        const s=Math.min((w-96)/256,(h-14)/420);
        return display((w-474*s)/2,(h-420*s)/2-534*s,s);
      }
      const scale=Math.min(w/475,h/622,h*(h<560?1.4:1.02)/1132*this.prefs.size/110);
      return this.place('devicePos',w-475*scale,h-1132*scale,scale,{x:.95,y:.98});
    },
    listStyle(){
      const factor=Math.min(this.prefs.listSize/100,this.w/236,this.h/(42+this.hud.length*33));
      return {...this.place('listPos',this.w-236*factor,this.h-(42+this.hud.length*33)*factor,factor,{x:.04,y:.06}),width:'236px'};
    }
  },
  methods:{
    pad,
    initials(name){return name.trim().split(/\s+/).slice(0,2).map(n=>n[0]).join('').toUpperCase();},
    label(id){const mhz=this.r.mhz&&this.r.channel===id?(' · '+Number(this.r.mhz).toFixed(3)+' MHz'):'';return (labels.get(id)||'Kanal umum')+mhz;},
    locked(id){return (id>=1&&id<=7)||(id>=10&&id<=13)||id===20;},
    status(id){return this.r.channel===id?'Terhubung':this.locked(id)?'Khusus petugas':'Terbuka';},
    people(id){
      return this.r.members.filter(m=>id>0 && m.channel===id)
        .map(m=>m.id===this.r.id?{...m,talking:!!this.r.transmitting}:m)
        .sort((a,b)=>Number(!!b.talking)-Number(!!a.talking)||a.name.localeCompare(b.name));
    },
    place(key,dx,dy,s,initial){
      const pos=this.drag?.key===key?this.drag.pos:this.prefs[key]||initial;
      return display(clamp(pos.x)*Math.max(0,dx),dy<0?dy:clamp(pos.y)*dy,s);
    },
    grab(e,key){
      if(this.zoom||this.drag||e.button!==0||!this.ready)return;
      const target=e.currentTarget,rect=target.getBoundingClientRect(),app=document.getElementById('app');
      const base=app.getBoundingClientRect(),dx=Math.max(1,this.w-rect.width),dy=Math.max(1,this.h-rect.height);
      this.drag={key,id:e.pointerId,x:e.clientX,y:e.clientY,dx,dy,
        pos:{x:clamp((rect.left-base.left)/dx),y:clamp((rect.top-base.top)/dy)}};
      target.setPointerCapture(e.pointerId);
    },
    move(e){
      const d=this.drag;if(!d||d.id!==e.pointerId)return;
      d.pos.x=clamp(d.pos.x+(e.clientX-d.x)/d.dx);d.pos.y=clamp(d.pos.y+(e.clientY-d.y)/d.dy);
      d.x=e.clientX;d.y=e.clientY;d.moved=true;
    },
    finish(e){
      const d=this.drag;if(!d||d.id!==e.pointerId)return;
      this.drag=null;
      if(d.moved && e.type==='pointerup')this.save({[d.key]:d.pos});
    },
    notify(text){
      this.notice=text;clearTimeout(this.noticeTimer);this.noticeTimer=setTimeout(()=>this.notice='',2600);
    },
    snapshot(next){
      if(!next || !Number.isInteger(next.revision) || !Array.isArray(next.members))return false;
      if(next.revision<this.r.revision)return true;
      if(next.stale){
        this.release();
        this.r={...next,powered:false,held:false,transmitting:false,channel:0,members:[],listen:[]};
        this.ready=false;this.failure='Sambungan HT terputus. Menunggu koneksi…';
        return true;
      }
      if(this.press && (!next.powered||next.channel!==this.r.channel))this.release();
      // An interruption or failed input route can cancel the native hold
      // before the finger lifts. A new transmission needs a new press.
      if(this.press&&!this.press.panic&&this.r.held&&next.held===false)this.press=null;
      if(!this.ready||next.callsign!==this.r.callsign)this.call=next.callsign||'';
      if(!next.powered||next.channel!==this.r.channel){this.digits='';this.switchTab('radio');}
      this.r=next;this.ready=true;this.failure='';
      return true;
    },
    async request(action,data={}){
      if(this.busy)return false;
      this.busy=true;
      try{
        const result=await post(action,data);
        if(result?.error || !this.snapshot(result))throw Error(result?.error||'HT belum tersambung.');
        if(action==='callsign')this.notify('Nama panggilan disimpan.');
        if(action==='panic')this.notify('Permintaan bantuan terkirim.');
        return true;
      }catch(e){
        const text=e.message||String(e);
        if(!this.ready)this.failure=text;else this.notify(text);
        return false;
      }finally{
        this.busy=false;
        // Several volume taps can arrive before the first reply. Keep the newest
        // preference and serialize writes so late replies cannot undo a later tap.
        if(action==='settings' && this.draft===data.settings)this.draft=null;
        if(this.draft)this.request('settings',{settings:this.draft});
      }
    },
    close(){this.release();post('close').catch(e=>this.notify(e.message));},
    switchTab(tab){
      this.release();this.tab=tab;
      if(this.$refs.scroll)this.$refs.scroll.scrollTop=0;
    },
    power(){if(this.ready)this.request('power',{powered:!this.r.powered});},
    save(patch){
      this.draft={...this.prefs,...patch};
      if(!this.busy)return this.request('settings',{settings:this.draft});
    },
    adjust(delta){if(this.ready && this.r.powered)this.save({volume:clamp(this.prefs.volume+delta,100)});},
    digit(n){if(this.digits.length<3)this.digits+=String(n);},
    async tune(id,listen=false){
      if(!Number.isInteger(id)||id<1||id>999)return this.notify('Pilih kanal 1–999.');
      if(!listen && id===this.r.channel)return this.switchTab('radio');
      if(listen && (id===this.r.channel||this.r.listen.includes(id)))return this.notify('Kanal ini sudah aktif.');
      if(await this.request(listen?'listen':'join',{id})){
        if(listen)this.monitor='';else this.switchTab('radio');
      }
    },
    isFavorite(id){return this.r.favorites.some(f=>f.channel===id);},
    favorite(id){
      const remove=this.isFavorite(id);
      if(!remove && this.r.favorites.length>=12)return this.notify('Maksimal 12 favorit.');
      const favorites=remove?this.r.favorites.filter(f=>f.channel!==id):[...this.r.favorites,{channel:id,label:labels.get(id)||'Kanal umum'}];
      return this.request('favorites',{favorites});
    },
    async ptt(down){
      const seq=++this.pttEpoch;
      try{
        const result=await post('ptt',{down});
        if(seq!==this.pttEpoch)return;
        if(result?.error)throw Error(result.error);
        this.snapshot(result);
      }catch(e){
        if(seq!==this.pttEpoch)return;
        if(down)this.release();
        this.notify(e.message||String(e));
      }
    },
    hold(e,panic){
      if(this.press || !this.r.powered || !this.r.channel || e.button!==0)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      this.press={id:e.pointerId,panic};
      if(panic)this.panicTimer=setTimeout(()=>this.request('panic'),1200);
      else this.ptt(true);
    },
    release(e){
      if(!this.press||(e&&e.pointerId!==this.press.id))return;
      const {panic}=this.press;this.press=null;clearTimeout(this.panicTimer);
      if(!panic)this.ptt(false);
    },
    key(e){
      if(e.key==='Escape')return this.close();
      if(e.target.tagName==='INPUT'||!this.r.powered||this.tab!=='radio'||this.r.channel)return;
      if(/^[0-9]$/.test(e.key))this.digit(e.key);
      else if(e.key==='Backspace')this.digits=this.digits.slice(0,-1);
      else if(e.key==='Enter')this.tune(+this.digits);
      else return;
      e.preventDefault();
    }
  },
  beforeUnmount(){this.stopMeasuring?.();this.removeResize?.();},
  mounted(){
    window.FiveIndRadio=this.snapshot;
    const now=()=>{const d=new Date();this.time=pad(d.getHours())+':'+pad(d.getMinutes());};
    now();setInterval(now,15000);
    // WKWebView can mount while hidden or before the walk panel lays out.
    const app=document.getElementById('app');
    const measure=()=>{
      const w=app.clientWidth,h=app.clientHeight;
      if(w>96 && h>14){this.w=w;this.h=h;}
    };
    measure();
    this.$nextTick(measure);
    if(typeof ResizeObserver==='function'){
      const observer=new ResizeObserver(measure);
      observer.observe(app);
      this.stopMeasuring=()=>observer.disconnect();
    }
    window.addEventListener('resize',measure);
    this.removeResize=()=>window.removeEventListener('resize',measure);
    window.addEventListener('pointermove',this.move);
    for(const event of ['pointerup','pointercancel','lostpointercapture'])window.addEventListener(event,e=>{this.finish(e);this.release(e);});
    for(const event of ['blur','pagehide'])window.addEventListener(event,()=>{this.drag=null;this.release();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.release();});
    window.addEventListener('keydown',this.key);
    this.request('state');
  }
});
ht.component('ico',{props:['name'],render(){return Vue.h('svg',{viewBox:'0 0 24 24','aria-hidden':'true'},[Vue.h('path',{d:paths[this.name]})]);}});
ht.component('stepper',{props:['value'],emits:['set'],template:
  '<div class="stepper"><button aria-label="Perkecil" :disabled="value<=60" @click="$emit(\'set\',value-10)">−</button><span>{{value}}%</span><button aria-label="Perbesar" :disabled="value>=140" @click="$emit(\'set\',value+10)">+</button></div>'});
ht.mount('#root');
