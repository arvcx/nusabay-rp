'use strict';
// The city chooses and retains one vehicle per presentation. The inventory can
// pin an expected plate on open, never send a handle or name a vehicle to mutate.
(() => {
  let session;
  const mismatch='Kunci kendaraan tidak cocok.';
  const symbols={
    close:'M5 5l14 14M5 19 19 5',
    home:'M15 5l-7 7 7 7',
    sync:'M20 10a8.3 8.3 0 1 0-.8 7M20 5v5h-5',
    engine:'M12 2v10M6.6 5a9 9 0 1 0 10.8 0',
    locked:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM7 10V7a5 5 0 0 1 10 0v3m-5 4v3',
    unlocked:'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM7 10V7a5 5 0 0 1 9.8-1M12 14v3',
    lights:'M10 5a15 15 0 0 1 0 14C25 19 25 5 10 5ZM2 9l5-2M2 14l5-2M2 19l5-2',
    horn:'M3 9h5l7-5v16l-7-5H3Zm5 0v6m10-6q3 3 0 6m2-9q6 6 0 12',
    door:'M3 11l6-7h11v16H3ZM3 11h17m-4 4h1',
    hood:'M2 16v-4l8-2 4-5h6l2 6v5H2ZM3 5l7 5m-2 6a2 2 0 1 1-4 0m16 0a2 2 0 1 1-4 0',
    trunk:'M2 16v-4l5-2 4-5h5l4 5 2 2v4H2ZM2 4l5 6m1 6a2 2 0 1 1-4 0m16 0a2 2 0 1 1-4 0',
    window:'M3 15v-4l6-7h11v11M2 19h20m-11-7 4-5',
    up:'M12 20V4m-7 7 7-7 7 7',
    down:'M12 4v16m-7-7 7 7 7-7',
    share:'M9 6a5 5 0 1 1 1 9L5 20H2v-4l5.4-5.4A5 5 0 0 1 9 6ZM13 9h.1M19 15v7m-3.5-3.5h7'
  };
  const positions=['Depan kiri','Depan kanan','Belakang kiri','Belakang kanan','Kap mesin','Bagasi'];
  const live=s=>session===s&&!s.closing;
  const canShare=v=>v.owner===true&&!v.admin;
  const has=(mask,i)=>!!(mask&(1<<i));
  function element(tag,cls,text){
    const e=document.createElement(tag);e.className=cls;
    if(text!=null)e.textContent=text;
    return e;
  }
  function icon(name){
    const e=element('span','rf-icon');
    // Only the local path dictionary is SVG markup. Vehicle labels use textContent.
    e.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+symbols[name]+'"/></svg>';
    return e;
  }
  function key(s,id,label,glyph,fn,{selected,disabled=false,aria=label,cls=''}={}){
    const b=element('button','rf-key '+cls);
    b.type='button';b.dataset.cmd=id;b.setAttribute('aria-label',aria);
    if(selected!==undefined)b.setAttribute('aria-pressed',String(selected));
    if(glyph)b.append(icon(glyph));
    if(label)b.append(element('span','rf-caption',label));
    b.disabled=disabled;
    b.onclick=()=>{
      if(!live(s)||b.disabled||s.keys.get(id)!==b||(s.pending&&id!=='close'))return;
      return fn();
    };
    s.keys.set(id,b);
    return b;
  }
  function setPending(s,value){
    s.pending=value;s.unit.dataset.busy=value?'yes':'no';
    s.unit.setAttribute('aria-busy',String(value));
  }
  function note(s,msg,error=false){
    s.notice.textContent=msg;
    s.notice.dataset.error=error?'yes':'no';
  }
  function dispose(){
    if(!session)return;
    session.root.remove();
    session=null;
  }
  async function close(s){
    s.closing=true;
    try{await api({action:'close'});}
    catch(e){
      if(session!==s)return;
      s.closing=false;
      note(s,e.message||String(e),true);
    }
  }
  function reset(s,message){
    s.car=null;s.people=null;s.selection=null;
    show(s,'error',message);
  }
  function accept(s,v){
    if(!v||typeof v.plate!=='string'||!v.plate.trim()||typeof v.model!=='string'||!v.model.trim()||
       v.vehicleClass===13||pedalBikes.has(v.model.trim().toLowerCase())||
       (s.plate&&s.plate!==v.plate)||(s.model&&s.model!==v.model))
      throw Error(mismatch);
    s.plate=v.plate;s.model=v.model;s.car=v;
  }
  // All calls are serialized except closing. A stale reply cannot paint another key.
  async function perform(s,body,apply){
    if(!live(s)||s.pending)return;
    setPending(s,true);note(s,'Menghubungkan…');
    try{
      const result=await api(body);
      if(live(s))apply(result);
    }catch(e){
      if(!live(s))return;
      const message=e.message||String(e);
      if(!s.car||message.includes('tidak cocok'))reset(s,message);
      else note(s,message,true);
    }finally{if(session===s)setPending(s,false);}
  }
  function connect(s){
    const request={action:'remoteOpen'};
    if(s.plate)request.plate=s.plate;
    return perform(s,request,v=>{accept(s,v);show(s,'main');});
  }
  function command(s,op,on,index){
    const body={action:'remoteCommand',op,on};
    if(index!==undefined)body.index=index;
    return perform(s,body,v=>{
      accept(s,v);
      const msg=op==='window'?positions[index]+' · '+(on?'Turun':'Naik'):op==='horn'?'Klakson dibunyikan':'';
      show(s,s.page,msg);
    });
  }
  function main(s,panel){
    const v=s.car,bike=v.vehicleClass===8;
    const locksOff=bike||v.breached;
    const pad=element('div','rf-pad');
    pad.append(
      key(s,'lock',bike?'Motor':v.breached?'Terbuka':v.locked?'Buka':'Kunci',v.locked?'locked':'unlocked',
        ()=>command(s,'lock',!v.locked),{selected:!locksOff&&v.locked,disabled:locksOff,
          aria:bike?'Motor tanpa kunci pintu':v.breached?'Terbuka sampai masuk asuransi':v.locked?'Buka kunci':'Kunci kendaraan'}),
      key(s,'engine',v.engine?'Matikan':'Nyalakan','engine',()=>command(s,'engine',!v.engine),
        {selected:v.engine,cls:'rf-power',aria:(v.engine?'Matikan':'Nyalakan')+' mesin'}),
      key(s,'lights','Lampu','lights',()=>command(s,'lights',!v.lights),{selected:v.lights}),
      key(s,'horn','Klakson','horn',()=>command(s,'horn',true)),
      key(s,'doors','Pintu','door',()=>show(s,'doors'),{disabled:bike||!(v.availableDoors&63),aria:'Pintu, kap mesin dan bagasi'}),
      key(s,'windows','Jendela','window',()=>show(s,'windows'),{disabled:bike||!(v.availableWindows&15)})
    );
    panel.append(pad);
    if(canShare(v))panel.append(key(s,'share','Bagikan kunci','share',()=>people(s),{cls:'rf-wide'}));
  }
  function doors(s,panel){
    const pad=element('div','rf-doors');
    positions.forEach((name,i)=>{
      const on=has(s.car.doors,i);
      pad.append(key(s,'door-'+i,name,i===4?'hood':i===5?'trunk':'door',()=>command(s,'door',!on,i),
        {selected:on,disabled:!has(s.car.availableDoors,i),aria:(on?'Tutup ':'Buka ')+name.toLowerCase()}));
    });
    panel.append(pad);
  }
  function windows(s,panel){
    const grid=element('div','rf-windows');
    positions.slice(0,4).forEach((name,i)=>{
      grid.append(element('span','rf-position',name));
      for(const direction of ['down','up']){
        const down=direction==='down';
        grid.append(key(s,direction+'-'+i,'',direction,()=>command(s,'window',down,i),
          {disabled:!has(s.car.availableWindows,i),aria:(down?'Turunkan':'Naikkan')+' jendela '+name.toLowerCase()}));
      }
    });
    panel.append(grid);
  }
  const ids=rows=>new Set((Array.isArray(rows)?rows:[]).map(r=>r?.id).filter(id=>Number.isSafeInteger(id)&&id>0));
  function people(s,mutation){
    if(!canShare(s.car))return;
    const request=mutation?{action:mutation.give?'remoteGive':'remoteRevoke',target:mutation.id}:{action:'remotePeople'};
    return perform(s,request,data=>{
      const holders=ids(data.holders),nearby=ids(data.nearby);
      for(const id of holders)nearby.delete(id);
      s.people={nearby,holders};s.selection=null;
      show(s,'share',mutation?(mutation.give?'Kunci dipinjamkan':'Kunci ditarik')+' · ID '+mutation.id:'');
    });
  }
  function share(s,panel){
    const list=element('div','rf-list');
    for(const give of [true,false]){
      const rows=give?s.people.nearby:s.people.holders;
      const group=element('h3','rf-group',give?'Warga sekitar · 3 m':'Peminjam');
      if(give)group.append(key(s,'sync','','sync',()=>people(s),{aria:'Perbarui daftar',cls:'rf-plain'}));
      list.append(group);
      if(!rows.size)list.append(element('p','rf-empty',give?'Tidak ada warga di dekatmu.':'Belum ada peminjam.'));
      for(const id of rows){
        const label=(give?'Pinjamkan':'Tarik')+' · ID '+id;
        list.append(key(s,(give?'give-':'revoke-')+id,label,null,()=>{
          s.selection={give,id};show(s,'confirm');
        },{cls:'rf-wide'}));
      }
    }
    panel.append(list);
  }
  function confirm(s,panel){
    const {give,id}=s.selection;
    panel.append(element('h3','rf-target','ID '+id),
      element('p','rf-copy',give?'Pinjamkan salinan kunci? Akses berakhir saat kamu keluar dari kota atau kendaraan disimpan.':'Tarik kunci pinjaman warga ini?'),
      key(s,'confirm',give?'Pinjamkan kunci':'Tarik kunci',null,()=>people(s,s.selection),{cls:'rf-wide rf-action'}),
      key(s,'cancel','Batal',null,()=>show(s,'share'),{cls:'rf-wide'}));
  }
  function show(s,page,message=''){
    if(!live(s))return;
    const focused=document.activeElement?.dataset?.cmd;
    s.keys.clear();s.page=page;
    const v=s.car,home=page==='main',heading=element('header','rf-head');
    const back=page==='confirm'?'share':'main';
    const start=home||!v?
      key(s,'sync','','sync',()=>connect(s),{aria:'Perbarui status',cls:'rf-plain',disabled:!v}):
      key(s,'home','','home',()=>show(s,back),{aria:'Kembali',cls:'rf-plain'});
    const summary=element('div','rf-info');
    const title={doors:'Pintu & bagasi',windows:'Jendela',share:'Bagikan kunci',confirm:'Konfirmasi'};
    summary.append(element('small','rf-brand',title[page]||'NusaBay'),
      element('strong','rf-plate',v?v.plate:'REMOTE'));
    heading.append(start,summary,key(s,'close','','close',()=>close(s),{aria:'Tutup remote',cls:'rf-plain'}));
    const panel=element('div','rf-panel rf-page-'+page);
    if(home)main(s,panel);
    else if(page==='doors')doors(s,panel);
    else if(page==='windows')windows(s,panel);
    else if(page==='share')share(s,panel);
    else if(page==='confirm')confirm(s,panel);
    else if(page==='error')panel.append(element('p','rf-copy',message),key(s,'retry','Coba lagi','sync',()=>connect(s),{cls:'rf-wide'}));
    const name=element('h2','rf-model',v?carLabel(v):'Remote kendaraan');
    s.unit.replaceChildren(heading,name,panel,s.notice);
    const status=!v?'':v.breached?'Terbuka sampai asuransi':v.admin?'Kunci admin':v.owner?'Kunci pribadi':'Kunci pinjaman';
    note(s,page==='error'?'Tidak terhubung':message||status,page==='error');
    (s.keys.get(focused)||s.keys.get('close')).focus({preventScroll:true});
  }
  function open(plate){
    dispose();
    const root=element('div','rf-overlay');root.id='fi-remote';
    root.setAttribute('role','dialog');root.setAttribute('aria-label','Remote kendaraan');root.setAttribute('aria-modal','true');
    const unit=element('section','rf-unit'),notice=element('output','rf-status');
    notice.setAttribute('role','status');
    root.append(unit);document.body.append(root);
    const s=session={root,unit,notice,plate,keys:new Map()};
    show(s,'loading');
    return connect(s);
  }
  document.addEventListener('keydown',e=>{
    const s=session;
    if(!s||!live(s)||e.key!=='Escape')return;
    e.preventDefault();close(s);
  });
  window.FIRemote=Object.freeze({open,dispose,isOpen:()=>!!session});
})();
