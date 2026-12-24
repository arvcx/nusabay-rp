'use strict';
// Shared by HUD and bag. Only fixed, local artwork is accepted. Rasterize
// each vector on demand, including those in the five-slot shortcut strip.
window.FIItemPreview=(()=>{
  const labels=new Map(Object.entries({
    glass:'Kaca',plastic:'Plastik',can:'Kaleng',wood:'Kayu',used_bottle:'Botol bekas',
    cash:'Uang tunai',phone:'HP warga',radio:'HT',ipad:'iPad',lockpick:'Lockpick',
    water:'Air mineral',juice:'Jus',meal:'Makanan',bread:'Roti',bandage:'Perban',
    pistol:'Pistol',pistol50:'Pistol .50',ceramic:'Ceramic',wrap_crimson:'Wrap Crimson',
    wrap_midnight:'Wrap Midnight',charm_star:'Charm Star',charm_paw:'Charm Paw'
  }));
  const icons=new Map(Object.entries({
    cash:'../inventory/images/cash.svg',
    ipad:'../inventory/images/ipad.svg',lockpick:'../inventory/images/lockpick.svg'
  }));
  const bottle=(cap,body,band)=>`<g transform="rotate(12 24 24)"><path fill="${body}" d="M19 9h10v4l5 6v20q0 5-5 5H19q-5 0-5-5V19l5-6z"/><path fill="${cap}" d="M18 4h12v6H18z"/><path fill="${band}" d="M14 21h20v13H14z"/><path d="M18 18l3-3m-3 22v2" fill="none" stroke="white"/><path d="M24 23q-7 8 0 8t0-8" fill="white" stroke="none"/></g>`;
  const card=(ink,mark)=>`<g transform="rotate(-10 24 24)"><rect x="9" y="4" width="30" height="40" rx="5" fill="${ink}"/><path d="M14 10h10M14 39h20" stroke="#fff9"/><text x="24" y="31" font-size="18" font-family="sans-serif" text-anchor="middle" fill="white" stroke="none" font-weight="bold">${mark}</text></g>`;
  const art={
    radio:'<path d="M16 19V4m14 13v-6" stroke-width="4"/><rect x="11" y="15" width="26" height="30" rx="5" fill="#465571"/><rect x="16" y="19" width="16" height="8" rx="2" fill="#98edd2"/><path d="M18 32h12m-12 4h12m-12 4h12" stroke="#c9d6ed"/><path d="M10 23v7" stroke="#f98b57" stroke-width="3"/>',
    glass:'<path fill="#9bdfef" d="M4 28 16 5l13 8-16 28Z"/><path fill="#e1faff" d="m16 5-3 20 16-12Z"/><path fill="#42b8c9" d="m15 41 23-27 6 22Z"/><path d="m38 14-8 18 14 4" fill="#a0edf1"/>',
    plastic:'<path d="M12 5h6v10h12V5h6l6 32-5 6H10l-4-6z" fill="#cbdaff"/><path fill="#8297d3" d="m9 20 7 17-10 1zm30 0-8 19 11-1z"/><path fill="#75bc93" d="M24 34q-14-7 6-14 4 12-6 14Z"/><path d="m26 27-6 10" fill="none"/>',
    can:'<g transform="rotate(-14 24 24)"><rect x="11" y="8" width="26" height="34" rx="6" fill="#ed5247"/><path fill="#ffcf81" d="M11 30q10 0 26-14v8Q23 36 11 36Z"/><ellipse cx="24" cy="9" rx="13" ry="5" fill="#dddfea"/><ellipse cx="26" cy="9" rx="5" ry="2" fill="#8797a8"/><path d="M16 15v9" stroke="#ffcbc1"/></g>',
    wood:'<path fill="#b66d37" d="m3 30 29-20 13 8-1 7-29 20-12-8Z"/><path fill="#ffc27b" d="m3 30 29-20 13 8-30 20Z"/><path d="m15 38v7m-2-16 17-11m-6 7 12-7" fill="none" stroke="#814626"/><path d="m6 34 6 4" stroke="#ffd399"/>',
    used_bottle:bottle('#92b6a8','#96cfbd','#407a74'),
    water:bottle('#147fbd','#ade8ff','#289bda'),
    juice:'<path fill="#ffb349" d="M11 14h26v29H11z"/><path fill="#ffe480" d="m11 14 6-9h15l5 9Z"/><path fill="#c3602b" d="m32 5 5 9v29h-6V14Z"/><circle cx="21" cy="28" r="7" fill="#fff3bb"/><path d="M20 22q-4-6 6-5l-2 5Z" fill="#69c584"/>',
    meal:'<path fill="#f5bb64" d="M6 31h36q0 10-7 10H13q-7 0-7-10Z"/><rect x="4" y="23" width="40" height="10" rx="5" fill="#964733"/><path fill="#ffce44" d="M5 22h37l-17 9Z"/><path stroke="#71bc53" stroke-width="6" d="M6 21h36"/><path fill="#f7ab41" d="M5 18C6 1 42 1 43 18Z"/><path stroke="#fff5c6" d="M15 13h2m6-3h2m6 3h2"/>',
    bread:'<g transform="rotate(38 24 24)"><rect x="13" y="2" width="22" height="44" rx="11" fill="#f2a248"/><path d="m16 17 11-6m-11 16 11-6m-10 15 10-5" stroke="#ffe5a3" stroke-width="4"/></g>',
    bandage:'<g transform="rotate(-40 24 24)"><rect x="3" y="15" width="42" height="18" rx="9" fill="#efba87"/><rect x="16" y="16" width="16" height="16" rx="2" fill="#fffbde"/><path d="M19 24h10m-5-5v10" stroke="#d84948" stroke-width="4"/><path d="M10 21v1m0 4v1m28-6v1m0 4v1"/></g>',
    phone:'<g transform="rotate(9 24 24)"><rect x="10" y="2" width="28" height="44" rx="6" fill="#222039" stroke="#becbe4"/><rect x="13" y="5" width="22" height="38" rx="4" fill="#7155d5"/><path fill="#75caf0" d="M13 28q18-18 22-2v11H13z" stroke="none"/><path d="M20 7h8"/><path d="M20 40h8" stroke="white"/></g>',
    pistol:card('#526083','P'),pistol50:card('#58678f','50'),ceramic:card('#6574a8','C'),
    wrap_crimson:card('#bd284b',''),wrap_midnight:card('#292349',''),
    charm_star:'<path d="m24 3 7 14 14 2-10 10 2 15-13-7-13 7 2-15L3 19l14-2Z" fill="#ffca62"/>',
    charm_paw:'<g fill="#eda7cb"><ellipse cx="9" cy="19" rx="5" ry="7"/><ellipse cx="39" cy="19" rx="5" ry="7"/><ellipse cx="19" cy="11" rx="5" ry="7"/><ellipse cx="30" cy="11" rx="5" ry="7"/><path d="M11 35q13-28 26 0 1 10-13 6-14 4-13-6Z"/></g>'
  };
  function icon(item){
    if(!labels.has(item))return null;
    if(!icons.has(item)){
      const svg='<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48" stroke="#23233a" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+art[item]+'</svg>';
      icons.set(item,'data:image/svg+xml,'+encodeURIComponent(svg));
    }
    return icons.get(item);
  }

  // A single short-lived card leaves room for controls and ordinary notices.
  // Coalesce consecutive stacks, preserving order for different item types.
  const pending=new Map();
  let last=0,active,timer;
  function clear(){
    clearTimeout(timer);
    pending.clear();
    active?.element.remove();
    active=null;
  }
  function display(){
    if(!pending.size)return;
    const [key,amount]=pending.entries().next().value;
    if(!active){
      const element=document.createElement('div'),image=document.createElement('img');
      const name=document.createElement('span'),count=document.createElement('b');
      element.className='item-receipt';
      element.setAttribute('role','status');
      element.setAttribute('aria-live','polite');
      element.setAttribute('aria-atomic','true');
      image.src=icon(key);image.alt='';image.draggable=false;image.decoding='async';
      name.textContent=labels.get(key);
      element.append(image,name,count);
      // The HUD measures this stack when choosing a free spot. The inventory
      // owns its own top inset, outside the scrolling grids.
      const stack=document.querySelector('.container-notifies');
      (stack||document.body).prepend(element);
      active={key,element,count};
    }
    active.count.textContent=key==='cash'?'+$'+amount.toLocaleString('id-ID'):'+'+amount.toLocaleString('id-ID');
    active.element.setAttribute('aria-label',labels.get(key)+' diterima, '+active.count.textContent);
    clearTimeout(timer);
    timer=setTimeout(()=>{
      pending.delete(key);
      active.element.remove();active=null;
      display();
    },pending.size>1?1450:2800);
  }
  function show(data){
    if(!Number.isSafeInteger(data?.sequence)||data.sequence<=last||!data.items||typeof data.items!=='object')return;
    last=data.sequence;
    let changed=false;
    for(const [key,qty] of Object.entries(data.items)){
      if(!labels.has(key)||!Number.isSafeInteger(qty)||qty<=0)continue;
      const total=(pending.get(key)||0)+qty;
      if(!Number.isSafeInteger(total))continue;
      pending.set(key,total);
      changed=true;
    }
    if(changed)display();
  }
  return {icon,show,clear};
})();
