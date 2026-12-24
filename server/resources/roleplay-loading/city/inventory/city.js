'use strict';
// Ignore messages from a prior presentation of a reused WKWebView.
let epoch=0,place='',active=false;
const superseded=new Error('Inventory sudah ditutup.');
async function api(body) {
  const current=epoch;
  if(!active)throw superseded;
  try{return await window.webkit.messageHandlers.city.postMessage(body);}
  finally{if(epoch!==current)throw superseded;}
}
// crypto.randomUUID and HTMLDialogElement arrived after iOS 15.0.
function transactionID(){
  if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
function parking(){
  return state?.shop==='garage'||!!state?.garage||/^(starter1|garage[0-9]+|bike[0-9]+)$/.test(place);
}
function serviceOnly(){return parking()||place==='surgery1'||!!state?.waitingForShop||['bank','fuel','clothes','barber','surgery'].includes(state?.shop);}
const images={used_bottle:'water_bottle',bandage:'bandage',phone:'phone',radio:'radio',meal:'tosti',bread:'sandwich',water:'water_bottle',juice:'juice',pistol:'weapon_pistol',pistol50:'weapon_pistol50',ceramic:'weapon_ceramicpistol'};
const partNames={top:'Baju',mask:'Masker',hat:'Topi',glasses:'Kacamata',legs:'Celana',shoes:'Sepatu',hair:'Rambut'};
const guns=['pistol','pistol50','ceramic'];
let state,busy=false,pending=null,refreshId=0,updateDialog=null,changedWhileBusy=false;
let dialogId=0,nextPulse=null,pulseTask=null;
const cashSlot=40;
const money=n=>'$'+n.toLocaleString('en-US');
function tell(s){if(!active||s===superseded.message)return;const el=document.querySelector('#city-msg');const dialog=document.querySelector('#city-dialog');
  (dialog.open?dialog:document.body).append(el);el.textContent=String(s);clearTimeout(tell.timer);tell.timer=setTimeout(()=>el.textContent='',3500);}
function modal(title){stopPump();cancelTouch();++dialogId;updateDialog=null;
  el('city-back').textContent=fitting?'Kembali':serviceOnly()||!state?'Tutup':'Kembali';
  el('city-msg').textContent='';const d=document.querySelector('#city-dialog');d.querySelector('h2').textContent=title;const c=d.querySelector('#city-content');c.replaceChildren();if(!d.open){
    if(typeof d.showModal==='function')d.showModal();
    else{d.setAttribute('open','');d.open=true;el('bag').hidden=true;}
  }
  d.scrollTop=0;return c;}
function button(c,text,fn){
  const b=document.createElement('button'),id=dialogId;
  b.textContent=text;
  b.onclick=()=>Promise.resolve().then(()=>{
    if(active&&dialogId===id&&!b.disabled)return fn();
  }).catch(e=>tell(e.message||e));
  c.append(b);return b;
}
function closeDialog(){stopPump();++dialogId;stopFitting();updateDialog=null;const d=document.querySelector('#city-dialog');if(d.open){
    if(typeof d.close==='function')d.close();
    else{d.removeAttribute('open');d.open=false;el('bag').hidden=!state||serviceOnly();}
  }}
function count(c,value=1,max=2000000000){const i=document.createElement('input');i.type='number';i.inputMode='numeric';i.min=1;i.max=max;i.value=value;i.setAttribute('aria-label','Jumlah');c.append(i);return ()=>Number(i.value);}
const salvage={glass:['Kaca','🫙'],plastic:['Plastik','🧴'],can:['Kaleng','🥫'],wood:['Kayu','🪵']};
function item(name,amount,slot){
  const material=salvage[name];
  const [label,,weight]=state.catalog?.[name]||[material?.[0]||(name==='cash'?'Uang tunai':name),0,0];
  return {name,label,amount,slot,weight,look:window.FIShop?.look(name),image:['ring','bouquet'].includes(name)?name+'.svg':name==='ipad'?'ipad.svg':name==='lockpick'?'lockpick.svg':name==='cash'?'cash.svg':images[name]?images[name]+'.png':null,material:material?.[1],
    info:{},description:label,type:'item',useable:!['ring','bouquet'].includes(name)&&!material&&name!=='cash'&&name!=='used_bottle',unique:['ring','bouquet'].includes(name)||name==='radio'||name==='ipad'||name==='phone'};
}
// A reused inventory may still receive pre-migration or temporary admin keys.
const pedalBikes=new Set(['bmx','cruiser','fixter','scorcher','tribike','tribike1','tribike2','tribike3','inductor','inductor2','indutor','indutor2']);
const keyId=k=>k.adminSerial?'admin:'+k.adminSerial:k.borrowed?'loan:'+k.plate:k.plate;
// Match the website prize name while keeping the model ID and plate intact for the server.
function carLabel(car){
  switch(car.model.toLowerCase()){
    case 'comet2':return 'COMET';
    case '20gt500':return 'Ford Mustang Shelby GT500';
    default:return car.model.toUpperCase();
  }
}
function onRegistryRefresh(render){
  const snapshot=state;
  updateDialog=()=>{if(state!==snapshot && document.querySelector('#city-dialog').open)render();};
}
// Physical slots 1–39 are authoritative, including the first five keyboard shortcuts.
// Only the visual order around the wallet and keys belongs to this device.
let orderOwner,orderTokens=[],grid=[],tokenSlots;
const orderKey=()=>`fiveind.bag.order.v1.${orderOwner}`;
function arrangeGrid(bag){
  if(orderOwner!==(state.owner||state.id)){
    orderOwner=state.owner||state.id;orderTokens=[];
    try{const saved=JSON.parse(localStorage.getItem(orderKey()));if(Array.isArray(saved))orderTokens=saved;}catch{}
  }
  tokenSlots=new Map(bag.filter(i=>i.key||i.name==='cash').map(i=>[i.name,i.slot]));
  for(let i=6;i<cashSlot;i++)tokenSlots.set(i,i);
  const missing=new Set(tokenSlots.keys()),kept=orderTokens.filter(t=>missing.delete(t));
  grid=[1,2,3,4,5,...[...missing,...kept].map(t=>tokenSlots.get(t))];
}
function reorderProjection(from,to){
  const a=grid.indexOf(from),b=grid.indexOf(to);
  if(a<5||b<5){tell('Kotak 1–5 khusus barang pintasan.');return;}
  [grid[a],grid[b]]=[grid[b],grid[a]];
  const names=new Map([...tokenSlots].map(([name,slot])=>[slot,name]));
  orderTokens=grid.slice(5).map(slot=>names.get(slot));
  drawItems();
  try{localStorage.setItem(orderKey(),JSON.stringify(orderTokens));}
  catch{tell('Posisi uang dan kunci hanya tersimpan selama tas terbuka.');}
}
// Pulses can arrive during the first read, an action, or another pulse read.
// Keep only the latest revision and wallet, but latch changes to keys (same revision).
function drainPulses(){
  if(pulseTask || !nextPulse || !active || !state || busy)return pulseTask;
  const data=nextPulse,current=epoch;
  nextPulse=null;
  if(Number.isSafeInteger(data.value)&&data.value<state.revision)return;
  const moneyChanged=Number.isSafeInteger(data.cash)&&data.cash!==state.cash;
  if(!moneyChanged&&(state.shop==='fuel'||(!data.locksChanged&&data.value===state.revision)))return;
  pulseTask=refresh().catch(e=>tell(e.message||e)).finally(()=>{
    if(current!==epoch)return;
    pulseTask=null;
    return drainPulses();
  });
  return pulseTask;
}
function resumeView(current){
  if(current!==epoch)return;
  busy=false;
  drainPulses();
}
async function refresh(){
  if(window.FIRemote?.isOpen())return;
  // A fresh read also covers any change reported before it started.
  nextPulse=null;
  // The native bridge answers `state` from its cache without ever forwarding
  // it, so the remembered counter is the only way the server can tell which
  // shop is open. Send it or every counter resolves to no shop at all.
  const id=++refreshId,next=await api({action:'state',gifts:1,place});
  if(id!==refreshId || (state && state.id===next.id && state.revision>next.revision))return;
  cancelTouch();
  state=next;
  place=next.place||place;
  if(state.shop==='fuel'||state.shop==='bank'||state.waitingForShop==='bank'){
    // These counters do not need the bag, key layout, thumbnails or fitting room.
    el('bag').hidden=true;
    if(updateDialog)updateDialog();
    return;
  }
  state.stock??=[];state.drops??=[];state.slots??=[];state.keys??=[];
  state.keys=state.keys.filter(k=>k.vehicleClass!==13&&!pedalBikes.has(String(k.model).trim().toLowerCase()));
  state.wear??={};state.cash??=0;
  if(state.shop==='arms')state.stock=window.FIShop?.offers(state.stock,state.catalog)||[];
  if(window.FISurgery?.isOpen()){window.FISurgery.sync(state);return;}
  if(window.FIClothes?.isOpen()){window.FIClothes.sync(state);return;}
  if(updateDialog)updateDialog();
  presentBag();
}
function presentBag(){
  state.slots=state.slots.filter(s=>s.item!=='cash' && s.slot>0 && s.slot<cashSlot);
  const bag=state.slots.map(s=>item(s.item,s.qty,s.slot));
  // Project the authoritative wallet once. The cash stack is never part of a layout update.
  if(state.cash>0)bag.push({...item('cash',state.cash,cashSlot),unique:true,description:'Pilih Berikan untuk menyerahkan uang tunai kepada warga di dekatmu.'});
  // Keys are non-transferable projections of the owner's registry. Never serialize them into bag layout.
  let free=cashSlot+1;
  for(const k of state.homeKeys||[]) {
    bag.push({name:'key:home:'+k.id,label:'Kunci rumah · '+k.name,
      description:k.locked?'Terkunci':'Terbuka untuk tamu',amount:1,slot:free++,weight:0,
      info:{},type:'item',useable:true,unique:true,key:true,home:true});
  }
  for(const k of state.keys||[]) {
    const prefix=k.borrowed?'Kunci pinjaman ':k.adminSerial?'Kunci admin ':'Kunci ';
    bag.push({name:'key:'+keyId(k),label:prefix+carLabel(k)+' · '+k.plate,borrowed:!!k.borrowed,
      description:carLabel(k)+' · '+(k.borrowed?'Pinjaman':k.lotName||k.plate),
      amount:1,slot:free++,weight:0,info:{},type:'item',useable:true,unique:true,key:true});
  }
  arrangeGrid(bag);
  let other;
  if(state.stock.length)other={name:'shop-'+state.shop,label:state.shop==='arms'?'Ammu-Nation':'Minimarket',slots:state.stock.length,maxweight:120000,inventory:state.stock.map((s,i)=>({...item(s.item,s.stock??1,i+1),price:s.price,held:state.shop==='arms'&&s.held>0}))};
  else if(state.drops.length)other={name:'ground',label:'Di tanah',slots:state.drops.length,maxweight:150000,inventory:state.drops.map((s,i)=>({...item(s.item,s.qty,i+1),drop:s.id}))};
  renderBag(bag,free-1,other);
}
async function transact(data){
  if(busy)throw Error('Tunggu transaksi sebelumnya.');
  const current=epoch,key=JSON.stringify(data);
  if(!pending||pending.key!==key)pending={key,nonce:transactionID()};
  busy=true;changedWhileBusy=false;
  try{
    const result=await api({...data,nonce:pending.nonce});pending=null;
    if(fitting && (data.action==='appearance'||data.action==='toggle')){
      // Keep the preview until the authoritative look is in the native loadout.
      try{await refresh();}
      catch(e){
        if(current===epoch){
          closeDialog();const c=modal('Penampilan tersimpan');
          c.textContent='Pembelian berhasil. Muat ulang untuk melihat perubahan.';
          button(c,'Muat ulang',()=>openView(place));
        }
        return;
      }
      if(current===epoch)closeDialog();
      if(current===epoch){services();tell(partNames[data.part]+' sudah diganti.');}
      return;
    }
    closeDialog();
    // The server returns the exact layout from the debit. Reuse it for
    // an ordinary bag, but reload stock, intervening pulses and old servers.
    const meal=data.action==='use' && data.item!=='bandage' && Number.isFinite(result?.food) && Number.isFinite(result?.water);
    if((meal||data.action==='layout') && result?.ok && Array.isArray(result.slots) && !changedWhileBusy &&
       !state.shop && !state.stock.length && !state.drops.length && data.revision===state.revision &&
       result.revision===state.revision+1){
      ++refreshId;cancelTouch();
      state.slots=result.slots;state.revision=result.revision;
      if(meal)Object.assign(state,{items:result.items,food:result.food,water:result.water});
      presentBag();return;
    }
    if(data.action==='toggle'&&result?.wear){state.wear=result.wear;renderGear();return;}
    if(data.action==='refuel' && result?.fuel) {
      const notice=(result.fuel.electric?'Daya':'Bensin')+' bertambah '+result.qty+(result.fuel.electric?' kWh':' L')+' · '+money(result.price);
      state.fuel=result.fuel;
      // A retried receipt may already be reflected in our last wallet refresh.
      state.cash=Number.isSafeInteger(result.cash)?result.cash:Math.max(0,state.cash-result.price);
      ++refreshId;services();tell(notice);
      // A complete receipt already has the tank and current wallet. Avoid
      // reloading the entire city inventory unless a separate change arrived.
      if(!changedWhileBusy && result.ok && result.fuel.vehicle===data.tank &&
         result.fuel.rate===data.quotedRate && Number.isSafeInteger(result.cash))return;
      try{await refresh();if(epoch===current)tell(notice);}catch{ /* The receipt already confirms delivery. */ }
      return;
    }
    if(data.action==='giveCash'){
      const notice='Kamu memberikan '+money(data.qty)+' kepada ID #'+data.target+'.';
      try{await refresh();tell(notice);}catch{if(current===epoch)tell(notice+' Saldo akan diperbarui saat tersambung.');}
      return;
    }
    if(data.action==='give'){
      const notice='Kamu memberikan '+data.qty+'× '+item(data.item,data.qty).label+' kepada ID #'+data.target+'.';
      try{await refresh();tell(notice);}catch{if(current===epoch)tell(notice+' Tas akan diperbarui saat tersambung.');}
      return;
    }
    if(data.action==='deposit'||data.action==='withdraw'){
      const notice=(data.action==='deposit'?'Setoran ':'Penarikan ')+money(data.qty)+' berhasil.';
      // The receipt already confirms the movement if the native wallet refresh fails.
      Object.assign(state,{cash:result.cash,bank:result.bank,revision:result.revision});
      services();tell(notice);
      try{await refresh();}catch{if(current===epoch)tell(notice+' Saldo akan diperbarui saat tersambung.');}
      return;
    }
    await refresh();if(['refuel','appearance'].includes(data.action))services();
  }
  catch(e){if(current===epoch){await refresh().catch(()=>{});if(current===epoch)tell(e.message||e);}throw e;}
  finally{resumeView(current);}
}
function cashMenu(value=Number(vm.transferAmount)||1) {
  const c=modal('Uang tunai');
  const info=document.createElement('p');c.append(info);
  const n=count(c,value,state.cash),input=c.querySelector('input');
  input.setAttribute('aria-label','Nominal uang tunai');input.step=1;
  const give=button(c,'Berikan',()=>{const qty=n();closeDialog();return offerGive(cashSlot,qty);});give.className='primary';
  updateDialog=input.oninput=()=>{
    input.max=state.cash;
    info.textContent='Tunai tersedia '+money(state.cash);
    const valid=Number.isSafeInteger(n()) && n()>=1 && n()<=state.cash;
    give.disabled=!valid;
    give.textContent=valid?'Berikan · '+money(n()):state.cash?'Masukkan $1 hingga '+money(state.cash):'Tidak ada uang tunai';
  };
  input.oninput();
}
// Berikan's side list: the people in reach, one tap arms a row and a second one gives.
let giveTurn=0;
function hideGivers(){
  ++giveTurn;const box=el('givers');
  if(!box.hidden){box.hidden=true;box.replaceChildren();}
}
async function offerGive(slot,qty=vm.transferAmount){
  const it=vm.getItemInSlot(slot);
  if(!it||!active)return;
  if(!canGive(it.name))return tell('Barang ini tidak bisa diberikan.');
  if(!Number.isSafeInteger(qty)||qty<1)return tell('Isi jumlah dulu, lalu seret barang ke Berikan.');
  const cash=it.name==='cash';
  if(qty>it.amount)return tell(cash?'Uang tunai tidak cukup.':'Jumlah melebihi stok.');
  const what=cash?money(qty):qty+'× '+it.label,turn=++giveTurn,box=el('givers'),status=node('p','Mencari warga dalam jarak 3 meter…');
  showPad(false);
  box.replaceChildren();box.append(node('strong','Berikan '+what));box.append(status);box.hidden=false;
  const d=await api(cash?{action:'near',item:'cash'}:{action:'near'});
  if(turn!==giveTurn)return;
  if(cash&&d.cash<qty){status.textContent='Uang tunai tidak cukup.';return;}
  const options=(d.nearby||[]).filter(p=>p.give&&p.id!==state.id);
  status.textContent=options.length?'Ketuk ID, lalu ketuk sekali lagi.':'Tidak ada warga dalam jarak 3 meter.';
  let armed=null;
  for(const p of options){
    const label='Kantong #'+p.id,b=node('button',label);
    b.onclick=()=>{
      if(turn!==giveTurn||busy||!active)return;
      if(armed!==b){
        if(armed){armed.textContent=armed.label;armed.className='';}
        armed=b;b.label=label;b.textContent='Ketuk lagi · #'+p.id;b.className='armed';return;
      }
      // A failed send keeps the row armed: the next tap retries with the same nonce.
      return transact(cash?{action:'giveCash',item:'cash',target:p.id,qty}:{action:'give',target:p.id,item:it.name,qty})
        .then(()=>{if(turn===giveTurn)hideGivers();},()=>{});
    };
    box.append(b);
  }
  if(!options.length){const again=node('button','Cari lagi');again.onclick=()=>offerGive(slot,qty).catch(e=>tell(e.message||e));box.append(again);}
  const cancel=node('button','Batal');cancel.onclick=hideGivers;box.append(cancel);
}
function bandageMenu(c=modal('Bandage'),slot){
  const info=document.createElement('p');
  info.textContent='Gunakan satu perban. Untuk menolong, tetap dalam jarak 3 meter sampai selesai.';
  c.append(info);
  const full=state.health>=100;
  const apply=button(c,full?'Kondisimu sudah pulih':'Pakai sendiri · +15 HP',()=>{
    if(!Number.isSafeInteger(slot)||!Number.isSafeInteger(state.revision))return transact({action:'use',item:'bandage'});
    if(vm.getItemInSlot(slot)?.name!=='bandage')return tell('Isi tas berubah. Pilih perban lagi.');
    return transact({action:'use',item:'bandage',slot,revision:state.revision});
  });
  apply.disabled=full;apply.className='primary';
  button(c,'Tolong warga · 20 dtk',()=>{closeDialog();return api({action:'bandage'});});
}
const sharedAccess='Siapa pun bisa mengemudi tanpa kunci sampai kendaraan masuk asuransi.';
function lockpickMenu(c=modal('Lockpick'),offer){
  if(offer){
    c.append(node('p','Peralatan · '+(state.catalog?.lockpick?.[2]??100)+' g · Tas '+offer.held+'/'+offer.limit));
    c.append(node('p','Sekali pakai untuk mobil atau motor warga lain. Jika berhasil, semua warga bisa mengemudi sampai kendaraan masuk asuransi.'));
    if(offer.held>=offer.limit){c.append(node('p','Batas lockpick di tas sudah tercapai.'));return;}
    button(c,'Beli · '+money(offer.price),()=>transact({action:'buy',item:'lockpick',qty:1})).className='primary';
    return;
  }
  c.append(node('p','Berdiri maksimal 3,5 m dari mobil atau motor terdaftar milik warga lain. Kendaraan harus kosong dan berhenti.'));
  c.append(node('p','Untuk motor atau mobil yang tidak terkunci, mesin harus mati.'));
  c.append(node('p','Jika berhasil, semua warga bisa naik dan mengemudi berulang kali tanpa kunci sampai kendaraan masuk asuransi.'));
  c.append(node('p','Satu lockpick terpakai saat mulai, termasuk jika batal atau gagal.'));
  button(c,'Pakai · 1 lockpick',runLockpick).className='primary';
}
async function runLockpick(){
  if(busy||!active)return;
  const game=window.FILockpick;
  if(!game?.play)return tell('Minigame belum tersedia.');
  const current=epoch,nonce=transactionID();
  let timer,probe,problem='',started=false,notice;
  busy=true;closeDialog();
  try{
    tell('Memeriksa kendaraan terdekat…');
    const challenge=await api({action:'lockpickStart',nonce});
    started=true;
    timer=setInterval(()=>{
      if(probe||current!==epoch)return;
      probe=api({action:'lockpickProbe',nonce}).catch(e=>{
        if(current!==epoch)return;
        problem=e.message||String(e);game.cancel();
      }).finally(()=>{probe=null;});
    },1200);
    const result=await game.play(challenge);
    clearInterval(timer);
    if(probe)await probe;
    if(current!==epoch)return;
    if(result.cancelled||problem){
      notice=problem||'Dibatalkan. Satu lockpick terpakai.';
    }else{
      const outcome=await api({action:'lockpickFinish',nonce,taps:result.taps});
      started=false;
      if(outcome.success){
        const mode=outcome.mode??challenge.mode;
        const status=mode==='motorcycle'?'Kontak motor siap':mode==='ignition'?'Kontak mobil siap':'Pintu terbuka';
        const c=modal(status+' · +250 XP · Level '+outcome.level);
        c.append(node('p',sharedAccess));
        // Closing the inventory must not depend on a second trip to the server.
        button(c,'Tutup tas',requestClose).className='primary';
      }else notice='Lockpick gagal. Satu lockpick terpakai.';
    }
  }catch(e){
    notice=e.message||String(e);
  }finally{
    clearInterval(timer);
    if(current===epoch&&started)await api({action:'lockpickCancel',nonce}).catch(()=>{});
    if(current===epoch){
      if(notice)tell(notice);
      await refresh().catch(()=>{if(current===epoch)tell((notice?notice+' ':'')+'Buka lagi tas untuk memperbarui jumlah.');});
      resumeView(current);
    }
  }
}
let phoneFrame=null;
function closePhoneOverlay(){ if(phoneFrame){ try{phoneFrame.remove();}catch(e){} phoneFrame=null; } }
// Admin panel overlay. Same iframe pattern as the phone: the panel is a
// WebView app in its own folder, so it can be restyled by dropping files into
// ui-overrides/admin/ without touching the inventory bundle.
let adminFrame = null;
function openAdminOverlay(){
  if(adminFrame)return;
  adminFrame=document.createElement('iframe');
  adminFrame.id='nusabay-admin-frame';
  adminFrame.src='../admin/index.html';
  adminFrame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483001;background:rgba(2,6,12,.72);';
  document.body.append(adminFrame);
  const frame=adminFrame;
  frame.addEventListener('load',()=>{
    try{frame.contentWindow?.adminEvent?.('open',{});}catch(e){}
  });
}
function closeAdminOverlay(){
  const frame=adminFrame;
  adminFrame=null;
  if(frame)frame.remove();
}
// The panel asks to close itself through the shared city bridge.
window.addEventListener('message',event=>{
  if(event.data?.adminClose===true)return closeAdminOverlay();
});
function openPhoneOverlay(){
  if(phoneFrame){return;}
  phoneFrame=document.createElement('iframe');
  phoneFrame.id='nusabay-phone-frame';
  phoneFrame.src='../phone/index.html';
  phoneFrame.setAttribute('allow','microphone');
  phoneFrame.style.cssText='position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483000;background:rgba(2,6,12,.58);';
  document.body.append(phoneFrame);
  const frame=phoneFrame;
  const push=async(open)=>{
    try{
      const current=epoch;
      const res=await api({action:'phone',op:'state'});
      if(!phoneFrame||phoneFrame!==frame)return;
      frame.contentWindow?.postMessage({action:open?'open':'update',data:res?.phone||res},'*');
    }catch(e){}
  };
  frame.onload=()=>push(true);
  push(true);
}
window.addEventListener('message',async event=>{
  const msg=event.data?.nusabayPhone;
  if(!msg||!phoneFrame)return;
  if(msg.action==='close'){closePhoneOverlay();return;}
  try{
    const current=epoch;
    const payload={...msg,op:msg.action,action:'phone'};
    const res=await api(payload);
    if(phoneFrame&&epoch===current)phoneFrame.contentWindow?.postMessage({action:'update',data:res?.phone||res},'*');
  }catch(e){}
});
async function openDevice(action){
  if(busy)return;
  const current=epoch;
  busy=true;
  try{return await api({action});}
  finally{resumeView(current);}
}
function use(name,slot){
  if(window.FIShop?.cosmetic(name))return window.FIShop.accessoryMenu(name);
  if(name==='lockpick')return lockpickMenu();
  if(name.startsWith('key:'))return keyMenu(name.slice(4));
  if(name==='used_bottle'||salvage[name]){tell('Barang temuan disimpan di tas.');return;}
  if(name==='bandage')return bandageMenu(undefined,slot);
  if(name==='ipad')return openDevice('openTablet');
  if(name==='phone')return openPhoneOverlay();
  if(name==='radio')return openDevice('openRadio');
  if(guns.includes(name))return api({action:'equip',item:name});
  const food=['meal','bread'].includes(name),drink=['water','juice'].includes(name);
  if(food||drink){
    const level=food?state.food:state.water;
    if(Number.isFinite(level)&&Math.round(level)>=100)
      return tell(food?'Kamu masih kenyang. Makanan tetap di tas.':'Kamu belum haus. Minuman tetap di tas.');
    if(Number.isSafeInteger(state.revision)&&Number.isSafeInteger(slot))
      return transact({action:'use',item:name,slot,revision:state.revision});
  }
  return transact({action:'use',item:name});
}
async function togglePart(part){
  if(!fittedNames[part])return;
  const current=epoch;
  await transact({action:'toggle',part});
  if(current===epoch)tell(fittedNames[part]+(state.wear[part]?.off?' dilepas.':' dipakai.'));
}
function cityWardrobe(){
  const c=modal('Pakaian');
  for(const [part,label] of Object.entries(fittedNames)){
    const missing=state.wear?.[part]?.equipped===false;
    button(c,missing?label+' · Kosong':(worn(part)?'Lepas ':'Pakai ')+label,()=>togglePart(part)).disabled=missing;
  }
}
async function civicMenu(operation='status',target){
  const c=modal('Pemerintah · Balai Kota'),turn=dialogId;
  c.append(node('p','Memeriksa data warga…'));
  let row;
  try {row=await api({action:'civic',operation,target});}
  catch(err){
    if(turn===dialogId && active){c.replaceChildren(node('p',err.message||String(err)));button(c,'Perbarui',()=>civicMenu());}
    return;
  }
  if(turn!==dialogId||!active)return;
  c.replaceChildren();
  if(operation==='issue')c.append(node('p','KTP warga #'+target+' sudah terbit.'));
  if(row.id){
    const card=node('section','');card.className='civic-card';
    card.append(node('small','NusaBay  /  KARTU TANDA PENDUDUK'),node('h3',row.name),
      node('strong','KTP '+String(row.id).padStart(8,'0')),
      node('p','Terbit '+new Date(row.issued*1000).toLocaleDateString('id-ID',{timeZone:'Asia/Jakarta'})));
    c.append(card);
  }
  if(!row.nearby)c.append(node('p','Datang ke Balai Kota di Alta Street, dekat koordinat −545, −204. Buka Tas → Identitas → Pemerintah.'));
  else if(row.duty==='duty'){
    c.append(node('p','Tugas layanan KTP · 15 menit. Pemohon harus berada dalam jarak 3 meter.'));
    if(!row.queue.length)c.append(node('p','Belum ada pemohon di dekatmu.'));
    for(const person of row.queue)button(c,'Terbitkan KTP · #'+person.id,()=>civicMenu('issue',person.id));
  }else if(row.duty==='apply'){
    c.append(node('p','Permohonan aktif selama 2 menit. Dekati petugas, lalu tekan Perbarui untuk melihat KTP.'));
  }else{
    if(!row.id)button(c,'Ajukan KTP',()=>civicMenu('apply')).className='primary';
    button(c,'Mulai tugas pelayanan',()=>civicMenu('duty'));
  }
  if(row.duty)button(c,row.duty==='apply'?'Batalkan permohonan':'Selesai bertugas',()=>civicMenu('cancel'));
  button(c,'Perbarui',()=>civicMenu());
}
// Citizen actions. Every button here posts a roleplay verb; the server decides
// whether the job, distance and duty state allow it. The UI never gates on
// its own copy of the rules, so a stale client cannot act on stale policy.
async function roleplayMenu(){
  const c=modal('Aksi warga'),turn=dialogId;
  let near=[];
  try{
    const d=await api({action:'near'});
    if(turn!==dialogId||!active)return;
    near=(d.nearby||[]).filter(p=>p.id!==state.id);
  }catch(err){
    if(turn===dialogId&&active)c.append(node('p',err.message||String(err)));
    return;
  }
  const send=async(body,label)=>{
    if(busy||!active)return;
    const current=epoch;
    busy=true;
    try{
      const res=await api(body);
      if(current!==epoch)return;
      if(res&&res.ok===false)throw Error(res.error||'Aksi ditolak.');
      closeDialog();
      tell(label);
    }catch(err){
      if(current===epoch)tell(err.message||String(err));
    }finally{
      if(current===epoch)busy=false;
    }
  };

  c.append(node('p','Panggil bantuan ke lokasi ini. Petugas akan menerima titik lokasimu.'));
  button(c,'Panggil 911',()=>send({action:'police.call'},'Panggilan darurat dikirim.'));

  if(!near.length){
    c.append(node('p','Tidak ada warga dalam jarak 3 meter.'));
    return;
  }
  c.append(node('p','Pilih warga di sekitarmu.'));
  for(const person of near){
    const who='Kantong #'+person.id;
    const row=node('section','');
    row.append(node('strong',who));
    button(row,'Tangkap',()=>send({action:'police.arrest',target:person.id,stars:1},'Warga #'+person.id+' ditangkap.'));
    button(row,'Rawat',()=>send({action:'medical.heal',target:person.id},'Warga #'+person.id+' dirawat.'));
    button(row,'Rampok tunai',()=>{
      const ask=modal('Rampok '+who),amount=node('input');
      amount.type='number';amount.min='1';amount.value='100';
      ask.append(node('p','Jumlah tunai yang diminta. Server membatasi sesuai isi dompet korban.'),amount);
      button(ask,'Rampok',()=>send({action:'crime.rob',target:person.id,amount:Number(amount.value)||0},'Permintaan rampok dikirim.')).className='primary';
      button(ask,'Batal',()=>roleplayMenu());
    });
    c.append(row);
  }
  button(c,'Perbarui',()=>roleplayMenu());
}
function cityIdentity(){
  // Information only: cash, clothes and the map have their own places in the bag.
  const c=modal((state.name||'Warga')+' · #'+state.id),body=node('p',''),needs=node('p','');
  button(c,'Pemerintah · KTP',()=>civicMenu()).className='primary';
  button(c,'Aksi warga · 911 / tangkap / rawat / rampok',()=>roleplayMenu());
  if(state.isAdmin)button(c,'Panel admin',()=>{closeDialog();openAdminOverlay();});
  c.append(node('p',state.role||'Warga'));c.append(body);c.append(needs);
  c.append(node('p','Tahan barang lalu geser ke kotak tujuan. Kotak 1–5 adalah pintasan. Untuk memberi, isi jumlah lalu seret barang ke Berikan. Ketuk barang untuk melihat pilihannya.'));
  const percent=n=>Number.isFinite(n)?n.toLocaleString('id-ID',{maximumFractionDigits:2})+'%':'—';
  updateDialog=()=>{
    body.textContent='Kesehatan '+percent(state.health)+' · Pelindung '+percent(state.armor);
    needs.textContent='Kenyang '+percent(state.food)+' · Cairan tubuh '+percent(state.water);
  };
  updateDialog();
}
function openRemote(plate){
  if(!active||busy)return;
  ++refreshId;cancelTouch();closeDialog();resetView();
  state=null;place='remoteKey';el('loading').hidden=true;
  if(!window.FIRemote){modal('Remote kendaraan').textContent='Remote belum tersedia.';return;}
  busy=true;
  return window.FIRemote.open(plate);
}
function recallButton(c,key){
  if(!key.lent||key.adminSerial||key.borrowed)return;
  button(c,'Tarik semua pinjaman',()=>{
    if(busy||!active)return;
    const current=epoch,id=keyId(key);
    const confirm=modal('Tarik semua pinjaman?');
    confirm.append(node('p','Semua peminjam akan kehilangan akses ke '+carLabel(key)+' · '+key.plate+', termasuk yang jauh dari sini.'));
    button(confirm,'Ya, tarik semua',async()=>{
      if(current!==epoch||busy)return;
      busy=true;
      try{
        const result=await api({action:'remoteRecall',plate:key.plate,model:key.model});
        if(!result?.ok)throw Error('Kunci pinjaman belum bisa ditarik.');
        closeDialog();
        tell('Semua kunci pinjaman sudah ditarik.');
        await refresh().catch(()=>{if(current===epoch)tell('Kunci ditarik. Buka kembali tas untuk memperbarui daftar.');});
      }finally{resumeView(current);}
    }).className='primary';
    button(confirm,'Batal',()=>{if(!busy&&current===epoch)return keyMenu(id);});
  });
}
async function keyMenu(id) {
  if(id.startsWith('home:')){
    const key=state.homeKeys?.find(k=>'home:'+k.id===id);
    if(!key){closeDialog();return;}
    const box=modal(key.name);
    const until=new Date(key.expires*1000).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
    box.textContent=(key.locked?'Terkunci':'Terbuka untuk tamu')+' · Sewa hingga '+until+' WIB. Gunakan kunci di dekat pintu.';
    button(box,key.locked?'Buka kunci':'Kunci rumah',()=>transact({
      action:'lockHome',id:key.id,version:key.version,locked:!key.locked
    })).className='primary';
    onRegistryRefresh(()=>keyMenu(id));
    return;
  }
  const current=epoch;
  const key=state.keys.find(k=>keyId(k)===id);
  if(!key)return;
  const plate=key.plate;
  if(key.borrowed) {
    // Explain the loan first: the remote fails away from the car and looks like a missing key.
    const info=modal('Kunci pinjaman '+carLabel(key)+' · '+plate);
    info.append(node('p','Salinan kunci dari pemilik. Akses berakhir saat kendaraan disimpan, masuk asuransi, atau pemilik keluar dari kota. Untuk memakai remote, dekati kendaraan dalam jarak 8 m.'));
    button(info,'Remote kendaraan',()=>openRemote(plate)).className='primary';
    onRegistryRefresh(()=>state.keys?.some(k=>keyId(k)===id)?keyMenu(id):closeDialog());
    return;
  }
  const c=modal('Kunci '+carLabel(key)+' · '+plate);
  const stop=key.adminSerial?'Saat berhenti':'Saat berhenti di luar petak parkir';
  const controlsHint=key.vehicleClass===8
    ?'Siapa pun bisa naik motor. Kunci ini untuk menyalakan mesin. '+stop+', pilih Kontrol 3D di menu Aksi atau pilih Pakai untuk membuka kontrol.'
    :stop+', pilih Kontrol 3D di menu Aksi saat di dalam mobil. Dari luar, pilih Pakai untuk mengunci atau membuka pintu.';
  if(key.adminSerial) {
    c.textContent='Kunci admin berlaku selama kendaraan masih di kota. '+controlsHint;
    button(c,'Pakai',async()=>{
      if(busy)return;
      busy=true;
      try {await api({action:'adminKey',serial:key.adminSerial});await api({action:'close'});}
      finally {resumeView(current);}
    }).className='primary';
    button(c,'Remote kendaraan',()=>openRemote(plate));
    return;
  }
  const breached=key.breached?sharedAccess+' Kendaraan belum bisa dikunci kembali. ':'';
  if(key.phase!=='out') {
    c.textContent=breached+(key.phase==='storing'?'Sedang menyimpan…':key.phase==='preparing'?'Sedang menyiapkan kendaraan…':'Ambil kendaraan di '+key.lotName+'.');
    const parked=state.garage?.vehicles?.find(car=>car.plate===plate && car.model===key.model && car.phase===key.phase);
    if(parked)pickupButton(c,parked);
    recallButton(c,key);
    onRegistryRefresh(()=>state.keys?.some(k=>keyId(k)===id)?keyMenu(id):closeDialog());
    return;
  }
  const hint=document.createElement('p');
  hint.textContent=(breached||controlsHint+' ')+'Di petak parkir biru, pilih Simpan di menu Aksi atau pilih Pakai dua kali di sini untuk menyimpan kendaraan.';
  c.append(hint);
  onRegistryRefresh(()=>{
    const next=state.keys.find(k=>keyId(k)===id);
    if(!next)closeDialog();
    else if(next.phase!==key.phase||!!next.breached!==!!key.breached||!!next.lent!==!!key.lent)keyMenu(id);
  });
  let armed=null,until=0;
  const run=async controls=>{
    if(busy)return;
    busy=true;
    try {
      const second=!controls&&armed&&performance.now()<until;
      const row=await api(second?{action:'store',plate,nonce:armed.nonce}:{action:'starterKey',plate,controls});
      if(!el('city-dialog').open||c.children[0]!==hint)return;
      if(row.confirm) {
        armed=row;until=performance.now()+9500;
        hint.textContent='Parkir di '+row.name+'? Pilih Pakai sekali lagi dalam 10 detik.';
        useKey.textContent='Pakai · Simpan di sini';
        if(!c.querySelector('.control'))button(c,'Kontrol kendaraan',()=>run(true)).className='control';
        return;
      }
      await api({action:'close'});
    } catch(e) {
      armed=null;useKey.textContent='Pakai';hint.textContent=e.message||String(e);
    } finally {resumeView(current);}
  };
  const useKey=button(c,'Pakai',()=>run(false));useKey.className='primary';
  button(c,'Remote kendaraan',()=>openRemote(plate));
  // A loan is a copy, like FiveM key scripts: the owner keeps this key.
  button(c,'Pinjamkan kunci',()=>{
    const info=modal('Pinjamkan kunci');
    info.append(node('p','Warga lain mendapat salinan kunci; kunci ini tetap milikmu. Berdiri maksimal 8 m dari kendaraan dengan penerima maksimal 3 m darimu, lalu pilih Bagikan kunci di remote. Pinjaman berakhir saat kendaraan disimpan, masuk asuransi, atau kamu keluar dari kota.'));
    button(info,'Buka remote',()=>openRemote(plate)).className='primary';
    button(info,'Kembali',()=>keyMenu(id));
  });
  recallButton(c,key);
  if(breached)button(c,'Kontrol kendaraan',()=>run(true)).className='control';
}
async function collectStarter(data) {
  const current=epoch;
  if(busy)return;
  busy=true;
  try {
    tell('Memeriksa model kendaraan… Tetap di petak garasi.');
    await api({action:'starterClaim',...data,nonce:transactionID()});
    await api({action:'close'});
  } catch(e) {tell(e.message||e);} finally {resumeView(current);}
}
function rentalMenu(garage) {
  const c=modal('Sewa BMX · '+garage.name);
  const select=document.createElement('select');select.setAttribute('aria-label','Satuan sewa');
  select.add(new Option('Jam','hour'));select.add(new Option('Hari','day'));c.append(select);
  const getCount=count(c,1,23),input=c.lastChild;
  const detail=document.createElement('p');c.append(detail);
  const buy=button(c,'Sewa',()=>collectStarter({model:'bmx',unit:select.value,count:getCount()}));
  buy.className='primary';
  function update() {
    const max=select.value==='day'?7:23,rate=garage.rates[select.value];
    input.max=max;
    detail.textContent='$'+rate+' per '+(max===7?'hari':'jam')+' · Pilih 1–'+max+' · Tunai $'+state.cash;
    const ok=Number.isInteger(getCount())&&getCount()>=1&&getCount()<=max;
    buy.textContent=ok?'Sewa · $'+rate*getCount():'Periksa durasi';
    buy.disabled=!ok||rate*getCount()>state.cash;
    if(ok&&buy.disabled)detail.textContent+=' · Saldo kurang';
  }
  input.oninput=select.onchange=update;update();
  button(c,'Kembali ke parkir sepeda',starterMenu);
}
function pickupButton(c,car){
  const label=car.fee?'Tebus dari impound · $'+car.fee:car.phase==='insured'?'Ambil dari asuransi':'Ambil';
  const b=button(c,label+' · '+carLabel(car)+' · '+car.plate,()=>collectStarter({model:car.model,plate:car.plate}));
  // The server takes the impound fee from cash at handover.
  if(car.fee>state.cash){b.disabled=true;b.textContent+=' · Tunai kurang';}
}
function starterMenu(){
  const g=state.garage;
  if(!g){
    const c=modal(/^bike/.test(place)?'Parkir sepeda':'Garasi');
    c.textContent='Data parkiran belum tersedia. Berdiri di dalam petak, lalu coba lagi.';
    button(c,'Coba lagi',()=>openView(place));return;
  }

  const c=modal((g.bikes?'Parkir sepeda · ':'Garasi · ')+g.name);
  if(!g.bikes) {
    if(!g.vehicles?.length)c.textContent='Tidak ada kendaraan pribadi tersimpan di sini.';
    for(const car of g.vehicles||[])pickupButton(c,car);
    // Storage stays per garage. Show where the other cars wait, read-only.
    for(const car of g.elsewhere||[])c.append(node('p',carLabel(car)+' · '+car.plate+' · tersimpan di '+car.lotName));
    // A website reward can arrive or be restored while the garage is already open.
    onRegistryRefresh(starterMenu);
    return;
  }
  if(!(state.starterModels&1)){c.textContent='Model BMX belum tersedia.';return;}
  if(g.rental) {
    const tag=document.createElement('p');
    tag.textContent=g.rental.expires?'BMX · Sisa sewa '+Math.ceil((g.rental.expires-g.now)/60)+' menit':'BMX sedang disiapkan.';
    c.append(tag);
    if(['stored','insured'].includes(g.rental.phase)){
      if(g.rental.lot===g.id)button(c,'Ambil kembali BMX · Gratis',()=>collectStarter({model:'bmx',plate:g.rental.plate}));
      else tag.textContent+=' · Ambil kembali di '+g.rental.lotName;
    }
  } else button(c,'Sewa BMX · Jam / Hari',()=>rentalMenu(g)).className='primary';
}
let fitting=null;
function stopFitting(){
  if(!fitting)return;
  fitting=null;
  document.body.classList.toggle('city-fitting',false);
  api({action:'stopPreview'}).catch(()=>{});
}
function fittingRoom(part,index){
  const count=Math.min(256,state.caps[index]),worn=state.wear?.[part];
  // A native style of -1 means the original character slot, not model 0.
  const original=worn?.style>=0?worn.style:(state.baseStyles?.[index]??-1);
  const price=part==='hair'?35:['top','legs'].includes(part)?65:30;
  const c=modal(partNames[part]),sel=document.createElement('select');
  el('city-back').textContent='Kembali';
  document.body.classList.toggle('city-fitting',true);
  sel.setAttribute('aria-label','Model '+partNames[part]);
  for(let j=0;j<count;j++)sel.add(new Option('Model '+(j+1),j));
  sel.value=String(original>=0 && original<count?original:0);c.append(sel);
  let rear=false;
  button(c,'Sebelumnya',()=>preview(-1));
  button(c,'Berikutnya',()=>preview(1));
  const turn=button(c,'Lihat belakang',()=>{
    rear=!rear;turn.textContent=rear?'Lihat depan':'Lihat belakang';return preview();
  });
  const save=button(c,'Simpan',()=>{
    if(!fitting||save.disabled)return;
    const style=fitting.look[part][0];
    return transact(style===original?{action:'toggle',part}:{action:'appearance',part,style});
  });
  save.className='primary';
  async function preview(step=0){
    if(busy)return;
    const style=(Number(sel.value)+step+count)%count;
    sel.value=String(style);
    const request=fitting={action:'tryStyle',look:{[part]:[style,0]},arms:-1,focus:['mask','hat','glasses','hair'].includes(part)?0:1,angle:rear?180:0};
    save.disabled=true;
    try{await api(request);}catch(e){if(fitting===request)tell(e.message||e);return;}
    if(fitting!==request)return;
    const changed=style!==original;
    save.disabled=changed?state.cash<price:!worn?.off;
    save.textContent=!changed?(worn?.off?'Pakai lagi · Gratis':'Sedang dipakai'):
      (save.disabled?'Tunai kurang · ':'Simpan · ')+money(price);
  }
  sel.onchange=()=>preview();
  return preview();
}
function shopBack(){
  if(pumpFlow&&busy)return;
  if(fitting && !busy){stopFitting();services();}
  else if(!fitting)return serviceOnly()||!state?requestClose():closeDialog();
}
// The nozzle only meters a proposed purchase. A single, explicit payment is
// sent through the native vehicle check. No purchase on release, blur or close.
let pumpFlow=null;
function stopPump(){
  if(!pumpFlow)return;
  clearTimeout(pumpFlow.timer);
  pumpFlow=null;
}
function useDispenser(f,pumpNet,pumpToken,target){
  const unit=f.electric?'kWh':'L',rate=f.rate;
  const c=modal(f.electric?'Stasiun pengisian':'Pompa bensin');
  const [model,plate]=f.vehicle.split('/');
  const car=node('div',carLabel({model})+' · '+plate);
  car.className='pump-car';c.append(car);
  const board=node('div','');board.className='pump-display';
  const amount=node('strong',''),cost=node('strong','');
  board.append(amount);board.append(cost);c.append(board);
  const gauge=node('meter','');gauge.max=target;
  gauge.setAttribute('aria-label','Jumlah yang dipilih');c.append(gauge);
  const terms=node('div','Target '+target/1000+' '+unit);
  terms.className='pump-wallet';terms.append(node('span',money(rate)+' / '+unit));c.append(terms);
  const hint=node('p','');hint.className='pump-tip';c.append(hint);
  const hold=node('button','');hold.className='pump-trigger';c.append(hold);
  const cancel=button(c,'Batalkan',()=>{if(!busy)services();});
  cancel.className='pump-cancel';
  const pay=button(c,'',async()=>{
    if(!valid()||busy||pressed!==null||!milli||price()>state.cash)return;
    pay.disabled=cancel.disabled=hold.disabled=true;
    pay.textContent='Memproses…';
    try{
      await transact({action:'refuel',qty:Math.ceil(milli/1000),tank:f.vehicle,pumpNet,pumpToken,
        quotedRate:rate,quotedMilli:milli});
    }finally{
      if(valid()){cancel.disabled=false;paint();}
    }
  });
  pay.className='primary pump-pay';
  const flow=pumpFlow={pause};
  const duration=Math.max(1200,Math.min(12000,target/3));
  let pressed=null,milli=0,elapsed=0,last=0;
  const valid=()=>pumpFlow===flow&&active&&el('city-dialog').open&&state.fuel===f&&
    !state.pumpOffline&&state.pumpNet===pumpNet&&state.pumpToken===pumpToken;
  const price=()=>Math.ceil(milli*rate/1000);
  function paint(){
    const running=pressed!==null,done=milli===target;
    amount.textContent=(milli/1000).toFixed(milli%10?3:2)+' '+unit;
    cost.textContent=money(price());
    gauge.value=milli;
    hold.disabled=done;
    hold.setAttribute('aria-pressed',String(running));
    hold.textContent=done?'Target tercapai':running?'Lepas untuk jeda':milli?'Tahan untuk lanjut':'Tahan untuk mengisi';
    hint.textContent=done?'Ketuk Bayar untuk menyelesaikan.':running?'Lepaskan saat jumlahnya sesuai.':
      milli?'Lanjutkan atau bayar sesuai angka di atas.':'Tahan tombol di bawah. Saldo terpotong saat bayar.';
    pay.disabled=running||milli===0||price()>state.cash;
    pay.textContent=milli?'Bayar '+money(price()):'Bayar';
  }
  function pause(){
    if(pressed===null)return;
    pressed=null;
    clearTimeout(flow.timer);
    if(valid())paint();
  }
  function tick(){
    if(!valid()||pressed===null||document.hidden){pause();return;}
    const now=performance.now();
    // Never advance by unobserved time after a suspended WebView or stall.
    elapsed+=Math.min(160,Math.max(0,now-last));
    last=now;
    milli=elapsed>=duration?target:Math.floor(target*elapsed/duration/10)*10;
    if(milli===target){pause();return;}
    paint();
    flow.timer=setTimeout(tick,60);
  }
  function press(id){
    if(!valid()||busy||pressed!==null||hold.disabled||document.hidden)return;
    pressed=id;last=performance.now();tick();
  }
  hold.onpointerdown=e=>{
    if(e.button>0||e.isPrimary===false||pressed!==null)return;
    e.preventDefault();
    try{hold.setPointerCapture(e.pointerId);}catch{return;}
    press(e.pointerId);
  };
  hold.onpointerup=hold.onpointercancel=hold.onlostpointercapture=e=>{if(e.pointerId===pressed)pause();};
  hold.oncontextmenu=e=>e.preventDefault();
  hold.onblur=pause;
  hold.onkeydown=e=>{
    if(e.key===' '||e.key==='Enter'){e.preventDefault();if(!e.repeat)press(e.key);}
  };
  hold.onkeyup=e=>{if(e.key===pressed){e.preventDefault();pause();}};
  // VoiceOver activation has no pointer to hold. A second activation pauses.
  hold.onclick=e=>{if(!e.detail){if(pressed===null)press('assist');else if(pressed==='assist')pause();}};
  onRegistryRefresh(services);
  paint();
}
function fillTank(c) {
  document.body.classList.toggle('city-fuel',true);
  const f=state.fuel,info=node('p',''),{pumpNet,pumpToken}=state;
  info.className='pump-car';c.append(info);
  onRegistryRefresh(services);
  if(state.pumpOffline){
    info.textContent='Pompa ini sedang dalam perbaikan. Tidak ada biaya yang dikenakan.';
    button(c,'Perbarui',()=>openView(place));return;
  }
  if(typeof f?.vehicle!=='string'||!f.vehicle.includes('/')||!Number.isFinite(f.capacity)||!Number.isFinite(f.litres)||
     !Number.isSafeInteger(f.rate)||f.rate<1||f.litres<0||f.capacity<=0||f.litres>f.capacity||
     !Number.isSafeInteger(pumpNet)||pumpNet<0||!Number.isSafeInteger(pumpToken)||pumpToken<1){
    info.textContent=state.pumpSyncing?'Memeriksa posisi kendaraan dan pompa…':
      'Berdiri di dekat pompa dan kendaraan yang berhenti, lalu tekan Perbarui.';
    button(c,'Perbarui',()=>openView(place));return;
  }
  const unit=f.electric?'kWh':'L',rate=f.rate;
  const space=Math.round((f.capacity-f.litres)*1000),max=Math.ceil(space/1000);
  const [model,plate]=f.vehicle.split('/');
  info.textContent=carLabel({model})+' · '+plate;
  const type=node('div',f.type||(f.electric?'Listrik':'Bensin'));
  type.className='pump-type';type.append(node('strong',money(rate)+' / '+unit));c.append(type);
  const level=node('div',f.litres+' / '+f.capacity+' '+unit);
  level.className='pump-level';level.append(node('strong',max?Math.min(99,Math.round(f.litres*100/f.capacity))+'%':'Penuh'));c.append(level);
  const gauge=document.createElement('meter');gauge.max=f.capacity;gauge.value=f.litres;
  gauge.setAttribute('aria-label',f.electric?'Sisa daya':'Sisa bensin');c.append(gauge);
  if(!max)return;
  const wallet=node('div','Jumlah ('+unit+')');
  wallet.className='pump-wallet';wallet.append(node('span','Tunai '+money(state.cash)));c.append(wallet);
  const value=count(c,Math.min(max,10),max),input=c.lastChild;
  input.setAttribute('aria-label','Jumlah dalam '+unit);
  const shortcuts=[];
  for(const [label,quantity] of [['5 '+unit,5],['10 '+unit,10],['Penuh',max]]){
    const b=button(c,label,()=>{input.value=quantity;update();});
    b.className='pump-quick';b.disabled=quantity>max;
    shortcuts.push([b,quantity]);
  }
  const submit=button(c,'',async()=>{
    const qty=value();
    if(!Number.isInteger(qty)||qty<1||qty>max)throw Error('Jumlah harus antara 1 dan '+max+'.');
    if(f!==state.fuel||state.pumpOffline||state.pumpToken!==pumpToken||state.pumpNet!==pumpNet)
      throw Error('Data tangki berubah. Periksa kembali jumlah pengisian.');
    if(busy)return;
    useDispenser(f,pumpNet,pumpToken,Math.min(space,qty*1000));
  });
  submit.className='primary';
  function update(){
    const qty=value(),amount=Math.min(space,qty*1000),total=Math.ceil(amount*rate/1000);
    const valid=Number.isInteger(qty)&&qty>=1&&qty<=max;
    for(const [b,n] of shortcuts)b.setAttribute('aria-pressed',String(qty===n && (n!==max||b===shortcuts[2][0])));
    submit.disabled=!valid||total>state.cash;
    submit.textContent=!valid?'Masukkan 1–'+max+' '+unit:total>state.cash?'Tunai tidak cukup · '+money(total):
      (f.electric?'Isi daya ':'Isi bensin ')+(amount/1000)+' '+unit+' · '+money(total);
  }
  input.oninput=update;update();
}
function bankMenu(){
  const c=modal('Layanan bank');
  if(state.waitingForShop==='bank'){
    c.append(node('p','Turun dari kendaraan dan dekati teller untuk menyetor atau menarik uang.'));
    button(c,'Coba lagi',async()=>{await refresh();services();});
    return;
  }
  const info=node('p','');
  c.append(info,node('p','Setor uang tunai ke rekening untuk belanja di App Store. Tarik untuk mengambil uang tunai.'));
  const amount=count(c,''),input=c.querySelector('input');
  input.placeholder='Jumlah dolar';input.step=1;
  const deposit=button(c,'Setor',()=>transact({action:'deposit',qty:amount()}));
  const withdraw=button(c,'Tarik',()=>transact({action:'withdraw',qty:amount()}));
  deposit.className='primary';
  updateDialog=input.oninput=()=>{
    if(state.waitingForShop==='bank')return bankMenu();
    const {cash,bank}=state,qty=amount(),valid=Number.isSafeInteger(qty)&&qty>0&&qty<=2000000000;
    info.textContent='Tunai '+money(cash)+' · Bank '+money(bank);
    deposit.disabled=!valid||qty>cash||bank+qty>2000000000;
    withdraw.disabled=!valid||qty>bank||cash+qty>2000000000;
  };
  updateDialog();
}
function services(){
  if(place==='surgery1'||state.shop==='surgery'||state.waitingForShop==='surgery'){
    if(state.shop==='surgery'&&!state.waitingForShop&&window.FISurgery){
      closeDialog();
      return window.FISurgery.open(state);
    }
    const c=modal('Operasi wajah');
    c.append(node('p',state.waitingForShop?'Dekati petugas klinik untuk memulai.':'Layanan operasi wajah belum tersedia.'));
    button(c,'Coba lagi',()=>openView('surgery1'));
    return;
  }
  if(state.waitingForShop==='arms'&&window.FIShop)return window.FIShop.wait();
  if(state.shop==='bank'||state.waitingForShop==='bank')return bankMenu();
  if(state.waitingForShop){
    const c=modal(state.waitingForShop==='barber'?'Potong rambut':'Toko pakaian');
    const p=document.createElement('p');p.textContent='Dekati penjaga toko untuk memilih model.';c.append(p);
    button(c,'Coba lagi',async()=>{await refresh();services();});return;
  }
  const k=state.shop;if(parking()){starterMenu();return;}if(!['fuel','clothes','barber'].includes(k))return;
  if(k==='clothes'&&window.FIClothes){closeDialog();return window.FIClothes.open(state);}
  const c=modal(({fuel:state.fuel?.electric?'Isi daya':'Isi bensin',barber:'Potong rambut',clothes:'Toko pakaian'})[k]);
  if(k==='fuel')fillTank(c);
  else {
    Object.keys(partNames).forEach((part,i)=>{
      if((part==='hair')!==(k==='barber') || !(state.caps?.[i]>0))return;
      button(c,partNames[part],()=>fittingRoom(part,i));
    });
    if(!c.children.length)button(c,'Muat ulang pilihan',async()=>{await refresh();services();});
  }
}
function saveLayout(slots){
  return transact({action:'layout',revision:state.revision,slots});
}
async function moveSlot(from,to){
  if(busy||from===to||!grid.includes(from)||!grid.includes(to))return;
  if(from>=cashSlot || to>=cashSlot)return reorderProjection(from,to);
  // Always derive quantities from the last accepted snapshot, never the dragged DOM.
  const slots=state.slots.map(s=>({...s}));
  const src=slots.find(s=>s.slot===from),dst=slots.find(s=>s.slot===to);
  if(!src)return;
  if(dst?.item===src.item){
    dst.qty+=src.qty;
    slots.splice(slots.indexOf(src),1);
  }else{
    src.slot=to;
    if(dst)dst.slot=from;
  }
  await saveLayout(slots);
}
function splitStack(it,qty){
  const slots=state.slots.map(s=>({...s}));
  const src=slots.find(s=>s.slot===it.slot && s.item===it.name);
  if(!src || src.qty!==it.amount)return tell('Isi tas berubah. Pilih barang lagi.');
  if(!Number.isSafeInteger(qty)||qty<1||qty>=src.qty)return tell('Pilih jumlah 1–'+(src.qty-1)+'.');
  const free=grid.find(i=>i<cashSlot && !vm.getItemInSlot(i));
  if(!free)return tell('Tidak ada kotak kosong di tas.');
  src.qty-=qty;
  slots.push({slot:free,item:it.name,qty});
  return saveLayout(slots);
}
async function chooseItem(slot,which){
  const it=vm.getItemInSlot(slot,which);if(!it)return;
  if(it.key)return keyMenu(it.name.slice(4));
  if(which==='player' && it.name==='cash')return cashMenu();
  if(which==='other' && state.shop==='arms')return window.FIShop?.showOffer(it.name);
  if(which==='player' && window.FIShop?.cosmetic(it.name))return window.FIShop.accessoryMenu(it.name);
  const c=modal(it.label),offer=which==='other'?state.stock.find(s=>s.item===it.name):null;
  onRegistryRefresh(()=>{
    const row=which==='player'?state.slots.find(s=>s.slot===slot):
      offer?state.stock.find(s=>s.item===it.name):state.drops.find(s=>s.id===it.drop);
    const changed=offer?row?.price!==offer.price||row?.stock!==offer.stock||row?.remaining!==offer.remaining||row?.held!==offer.held:
      row?.item!==it.name||row?.qty!==it.amount;
    if(changed){closeDialog();tell('Isi tas atau stok berubah. Pilih barang lagi.');}
  });
  if(it.name==='lockpick' && (offer||which==='player')){
    lockpickMenu(c,offer);
    if(!offer && it.amount>1){
      const n=count(c,1,it.amount-1);
      button(c,'Pisahkan',()=>splitStack(it,n()));
    }
    return;
  }
  if(it.unique && offer && (offer.held>0||offer.remaining===0||offer.stock===0)){
    c.append(node('p',offer.held>0?'Sudah ada di tas.':'Stok habis atau tas penuh.'));
    return;
  }
  if(it.name==='phone' && (offer||which==='player')){
    c.append(node('p',offer?'Satu HP per warga. Nomor kamu aktif setelah pembelian.':
      'Panggilan dan SMS masuk tampil di HP. Aktifkan Jangan Ganggu di Pengaturan HP untuk mengheningkannya.'));
    if(offer)button(c,'Beli · '+money(offer.price),()=>transact({action:'buy',item:'phone',qty:1})).className='primary';
    else button(c,'Pakai',()=>use('phone')).className='primary';
    return;
  }
  if(it.name==='ipad' && (offer||which==='player')){
    const info=document.createElement('p');
    info.textContent=offer?'Satu iPad per warga. Akses bursa, properti, dan 5Cloud.':'Buka iPad saat berjalan kaki. Tambahkan ke slot 1–5 untuk akses cepat.';
    c.append(info);
    if(offer)button(c,'Beli · '+money(offer.price),()=>transact({action:'buy',item:'ipad',qty:1})).className='primary';
    else button(c,'Pakai',()=>use('ipad')).className='primary';
    return;
  }
  if(it.name==='radio' && (offer||which==='player')){
    const info=document.createElement('p');
    info.textContent=offer?'Untuk berbicara lewat frekuensi radio. Maksimal satu HT per warga.':
      'Pilih frekuensi untuk berbicara. Taruh HT di slot 1–5 agar mudah dibuka.';
    c.append(info);
    if(offer)button(c,'Beli · '+money(offer.price),()=>transact({action:'buy',item:'radio',qty:1})).className='primary';
    else button(c,'Pakai',()=>use('radio')).className='primary';
    return;
  }
  const limit=offer?Math.min(offer.stock??1,offer.remaining??Infinity):it.amount;
  if(offer?.stock!==undefined) {
    const info=document.createElement('p');
    const status=offer.remaining===0?'Tas penuh':offer.stock===0?'Stok habis':'Bisa beli '+limit;
    info.textContent='Stok toko '+offer.stock+'/500 per jam · Tas '+offer.held+'/'+offer.limit+' · '+status;
    c.append(info);
    if(!limit){button(c,'Perbarui',async()=>{await refresh();closeDialog();});return;}
  }
  if(which==='player' && guns.includes(it.name) && window.FIShop)
    button(c,'Tampilan kartu',()=>window.FIShop.cardMenu(it.name)).className='primary';
  if(which==='player' && it.name==='bandage')bandageMenu(c,it.slot);
  const taking=which==='other',amount=Number(vm.transferAmount)||1;
  if(!taking)c.append(node('p',it.amount+' × '+it.label+(it.weight?' · '+(it.weight*it.amount)+' g':'')));
  const needsCount=taking||it.amount>1||canGive(it.name)||state.actions?.includes('drop');
  const n=needsCount?count(c,Math.max(1,amount),taking?limit:it.amount):()=>1;
  if(offer){
    const pay=button(c,'Beli',()=>transact({action:'buy',item:it.name,qty:n()}));
    const update=()=>{pay.disabled=!Number.isInteger(n())||n()<1||n()>limit;pay.textContent=pay.disabled?'Masukkan 1–'+limit+' barang':'Beli · $'+it.price*n();};
    pay.className='primary';c.querySelector('input').oninput=update;update();return;
  }
  const transfer=fn=>()=>{
    const qty=n();
    if(!Number.isSafeInteger(qty)||qty<1||qty>it.amount)return tell('Pilih jumlah 1–'+it.amount+'.');
    return fn(qty);
  };
  if(which==='other'){button(c,'Ambil',transfer(qty=>transact({action:'pickup',drop:it.drop,qty})));return;}
  if(it.useable && it.name!=='bandage')button(c,'Pakai',()=>use(it.name,it.slot));
  if(canGive(it.name))button(c,'Berikan',transfer(qty=>{closeDialog();return offerGive(it.slot,qty);}));
  if(state.actions?.includes('drop'))button(c,'Taruh',transfer(qty=>transact({action:'drop',item:it.name,qty})));
  if(it.amount>1)button(c,'Pisahkan',()=>splitStack(it,n()));
}
function clearView(){
  window.FIItemPreview?.clear();
  document.body.classList.toggle('city-fuel',false);
  cancelTouch();
  ++epoch;++refreshId;active=false;state=null;place='';closePhoneOverlay();
  nextPulse=pulseTask=null;
  clearTimeout(tell.timer);
  window.FISurgery?.dispose();
  window.FIClothes?.dispose();
  window.FIRemote?.dispose();
  window.FILockpick?.cancel();
  pending=null;busy=false;closeDialog();resetView();el('loading').hidden=true;
}
function requestClose(){
  stopPump();
  return api({action:'close'}).catch(e=>tell(e.message||e));
}
async function openView(locationKey=''){
  clearView();
  const current=epoch;
  active=true;place=locationKey;
  if(locationKey==='remoteKey')return openRemote();
  el('loading').hidden=false;
  try{
    await refresh();
    if(epoch!==current)return;
    services();
    if(window.FIShop?.cosmetic(locationKey))window.FIShop.accessoryMenu(locationKey);
    if(locationKey==='lockpick' && state.slots.some(s=>s.item==='lockpick' && s.qty>0))lockpickMenu();
    // The state read can beat the first accepted on-foot presence, even
    // when the acknowledgement arrives before that read is displayed.
    if(state.shop==='fuel'&&!state.pumpOffline&&!state.fuel){
      const retryPump=attempt=>setTimeout(async()=>{
        if(current!==epoch||state.pumpOffline||state.fuel||!el('city-dialog').open||busy)return;
        try{await refresh();}catch(e){if(current===epoch)tell(e.message||e);}
        if(current===epoch&&!state.fuel&&attempt<3)retryPump(attempt+1);
      },700*attempt);
      retryPump(1);
    }
    if(state.waitingForShop)setTimeout(async()=>{
      if(current!==epoch||!state.waitingForShop||!el('city-dialog').open)return;
      try{await refresh();if(current===epoch&&!fitting&&el('city-dialog').open)services();}catch(e){tell(e.message||e);}
    },1300);
  }catch(e){
    if(epoch!==current)return;
    const c=modal(parking()?'Parkiran':'Inventory');c.textContent=e.message||String(e);
    button(c,'Coba lagi',()=>openView(place));
  }finally{
    if(current===epoch){el('loading').hidden=true;await drainPulses();}
  }
}
window.cityEvent=(name,data)=>{
  if(name==='received'&&active)return window.FIItemPreview?.show(data);
  if(name==='phone'){if(data?.open===false)closePhoneOverlay();else openPhoneOverlay();return;}
  if(name==='open')return openView(data?.place);
  if(name==='close')return clearView();
  if(name==='needs' && state && data.id===state.id && data.revision===state.revision &&
      Number.isFinite(data.food) && Number.isFinite(data.water)){
    state.food=data.food;state.water=data.water;
    if(updateDialog)updateDialog();
    return;
  }
  if(name==='revision'&&active&&place!=='remoteKey'){
    if(data.value<(nextPulse?.value??state?.revision))return;
    if(busy)changedWhileBusy=true;
    nextPulse={...data,locksChanged:data.locksChanged||nextPulse?.locksChanged};
    return drainPulses();
  }
};
window.addEventListener('message',event=>{
  if(location.hash!=='#hotbar'||event.source!==parent||!event.data?.cityQuick)return;
  const d=event.data.cityQuick,bar=el('hotbar');
  bar.hidden=!d.open;
  if(!d.open)return;
  state={catalog:d.catalog,wear:d.wear};
  const items=d.slots.filter(s=>s.slot>=1&&s.slot<=5).map(s=>item(s.item,s.qty,s.slot));
  tileList(bar,indexSlots(new Map(),items),5,'player');
});
let bound=false;
function startInventory(){
  if(bound||location.hash==='#hotbar')return;
  bound=true;
  bindView();
  el('city-back').onclick=shopBack;
  el('city-dialog').oncancel=e=>{e.preventDefault();shopBack();};
  if(!active&&!epoch)return openView(location.hash.slice(1));
}
window.addEventListener('DOMContentLoaded',startInventory);
window.addEventListener('load',startInventory);
// Capture touches and mouse gestures. A fast swipe scrolls;
// holding still lifts one stack. Release outside this bag always cancels.
let touch;
function cancelTouch(){
  const t=touch;if(!t)return;
  touch=null;clearTimeout(t.timer);
  if(t.frame)cancelAnimationFrame(t.frame);
  t.ghost?.remove();t.slot?.classList.remove('city-source');t.target?.classList.remove('city-target');
}
// A bag slot, or Berikan: dropping a stack there offers it to the people in reach.
function playerSlotAt(x,y){
  return document.elementFromPoint(x,y)?.closest('#items .tile[data-slot],#give')||null;
}
function paintTouch(t){
  if(t!==touch)return;
  // Animate only while moving or auto-scrolling at an edge.
  t.frame=null;
  const r=t.grid.getBoundingClientRect();
  if(t.x>=r.left&&t.x<=r.right&&t.y>=r.top&&t.y<=r.bottom){
    const delta=t.y<r.top+20&&t.y<t.startY-4?-4:t.y>r.bottom-20&&t.y>t.startY+4?4:0;
    if(delta){
      const before=t.grid.scrollTop;
      t.grid.scrollTop=before+delta;
      if(before!==t.grid.scrollTop)t.frame=requestAnimationFrame(()=>paintTouch(t));
    }
  }
  const slot=playerSlotAt(t.x,t.y);
  t.ghost.style.transform='translate3d('+t.x+'px,'+t.y+'px,0) translate(-50%,-115%)';
  if(t.target!==slot){
    t.target?.classList.remove('city-target');t.target=slot;
    if(slot && slot!==t.slot)slot.classList.add('city-target');
  }
}
function lift(t){
  if(t!==touch||t.scroll||busy)return;
  const r=t.slot.getBoundingClientRect(),ghost=t.slot.cloneNode(true);
  ghost.removeAttribute('data-slot');ghost.setAttribute('aria-hidden','true');
  ghost.classList.add('city-lift');ghost.style.width=r.width+'px';ghost.style.height=r.height+'px';
  document.body.append(ghost);t.ghost=ghost;t.slot.classList.add('city-source');paintTouch(t);
}
document.addEventListener('pointerdown',e=>{
  if(e.button>0 || busy || !active)return;
  if(!e.target?.closest?.('#givers'))hideGivers();
  if(!e.target?.closest?.('#pad,#qty'))showPad(false);
  if(touch||e.isPrimary===false){cancelTouch();return;}
  if(!state||el('city-dialog').open)return;
  const slot=e.target.closest('#items .tile[data-slot]');
  const grid=(slot||e.target).closest('#items');if(!grid)return;
  const from=slot?Number(slot.dataset.slot):0;
  const t=touch={slot,grid,from,scroll:!slot,mouse:e.pointerType==='mouse',id:e.pointerId,x:e.clientX,y:e.clientY,
    startX:e.clientX,startY:e.clientY,top:grid.scrollTop};
  if(vm.getItemInSlot(from,'player'))t.timer=setTimeout(()=>lift(t),320);
  try{(slot||grid).setPointerCapture?.(e.pointerId);}catch{cancelTouch();return;}
  e.preventDefault();
},true);
document.addEventListener('pointermove',e=>{
  const t=touch;if(!t||t.id!==e.pointerId)return;
  t.x=e.clientX;t.y=e.clientY;
  if(!t.ghost && Math.hypot(t.x-t.startX,t.y-t.startY)>8){
    clearTimeout(t.timer);
    if(t.mouse && vm.getItemInSlot(t.from))lift(t);else t.scroll=true;
  }
  if(t.ghost&&!t.frame)t.frame=requestAnimationFrame(()=>paintTouch(t));
  if(t.scroll)t.grid.scrollTop=t.top+t.startY-t.y;
},true);
document.addEventListener('pointerup',e=>{
  const t=touch;if(!t||t.id!==e.pointerId)return;
  e.preventDefault();
  const target=!t.scroll&&!busy&&playerSlotAt(e.clientX,e.clientY);
  cancelTouch();
  if(!target)return;
  if(t.ghost){
    (target.id==='give'?offerGive(t.from):moveSlot(t.from,Number(target.dataset.slot))).catch(err=>tell(err.message||err));
  }else if(target===t.slot&&Math.hypot(e.clientX-t.startX,e.clientY-t.startY)<=8){
    selectItem(t.from,!t.mouse).catch(err=>tell(err.message||err));
  }
},true);
for(const name of ['pointercancel','lostpointercapture']){
  document.addEventListener(name,e=>{if(touch?.id===e.pointerId)cancelTouch();},true);
}
window.addEventListener('blur',()=>{cancelTouch();pumpFlow?.pause();});
document.addEventListener('visibilitychange',()=>{if(document.hidden){cancelTouch();pumpFlow?.pause();}});
document.addEventListener('contextmenu',e=>{if(touch)e.preventDefault();},true);
