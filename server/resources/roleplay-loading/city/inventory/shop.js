'use strict';
// Card art belongs to the inventory UI. Only the shop owns prices, purchase
// limits and saved wrap/charm choices. Changes reuse the normal receipt flow.
window.FIShop=(()=>{
  const names=['wrap_crimson','wrap_midnight','charm_star','charm_paw'];
  const marks={pistol:'P',pistol50:'50',ceramic:'C'};
  const cosmetic=id=>names.includes(id);
  const known=id=>cosmetic(id)||guns.includes(id);
  const kind=id=>id.startsWith('wrap_')?'wrap':'charm';
  const label=id=>state.catalog?.[id]?.[0]||id;
  const owned=id=>state.items?.[id]===1||(!state.items && state.slots?.some(s=>s.item===id && s.qty===1));
  function offers(stock,catalog){
    const seen=new Set();
    return stock.filter(({item,price})=>{
      if(!known(item)||seen.has(item)||!catalog?.[item]?.[0]||!Number.isSafeInteger(price)||price<=0)return false;
      seen.add(item);return true;
    });
  }
  function look(id){
    if(!known(id))return;
    if(cosmetic(id))return {[kind(id)]:id};
    const record=state.wear?.looks?.[id],style={};
    for(const part of ['wrap','charm']){
      const v=record?.[part];
      if(cosmetic(v)&&kind(v)===part&&(!state.items||owned(v)))style[part]=v;
    }
    return style;
  }
  function art(it){
    const face=node('div','');
    face.className='shop-art';
    face.setAttribute('aria-hidden','true');
    const {wrap,charm}=it.look;
    if(wrap)face.dataset.wrap=wrap;
    if(guns.includes(it.name)){
      face.dataset.card=it.name;
      const mark=node('div',marks[it.name]);mark.className='shop-mark';face.append(mark);
      if(it.image){
        const img=document.createElement('img');img.alt='';img.draggable=false;
        img.onload=()=>{mark.hidden=true;img.hidden=false;};
        img.onerror=()=>img.remove();
        img.hidden=true;img.src='images/'+it.image;face.append(img);
      }
    } else if(wrap){
      face.className+=' shop-swatch';
    } else face.className+=' shop-token';
    if(charm){
      const pin=node('div',charm==='charm_star'?'\uf005':'\uf1b0');
      pin.className='shop-pin';pin.dataset.charm=charm;face.append(pin);
    }
    return face;
  }
  function preview(c,it,detail){
    const box=node('div','');box.className='shop-preview';box.append(art(it));
    box.append(node('p',detail));c.append(box);
  }
  function showOffer(id){
    const offer=state.stock.find(s=>s.item===id);
    if(state.shop!=='arms'||!offer||!known(id)){closeDialog();return;}
    const c=modal(label(id)),price=offer.price,wearable=cosmetic(id);
    const acquired=offer.held>0||owned(id),snapshot=state;
    preview(c,item(id,1,0),wearable?(kind(id)==='wrap'?'Motif untuk latar kartu di tas.':'Hiasan untuk sudut kartu di tas.'):
      'Kartu koleksi · '+state.catalog[id][2]+' g');
    c.append(node('p','Harga '+money(price)+' · Tunai '+money(state.cash)));
    if(acquired)c.append(node('p','Sudah ada di tas. Pilih barang di tas untuk mengatur tampilannya.'));
    else if(wearable&&!guns.some(owned))c.append(node('p','Miliki satu kartu di tas sebelum membeli aksesori.'));
    else if(offer.remaining!==1)c.append(node('p','Sedang tidak tersedia.'));
    else if(state.cash<price)c.append(node('p','Tunai kurang '+money(price-state.cash)+'.'));
    else button(c,'Beli 1 · '+money(price),async()=>{
      if(!active||busy||snapshot!==state||!el('city-dialog').open)return;
      const current=epoch;
      await transact({action:'buy',item:id,qty:1});
      if(current===epoch)tell(label(id)+' masuk ke tas.');
    }).className='primary';
    onRegistryRefresh(()=>showOffer(id));
  }
  function change(c,card,id,fromCard){
    const previous=look(card)[kind(id)],on=previous!==id;
    const target=fromCard?label(id):label(card);
    const title=on?(previous?'Ganti ke ':'Pasang ')+label(id):'Lepas '+label(id);
    const snapshot=state;
    const b=button(c,fromCard?title:(on?(previous?'Ganti di ':'Pasang di '):'Lepas dari ')+target,async()=>{
      if(!active||busy||snapshot!==state||!el('city-dialog').open||!owned(card)||!owned(id))return;
      const current=epoch;
      await transact({action:'shopLook',card,item:id,on});
      if(current!==epoch)return;
      if(fromCard)cardMenu(card);else accessoryMenu(id);
      tell(label(id)+(on?' dipasang di ':' dilepas dari ')+label(card)+'.');
    });
    b.className='shop-option';
    b.setAttribute('aria-pressed',String(!on));
    if(!fromCard&&previous&&on)b.textContent+=' · '+label(previous);
  }
  function accessoryMenu(id){
    if(!cosmetic(id)||!owned(id)){closeDialog();return;}
    const cards=guns.filter(owned),c=modal(label(id));
    preview(c,item(id,1,0),cards.length?'Pilih kartu untuk mengubah tampilannya.':'Belum ada kartu yang cocok di tas.');
    for(const card of cards)change(c,card,id,false);
    onRegistryRefresh(()=>accessoryMenu(id));
  }
  function cardMenu(card){
    if(!guns.includes(card)||!owned(card)){closeDialog();return;}
    const c=modal(label(card)),style=look(card),usable=names.filter(owned);
    const summary=[style.wrap,style.charm].filter(Boolean).map(label).join(' · ');
    preview(c,item(card,1,0),summary||'Tampilan bawaan');
    if(!usable.length)c.append(node('p','Wrap dan charm tersedia di Ammu-Nation.'));
    for(const id of usable)change(c,card,id,true);
    onRegistryRefresh(()=>cardMenu(card));
  }
  function wait(){
    const c=modal('Ammu-Nation');
    c.append(node('p','Dekati kasir. Menunggu daftar barang…'));
    button(c,'Coba lagi',async()=>{await refresh();services();});
    onRegistryRefresh(()=>{if(!state.waitingForShop)closeDialog();});
  }
  return Object.freeze({cosmetic,offers,look,art,showOffer,accessoryMenu,cardMenu,wait});
})();
