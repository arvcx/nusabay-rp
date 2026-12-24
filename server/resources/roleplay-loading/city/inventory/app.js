'use strict';
// The supplied theme's dimensions + garment SVGs are local. No front-end runtime,
// audio decoder, CDN, preloaded character image, backdrop filter or animation loop.
const el=id=>document.getElementById(id);
const fittedNames={hat:'Topi',undershirt:'Kaus',top:'Baju',vest:'Rompi',legs:'Celana',shoes:'Sepatu',
  mask:'Masker',glasses:'Kacamata',ears:'Anting',neck:'Kalung',watch:'Jam tangan',bracelet:'Gelang',bag:'Tas'};
const vm={
  inventory:[],other:[],transferAmount:0,
  playerSlots:new Map(),otherSlots:new Map(),tiles:new Map(),
  getItemInSlot(slot,side='player'){return (side==='other'?this.otherSlots:this.playerSlots).get(slot);}
};
let selected,selectedTile,filter='all',query='',filtered=false,resetScroll=true;
function indexSlots(index,items){
  index.clear();
  for(const it of items)index.set(it.slot,it);
  return index;
}
function setValue(target,prop,value){
  if(target[prop]!==value)target[prop]=value;
}
function resetView(){
  selected=null;query='';filter='all';vm.inventory=[];vm.other=[];vm.transferAmount=0;
  vm.playerSlots.clear();vm.otherSlots.clear();vm.tiles.clear();
  el('bag').hidden=true;
  setValue(el('qty'),'textContent','0');showPad(false);hideGivers();
  setValue(el('city-msg'),'textContent','');
  // Reset scrolling after the next reveal. Hidden scrollers can ignore scrollTop.
  resetScroll=true;
}
function node(tag,text){const n=document.createElement(tag);n.textContent=text;return n;}
function tileList(grid,rows,total,side,order){
  // Construct new cells off the live grid. Keep existing buttons and decoded
  // artwork when a pulse only changes a stack count, wallet or shop price.
  const cells=grid.children;
  while(cells.length>total)grid.lastChild.remove();
  const batch=cells.length<total&&document.createDocumentFragment?.();
  if(order)vm.tiles.clear();
  for(let index=0;index<total;index++){
    const i=order?order[index]:index+1;
    const it=rows.get(i);
    let tile=cells[index];
    if(!tile){
      tile=document.createElement('button');tile.dataset.side=side;
      if(order)tile.setAttribute('aria-pressed','false');
      (batch||grid).append(tile);
    }
    if(order)vm.tiles.set(i,tile);
    const key=it&&[it.name,it.label,it.image,it.material,it.look?.wrap,it.look?.charm].join('|');
    const rebuild=tile.contentKey!==key||Number(tile.dataset.slot)!==i;
    if(!rebuild && (!it || (tile.amount===it.amount && tile.price===it.price && tile.held===it.held)))continue;
    if(rebuild){
      tile.dataset.slot=i;tile.contentKey=key;
      const quick=i<=5&&side==='player';
      tile.className='tile'+(quick?' quick':'')+(it?' filled':'')+(it?.name==='cash'?' cash-slot':'');
      if(tile.children.length)tile.replaceChildren();
      if(quick)tile.append(node('b',i));
      tile.badge=null;
      if(!it){tile.setAttribute('aria-label','Slot '+i);continue;}
      tile.badge=document.createElement('em');tile.append(tile.badge);
      if(it.key){const icon=node('i',it.home?'\uf015':'\uf084');icon.className='vehicle-key';tile.append(icon);}
      else if(it.material&&!window.FIItemPreview){const icon=node('i',it.material);icon.className='salvage-icon';tile.append(icon);}
      else if(it.look && window.FIShop)tile.append(window.FIShop.art(it));
      else if(it.image||it.material){
        const icon=document.createElement('img');icon.alt='';icon.decoding='async';
        icon.draggable=false;icon.src=window.FIItemPreview?.icon(it.name)||'images/'+it.image;tile.append(icon);
      }
      tile.append(node('span',it.key?it.label.split(' · ').pop():it.label));
    }
    tile.amount=it.amount;tile.price=it.price;tile.held=it.held;
    const qty=it.held?'Dimiliki':it.name==='cash'?money(it.amount):it.home?'RUMAH':it.key?(it.name.startsWith('key:admin:')?'ADM':it.borrowed?'PINJAM':''):
      it.price?money(it.price):it.amount+'×';
    setValue(tile.badge,'textContent',qty);
    const styles=it.look&&guns.includes(it.name)?[it.look.wrap,it.look.charm].filter(Boolean).map(id=>state.catalog?.[id]?.[0]):[];
    tile.setAttribute('aria-label',it.look?[it.label,it.price?qty:'',...styles].filter(Boolean).join(' · '):it.label+' × '+it.amount);
  }
  if(batch)grid.append(batch);
}
function worn(part){
  const entry=state.wear?.[part];
  return !entry?.off && (entry?.equipped??(entry?.style>=0||['top','legs','shoes','undershirt'].includes(part)));
}
function renderGear(){
  let count=0;
  for(const b of document.querySelectorAll('[data-part]')){
    const part=b.dataset.part,on=worn(part);
    count+=Number(on);
    setValue(b,'disabled',state.wear?.[part]?.equipped===false);
    if(b.worn===on)continue;
    b.worn=on;
    b.setAttribute('aria-pressed',String(on));
    b.setAttribute('aria-label',(on?'Lepas ':'Pakai ')+fittedNames[part]);
  }
  setValue(el('worn'),'textContent',count+'/13');
}
function highlight(){
  // Most draws show all slots. Only visit the grid when applying or clearing a filter.
  const filtering=filter!=='all'||!!query;
  if(filtered||filtering)for(const [slot,b] of vm.tiles){
    if(!filtering){setValue(b,'hidden',false);continue;}
    const it=vm.getItemInSlot(slot);
    const equipment=it&&(it.key||it.name==='phone'||it.name==='ipad'||it.name==='radio'||it.name==='lockpick'||it.look||guns.includes(it.name));
    const hidden=filter==='equipment'&&!equipment||filter==='misc'&&(!it||equipment)||
      (!!query&&(!it||!it.label.toLowerCase().includes(query)));
    setValue(b,'hidden',!!hidden);
  }
  filtered=filtering;
  for(const b of document.querySelectorAll('[data-filter]')){
    const on=b.dataset.filter===filter;
    if(b.filterOn!==on){b.filterOn=on;b.setAttribute('aria-pressed',String(on));}
  }
  updateSelection();
}
function updateSelection(){
  const tile=selected&&vm.tiles.get(selected.slot);
  if(selectedTile!==tile){
    selectedTile?.setAttribute('aria-pressed','false');
    tile?.setAttribute('aria-pressed','true');
    selectedTile=tile;
  }
  // As in FiveM: an amount lights Berikan, then an item dropped on it (or the selected one) is offered.
  setValue(el('give'),'disabled',!(Number.isSafeInteger(vm.transferAmount)&&vm.transferAmount>0));
  setValue(el('use'),'disabled',!selected||(!selected.useable && selected.name!=='cash'));
  setValue(el('details'),'disabled',!selected);
}
function canGive(name){
  return name==='cash'||(state.actions?.includes('give')&&!name.startsWith('key:')&&!['radio','phone','ipad'].includes(name));
}
function drawItems(){
  tileList(el('items'),vm.playerSlots,grid.length,'player',grid);
  highlight();
}
function renderBag(items,slots,other){
  vm.inventory=items;vm.slots=slots;vm.other=other?.inventory||[];
  indexSlots(vm.playerSlots,items);indexSlots(vm.otherSlots,vm.other);
  // Use at a garage, pump or fitting room opens only its own panel.
  if(serviceOnly()){el('bag').hidden=true;return;}
  if(selected){
    const current=vm.getItemInSlot(selected.slot);
    selected=current?.name===selected.name?current:null;
  }
  const grams=items.reduce((sum,it)=>sum+it.amount*it.weight,0);
  setValue(el('mass'),'textContent',Number((grams/1000).toFixed(3))+'/120 kg');
  setValue(el('weight').style,'width',Math.min(100,Math.round(grams/12)/100)+'%');
  setValue(el('identity'),'textContent',state.name||'Inventory');
  drawItems();
  setValue(el('other'),'hidden',!other);setValue(el('outfit'),'hidden',!!other);
  if(other){
    setValue(el('store-name'),'textContent',other.label);
    setValue(el('offers').dataset,'shop',state.shop||'');
    setValue(el('wallet'),'textContent',money(state.cash));
    tileList(el('offers'),vm.otherSlots,other.slots,'other');
  }else renderGear();
  setValue(el('bag'),'hidden',!!el('city-dialog').open&&typeof el('city-dialog').showModal!=='function');
  if(resetScroll&&!el('bag').hidden){
    resetScroll=false;el('items').scrollTop=el('offers').scrollTop=0;
  }
}
async function selectItem(slot,details=false){
  const it=vm.getItemInSlot(slot);
  if(!it){if(selected)await moveSlot(selected.slot,slot);return;}
  const again=it===selected;
  selected=it;updateSelection();
  if(it.key||again||details||it.name==='cash')return chooseItem(slot,'player');
}
// The amount comes from the bar's own keypad: the system number pad would push and cover the bag.
function showPad(show){
  setValue(el('pad'),'hidden',!show);el('qty').setAttribute('aria-expanded',String(show));
}
function typeAmount(key){
  const n=Number.isSafeInteger(vm.transferAmount)&&vm.transferAmount>0?vm.transferAmount:0;
  if(key==='OK')return showPad(false);
  const next=key==='⌫'?Math.floor(n/10):n*10+Number(key);
  if(next<=2000000000)vm.transferAmount=next;
  setValue(el('qty'),'textContent',String(vm.transferAmount));
  updateSelection();
}
function withSelection(action){
  if(!selected)return tell('Pilih barang di inventory.');
  return action(selected,vm.transferAmount||1);
}
function bindView(){
  const safe=fn=>e=>{
    const current=epoch;
    if(active&&!busy)return Promise.resolve().then(()=>{
      if(current===epoch&&!busy)return fn(e);
    }).catch(err=>tell(err.message||err));
  };
  el('identity').onclick=el('info').onclick=cityIdentity;
  el('wallet').onclick=()=>cashMenu();
  for(const key of ['1','2','3','4','5','⌫','6','7','8','9','0','OK']){
    const b=node('button',key);b.onclick=()=>typeAmount(key);
    if(key==='⌫')b.setAttribute('aria-label','Hapus angka');
    el('pad').append(b);
  }
  el('qty').onclick=()=>showPad(el('pad').hidden);
  el('use').onclick=safe(()=>withSelection(it=>it.name==='cash'?cashMenu():use(it.name,it.slot)));
  el('give').onclick=safe(()=>selected?offerGive(selected.slot):tell('Seret barang ke Berikan.'));
  el('close').onclick=el('cancel-load').onclick=requestClose;
  el('details').onclick=safe(()=>withSelection(it=>chooseItem(it.slot,'player')));
  el('wardrobe').onclick=el('outfit-title').onclick=cityWardrobe;
  el('search').onclick=()=>{
    const c=modal('Cari barang'),input=document.createElement('input');
    input.value=query;input.type='search';input.placeholder='Nama barang atau pelat';c.append(input);
    const apply=()=>{query=input.value.trim().toLowerCase();filter='all';selected=null;el('items').scrollTop=0;highlight();closeDialog();};
    input.onkeydown=e=>{if(e.key==='Enter')apply();};
    button(c,'Cari',apply).className='primary';button(c,'Semua barang',()=>{input.value='';apply();});
    input.focus();
  };
  for(const b of document.querySelectorAll('[data-filter]'))b.onclick=()=>{
    if(b.dataset.filter==='wear')return cityWardrobe();
    filter=b.dataset.filter;query='';selected=null;el('items').scrollTop=0;highlight();
  };
  for(const b of document.querySelectorAll('[data-part]'))b.onclick=safe(()=>togglePart(b.dataset.part));
  const grid=el('items');
  // Pointer gestures are handled by city.js. Ignore the synthetic click
  // following a drag or a tap, but keep keyboard / assistive activation.
  grid.onclick=safe(e=>{
    if(e.detail)return;
    const cell=e.target.closest('.tile');
    if(cell)return selectItem(Number(cell.dataset.slot));
  });
  grid.oncontextmenu=e=>{
    e.preventDefault();const cell=e.target.closest('.tile');
    if(cell&&!busy&&!touch)chooseItem(Number(cell.dataset.slot),'player').catch(e=>tell(e.message));
  };
  el('offers').onclick=safe(e=>{const cell=e.target.closest('.tile');if(cell)return chooseItem(Number(cell.dataset.slot),'other');});
  document.addEventListener('keydown',e=>{
    if(window.FIRemote?.isOpen()||window.FISurgery?.isOpen()||window.FIClothes?.isOpen())return;
    if(!el('city-dialog').open&&(/^[0-9]$/.test(e.key)||e.key==='Backspace')){e.preventDefault();typeAmount(e.key==='Backspace'?'⌫':e.key);return;}
    if(e.key!=='Escape'&&e.key!=='Tab')return;
    if(el('city-dialog').open){
      if(e.key==='Escape' && !el('city-dialog').showModal){e.preventDefault();shopBack();}
      return;
    }
    e.preventDefault();requestClose();
  });
}
