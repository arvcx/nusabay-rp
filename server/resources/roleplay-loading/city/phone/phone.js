// NusaBay customizable phone UI bridge. Dev can replace HTML/CSS/JS via
// server ui-overrides/phone; the client only renders the downloaded files.
(function(){
  'use strict';
  const ICON={
    signal:'<path d="M4 18v3M9 14v7M14 10v11M19 5v16"/>',
    wifi:'<path d="M3 9a15 15 0 0 1 18 0M6 12a10 10 0 0 1 12 0M9 15a5 5 0 0 1 6 0"/><circle cx="12" cy="19" r="1"/>',
    battery:'<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 10v4M6 10v4M10 10v4M14 10v4"/>',
    back:'<path d="m15 18-6-6 6-6"/>',
    phone:'<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.2-1.2a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2z"/>',
    msg:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    grid:'<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
    x:'<path d="M18 6 6 18M6 6l12 12"/>',
    delete:'<path d="M20 5H9l-7 7 7 7h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zM18 9l-6 6M12 9l6 6"/>'
  };
  const icon=(n,cls='')=>`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[n]||''}</svg>`;
  const state={
    number:'', name:'Warga', contacts:[], threads:[], activeThread:null, tab:'home', dial:'',
    messages:[], online:true, clock:new Date(), lastReply:null
  };
  let root, toastTimer;
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  function bridge(action,data={}){
    const payload={action,...data};
    // Embedded inside roleplay-loading/city/inventory iframe (dev override):
    // all requests go through the inventory WebView's city bridge.
    if(window.parent && window.parent!==window){
      try{
        window.parent.postMessage({nusabayPhone:payload},'*');
        return Promise.resolve({ok:true,embedded:true});
      }catch(e){}
    }
    try{
      if(window.webkit?.messageHandlers?.phone) return window.webkit.messageHandlers.phone.postMessage(payload);
      if(window.webkit?.messageHandlers?.city) return window.webkit.messageHandlers.city.postMessage(payload);
    }catch(e){}
    if(window.FiveIndPhoneHost?.request) return window.FiveIndPhoneHost.request(payload);
    return Promise.resolve({ok:true,local:true});
  }
  function toast(text){
    const el=root?.querySelector('.toast'); if(!el)return;
    el.textContent=String(text||''); el.classList.add('show');
    clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),2200);
  }
  function timeText(d){const t=d?new Date(d):state.clock;return String(t.getHours()).padStart(2,'0')+':'+String(t.getMinutes()).padStart(2,'0');}
  function threads(){
    const map=new Map();
    for(const m of state.messages||[]){
      const peer=m.peer||m.from||m.to||'';
      if(!map.has(peer)) map.set(peer,{peer,messages:[],lastAt:0});
      const th=map.get(peer); th.messages.push(m);
      const at=Number(m.at)||0; if(at>=th.lastAt){th.lastAt=at; th.preview=m.body||''; th.dir=m.direction||'in';}
    }
    for(const t of state.threads||[]){
      if(!map.has(t.peer)) map.set(t.peer,{...t,messages:t.messages||[]});
      else Object.assign(map.get(t.peer),{...t,messages:[...map.get(t.peer).messages,...(t.messages||[])]});
    }
    return [...map.values()].sort((a,b)=>(b.lastAt||0)-(a.lastAt||0));
  }
  function openThread(peer){
    state.activeThread=peer; state.tab='thread';
    bridge('thread',{peer});
    render();
  }
  function sendMessage(text){
    const body=String(text||'').trim(); if(!body)return;
    const peer=state.activeThread; if(!peer){toast('Pilih kontak dulu');return;}
    const now=Date.now();
    state.messages.push({peer,direction:'out',body,at:now});
    render();
    bridge('send',{to:peer,body}).then(()=>render()).catch(()=>toast('Pesan gagal dikirim'));
    if(!window.webkit?.messageHandlers?.phone && !window.webkit?.messageHandlers?.city){
      setTimeout(()=>{state.messages.push({peer,direction:'in',body:'Pesan diterima (preview).',at:Date.now()});render();},420);
    }
  }
  function render(){
    if(!root)return;
    const ts=threads();
    let body='';
    if(state.tab==='home'){
      body=`<div class="hero-card"><span class="avatar">${esc((state.name||'W').slice(0,2).toUpperCase())}</span><div><b>${esc(state.name||'Warga NusaBay')}</b><small>Nomor ${esc(state.number||'—')} · ${esc(state.online?'Kota terhubung':'Offline')}</small></div></div>
      <div class="list">
        <button class="row" data-tab="messages"><span class="badge">${icon('msg')}</span><span class="grow"><b>Pesan</b><small>${ts.length?esc(ts[0].preview||'Pesan terbaru'):'Belum ada pesan'}</small></span><time>${ts.length?timeText(ts[0].lastAt):''}</time></button>
        <button class="row" data-tab="contacts"><span class="badge">${icon('users')}</span><span class="grow"><b>Kontak</b><small>${(state.contacts||[]).length} kontak tersimpan</small></span></button>
        <button class="row" data-tab="dial"><span class="badge">${icon('phone')}</span><span class="grow"><b>Telepon</b><small>Panggil nomor kota</small></span></button>
        <button class="row" data-tab="dial"><span class="badge">${icon('grid')}</span><span class="grow"><b>Darurat 911</b><small>Hubungi polisi / EMS</small></span></button>
      </div>`;
    }else if(state.tab==='messages'){
      body=ts.length?ts.map(t=>`<button class="row" data-thread="${esc(t.peer)}"><span class="badge">${esc(String(t.peer).slice(-2))}</span><span class="grow"><b>${esc(t.peer)}</b><small>${esc((t.dir==='out'?'Anda: ':'')+(t.preview||''))}</small></span><time>${t.lastAt?timeText(t.lastAt):''}</time></button>`).join(''):`<div class="empty">Belum ada pesan. Mulai dari tab Telepon atau pilih kontak.</div>`;
    }else if(state.tab==='contacts'){
      const cs=state.contacts||[];
      body=`${cs.length?`<div class="list">${cs.map(c=>`<button class="row" data-thread="${esc(c.number)}"><span class="badge">${esc((c.name||'?').slice(0,2).toUpperCase())}</span><span class="grow"><b>${esc(c.name||c.number)}</b><small>${esc(c.number)}</small></span></button>`).join('')}</div>`:'<div class="empty">Belum ada kontak.</div>'}
      <div class="compose" style="padding:12px 0 0;border:0;background:none"><input id="newNumber" inputmode="tel" placeholder="Nomor baru 08..."/><button id="addContact">Simpan</button></div>`;
    }else if(state.tab==='dial'){
      body=`<div class="dialnumber" id="dialNumber">${esc(state.dial||'—')}</div><div class="hint">Masukkan nomor atau 911 untuk darurat</div>
      <div class="dialgrid">${['1','2','3','4','5','6','7','8','9','*','0','#'].map(k=>`<button data-digit="${k}">${k}</button>`).join('')}
      <button data-digit="del">${icon('delete')}</button><button class="call" id="callBtn">${icon('phone')}</button></div>`;
    }else if(state.tab==='thread'){
      const msgs=(state.messages||[]).filter(m=>(m.peer||m.from||m.to)===state.activeThread).sort((a,b)=>(a.at||0)-(b.at||0));
      body=`<div class="list" style="margin-top:4px">${msgs.length?msgs.map(m=>`<div class="row" style="cursor:default;justify-content:${m.direction==='out'?'flex-end':'flex-start'};background:${m.direction==='out'?'rgba(114,230,255,.16)':'rgba(10,23,36,.72)'}"><div class="grow" style="flex:0 1 auto;max-width:82%"><b style="white-space:normal">${esc(m.body)}</b><small style="text-align:${m.direction==='out'?'right':'left'}">${timeText(m.at)}</small></div></div>`).join(''):'<div class="empty">Belum ada pesan.</div>'}</div>
      <div class="compose" style="padding:10px 0 0;border:0;background:none"><input id="msgInput" placeholder="Tulis pesan..."/><button id="sendBtn">Kirim</button></div>`;
    }
    root.innerHTML=`
      <div class="device"><div class="screen">
        <div class="statusbar"><span>${timeText()}</span><span class="island"></span><span class="right">${icon('signal')}${icon('wifi')}${icon('battery')}</span></div>
        <header class="app-head"><div><h1>${state.tab==='thread'?esc(state.activeThread||'Pesan'):'NusaBay Phone'}</h1><small>${state.tab==='thread'?'Percakapan':'Roleplay · Kota NusaBay'}</small></div><button class="iconbtn" id="closePhone" aria-label="Tutup">${icon('x')}</button></header>
        <main class="view">${body}</main>
        ${state.tab==='home'?'':`<div class="tabs"><button data-tab="home">${icon('grid')} Home</button><button data-tab="messages">${icon('msg')} Pesan</button><button data-tab="contacts">${icon('users')} Kontak</button><button data-tab="dial">${icon('phone')} Telepon</button></div>`}
        <div class="toast"></div>
      </div></div>`;
    root.querySelectorAll('[data-tab]').forEach(el=>el.onclick=()=>{state.tab=el.dataset.tab;if(state.tab!=='thread')state.activeThread=null;render();});
    root.querySelectorAll('[data-thread]').forEach(el=>el.onclick=()=>openThread(el.dataset.thread));
    root.querySelectorAll('[data-digit]').forEach(el=>el.onclick=()=>{
      const d=el.dataset.digit;
      if(d==='del')state.dial=state.dial.slice(0,-1); else if(state.dial.length<18)state.dial+=d;
      const n=root.querySelector('#dialNumber'); if(n)n.textContent=state.dial||'—';
    });
    const callBtn=root.querySelector('#callBtn'); if(callBtn)callBtn.onclick=()=>{
      const to=state.dial||'911'; if(!to)return;
      state.messages.push({peer:to,direction:'out',body:'Panggilan keluar',at:Date.now()});
      bridge('call',{number:to}); toast('Memanggil '+to);
    };
    const addBtn=root.querySelector('#addContact'); if(addBtn)addBtn.onclick=()=>{
      const inp=root.querySelector('#newNumber'); const num=(inp?.value||'').trim(); if(!num)return;
      state.contacts.push({number:num,name:num}); bridge('addContact',{number:num,name:num}); render();
    };
    const sendBtn=root.querySelector('#sendBtn'); const msgInput=root.querySelector('#msgInput');
    if(sendBtn)sendBtn.onclick=()=>{sendMessage(msgInput?.value);};
    if(msgInput)msgInput.onkeydown=e=>{if(e.key==='Enter')sendMessage(msgInput.value);};
    const closeBtn=root.querySelector('#closePhone'); if(closeBtn)closeBtn.onclick=()=>{bridge('close');};
  }
  function update(next){
    if(!next||typeof next!=='object')return;
    Object.assign(state,next);
    if(Array.isArray(next.messages)) state.messages=next.messages;
    if(Array.isArray(next.contacts)) state.contacts=next.contacts;
    if(Array.isArray(next.threads)) state.threads=next.threads;
    for(const k of ['messages','contacts','threads']) if(!Array.isArray(state[k])) state[k]=[];
    render();
  }
  function open(data){
    if(data)update(data);
    state.tab=data?.tab||'home';
    render();
  }
  function close(){ bridge('close'); }
  window.FiveIndPhone={open,close,update,render,state,send:sendMessage,version:'1.0.0'};
  window.addEventListener('message',e=>{
    if(e.data?.action==='update')update(e.data.data);
    else if(e.data?.action==='open')open(e.data.data);
  });
  document.addEventListener('DOMContentLoaded',()=>{root=document.getElementById('phone-app');render();bridge('state');setInterval(()=>{state.clock=new Date();if(state.tab==='home')render();},30000);});
})();
