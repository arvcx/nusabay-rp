'use strict';
// Clothing counter. Every chosen piece previews on the device together; only
// Bayar charges, one appearance receipt per piece, each with its own nonce.
(() => {
  // Part, FIParts index, rail label, title, camera (0 face, 1 body, 2 legs, 3 feet).
  const catalogue=[['top',0,'Atasan','Atasan',1],['undershirt',13,'Kaus','Kaus dalam',1],['legs',4,'Celana','Celana',2],
    ['shoes',5,'Sepatu','Sepatu',3],['hat',2,'Topi','Topi',0],['glasses',3,'Kacamata','Kacamata',0],
    ['mask',1,'Masker','Masker',0],['ears',11,'Anting','Anting',0],['neck',12,'Leher','Aksesori leher',0],
    ['watch',9,'Jam','Jam tangan',1],['bracelet',10,'Gelang','Gelang',1],['bag',7,'Tas','Tas',1],
    ['hair',6,'Rambut','Rambut',0]];
  // A server without wearPrices sells only these, keeps no colour or sleeves, and charges these prices.
  const classic=['top','legs','shoes','hat','glasses','mask'],classicPrice={top:65,legs:65};
  const slot=Object.fromEntries(catalogue.map(([p,i])=>[p,i])),armsSlot=14;
  const currency=n=>Number.isSafeInteger(n)&&n>=0;
  // -1 is the original piece: stepping away from it starts at either end.
  const wrap=(v,dir,n)=>v<0||v>=n?(dir>0?0:n-1):(v+dir+n)%n;
  let session;
  const live=s=>session===s&&active&&s.epoch===epoch;
  const editing=s=>live(s)&&s.page==='edit'&&!s.closing;
  const cap=(s,i)=>Number.isSafeInteger(s.caps[i])&&s.caps[i]>0?Math.min(s.caps[i],s.full?1024:256):0;
  const price=(s,p)=>s.full?s.prices[p]:classicPrice[p]??30;
  const colours=(s,p)=>s.counts.get(slot[p]+':'+s.sel[p].style)||0;
  const changed=(s,p)=>s.sel[p].style!==s.base[p].style||s.sel[p].texture!==s.base[p].texture||p==='top'&&s.arms!==s.baseArms;
  const lines=s=>s.parts.filter(([p])=>changed(s,p));
  const total=s=>lines(s).reduce((n,[p])=>n+price(s,p),0);
  const ready=s=>!s.pending&&s.previewed&&lines(s).length>0&&total(s)<=s.cash;
  // Only a purchase or a toggle moves these; any other change is not ours.
  const signature=d=>JSON.stringify([catalogue.map(([p])=>{const w=d.wear?.[p]||{};return [w.style,w.texture,w.off,w.equipped];}),
    d.wear?.top?.arms,d.caps,d.baseStyles,!!d.wearPrices]);
  function tag(name,cls,text){
    const e=document.createElement(name);e.className=cls;
    if(text!=null)e.textContent=text;
    return e;
  }
  function act(s,id,text,fn,cls=''){
    const e=tag('button',cls,text);
    e.type='button';e.dataset.act=id;
    e.onclick=()=>{
      if(!live(s)||s.paying||s.closing||e.disabled||!s.root.contains(e))return;
      return fn();
    };
    return e;
  }
  function rebase(s,d){
    s.base={};s.off=new Set();
    for(const [p,i] of catalogue){
      const w=d.wear?.[p]||{},bought=Number.isSafeInteger(w.style)&&w.style>=0;
      const style=bought?w.style:Number.isSafeInteger(d.baseStyles?.[i])&&d.baseStyles[i]>=0?d.baseStyles[i]:-1;
      // The creator's own colour comes as baseTextures; -1 keeps it when unknown.
      const own=Number.isSafeInteger(d.baseTextures?.[i])&&d.baseTextures[i]>=0?d.baseTextures[i]:-1;
      s.base[p]={style,texture:!bought?(style>=0?own:-1):s.full&&Number.isSafeInteger(w.texture)&&w.texture>=0?w.texture:0};
      if(w.off)s.off.add(p);
    }
    const arms=d.wear?.top?.arms;
    s.baseArms=s.full&&Number.isSafeInteger(arms)&&arms>=0&&arms<cap(s,armsSlot)?arms:-1;
    s.sig=signature(d);s.cash=d.cash;
  }
  // A tryStyle reply counts the colours of the drawable each slot shows in that look.
  function learn(s,look,textures){
    if(!Array.isArray(textures))return;
    for(const [p,i] of catalogue){
      const style=look[p]?look[p][0]:s.off.has(p)?-1:s.base[p].style,n=textures[i];
      if(style>=0&&Number.isSafeInteger(n)&&n>0)s.counts.set(i+':'+style,Math.min(26,n));
    }
  }
  function frame(s){
    const look={};
    for(const [p] of lines(s))look[p]=[s.sel[p].style,Math.max(0,s.sel[p].texture)];
    // Sleeves are previewed only with a top: a top taken off keeps bare arms.
    return {action:'tryStyle',look,arms:s.full&&look.top?s.arms:-1,focus:s.focus,angle:s.angle};
  }
  function order(s,p){
    const {style,texture}=s.sel[p],body={action:'appearance',part:p,style,place:s.place};
    if(s.full){body.texture=Math.max(0,texture);if(p==='top'&&s.arms>=0)body.arms=s.arms;}
    return body;
  }
  function describe(s,p,{style,texture},arms){
    if(style<0)return 'Tidak dipakai';
    let text='Model '+(style+1);
    if(s.full&&texture>=0)text+=' · Warna '+(texture+1);
    if(s.full&&p==='top'&&arms>=0)text+=' · Lengan '+(arms+1);
    return text;
  }
  function pick(s,p,style){
    const base=s.base[p];
    s.sel[p]={style,texture:style===base.style?base.texture:0};
  }
  function dispose(){
    if(!session)return;
    session.root.remove();session=null;
  }
  async function leave(s){
    if(!live(s)||s.paying||s.closing)return;
    s.closing=true;
    // Closing the preview restores the bought look and the normal camera.
    try{await api({action:'stopPreview'});await api({action:'close'});}
    catch(e){
      if(!live(s))return;
      s.closing=false;report(s,e.message||String(e));
      if(s.page==='edit')queue(s);
    }
  }
  function report(s,msg=''){
    s.notice.textContent=msg;s.notice.hidden=!msg;
  }
  function screen(s,page,title){
    s.page=page;s.root.replaceChildren();
    const panel=tag('section','fs-panel');
    const head=tag('header','fs-header');
    s.balance=tag('span','fs-balance',currency(s.cash)?'Tunai '+money(s.cash):'');
    head.append(tag('h2','fs-title',title),s.balance);
    s.notice=tag('output','fs-notice');
    s.notice.setAttribute('role','status');s.notice.hidden=true;
    s.content=tag('div','fs-content');
    s.footer=tag('footer','fs-footer');
    panel.append(head,s.content,s.notice,s.footer);
    s.root.append(panel);
  }
  function failure(s,text){
    screen(s,'error','Toko pakaian');
    s.content.append(tag('p','fs-explain',text));
    s.footer.append(act(s,'cancel','Tutup',()=>leave(s)),act(s,'reload','Muat ulang',()=>openView(place),'fs-primary'));
  }
  function update(s){
    if(!editing(s))return;
    const [p,i]=s.parts[s.cat],sel=s.sel[p],n=cap(s,i),chosen=lines(s),due=total(s);
    s.balance.textContent='Tunai '+money(s.cash);
    s.rail.forEach((b,k)=>{
      b.setAttribute('aria-pressed',String(k===s.cat));
      b.classList.toggle('fc-dirty',changed(s,s.parts[k][0]));
    });
    s.views.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===s.focus)));
    const input=s.model.input;
    input.max=String(n);input.placeholder=sel.style<0?'–':'';
    if(document.activeElement!==input)input.value=sel.style>=0?String(sel.style+1):'';
    s.model.total.textContent='/ '+n;
    if(s.colour){
      const t=colours(s,p);
      s.colour.value.textContent=!t?(s.pending?'Memuat warna…':'Warna'):
        sel.texture<0?'Warna asli · '+t+' pilihan':'Warna '+(sel.texture+1)+' / '+t;
      s.colour.prev.disabled=s.colour.next.disabled=t<2;
    }
    if(s.sleeves){
      s.sleeves.value.textContent=s.arms<0?'Lengan asli':'Lengan '+(s.arms+1)+' / '+cap(s,armsSlot);
      s.sleeves.prev.disabled=s.sleeves.next.disabled=sel.style<0;
    }
    s.cart.replaceChildren(...(chosen.length?chosen.map(([q,,,title])=>{
      const row=tag('div','fs-change'),name=tag('span','',title);
      name.append(tag('small','',describe(s,q,s.base[q],s.baseArms)+' → '+describe(s,q,s.sel[q],s.arms)));
      const drop=act(s,'remove-'+q,'×',()=>{
        s.sel[q]={...s.base[q]};if(q==='top')s.arms=s.baseArms;
        return queue(s);
      });
      drop.setAttribute('aria-label','Hapus '+title+' dari keranjang');
      row.append(name,tag('strong','',money(price(s,q))),drop);
      return row;
    }):[tag('p','fc-empty','Belum ada pakaian di keranjang.')]));
    s.reset.disabled=!chosen.length;
    s.review.hidden=!s.retry.hidden;
    s.review.disabled=!ready(s);
    s.review.textContent=!chosen.length?'Tinjau':(due>s.cash?'Tunai kurang · ':'Tinjau · ')+money(due);
  }
  // Send one whole look at a time. A newer choice replaces the queued frame,
  // so a late reply can neither show an old look nor enable payment early.
  async function queue(s){
    if(!editing(s))return;
    s.next=frame(s);s.previewed=false;s.retry.hidden=true;report(s);
    if(s.pending){update(s);return;}
    s.pending=true;update(s);
    try{
      while(editing(s)&&s.next){
        const f=s.next;s.next=null;
        try{
          const reply=await api(f);
          if(reply?.ok===false)throw Error('Pratinjau belum tersedia.');
          // The bridge replies once the game shows this look, with each slot's colour count.
          if(editing(s))learn(s,f.look,reply?.textures);
          if(editing(s)&&!s.next)s.previewed=true;
        }catch(e){
          if(editing(s)&&!s.next){report(s,e.message||String(e));s.retry.hidden=false;}
        }
      }
    }finally{s.pending=false;update(s);}
  }
  function stepper(s,id,name){
    const row=tag('div','fc-step'),value=tag('span','fc-value');
    value.setAttribute('role','status');value.setAttribute('aria-live','polite');
    const prev=act(s,id+'-prev','‹',()=>step(s,id,-1)),next=act(s,id+'-next','›',()=>step(s,id,1));
    prev.setAttribute('aria-label',name+' sebelumnya');next.setAttribute('aria-label',name+' berikutnya');
    row.append(prev,value,next);
    return {row,prev,next,value};
  }
  function step(s,id,dir){
    const [p,i]=s.parts[s.cat],sel=s.sel[p];
    if(id==='model'){const n=cap(s,i);if(!n)return;pick(s,p,wrap(sel.style,dir,n));}
    else if(id==='colour'){const n=colours(s,p);if(!n)return;sel.texture=wrap(sel.texture,dir,n);}
    else{
      const n=cap(s,armsSlot);if(!n||sel.style<0)return;
      s.arms=wrap(s.arms,dir,n);
      // The sleeves are sold with the top, so its colour is bought explicitly too.
      if(sel.texture<0)sel.texture=0;
    }
    return queue(s);
  }
  function category(s,k,move){
    const [p,i,,title,focus]=s.parts[k],turned=move&&s.focus!==focus;
    s.cat=k;if(move)s.focus=focus;
    s.list.replaceChildren();s.list.scrollTop=0;
    const head=tag('div','fc-head');
    head.append(tag('h3','',title),tag('span','fc-price',money(price(s,p))));
    s.model=stepper(s,'model','Model');
    const input=s.model.input=tag('input','');
    input.type='number';input.inputMode='numeric';input.min='1';
    input.setAttribute('aria-label','Nomor model '+title);
    input.onchange=()=>{
      if(!editing(s)||s.model.input!==input)return;
      const n=cap(s,i),v=Math.round(Number(input.value));
      if(!n||!String(input.value).trim()||!Number.isFinite(v)){update(s);return;}
      pick(s,p,Math.min(n,Math.max(1,v))-1);
      return queue(s);
    };
    s.model.total=tag('span','fc-of');
    s.model.value.append(tag('span','fc-label','Model'),input,s.model.total);
    s.colour=s.full?stepper(s,'colour','Warna'):null;
    s.sleeves=s.full&&p==='top'&&cap(s,armsSlot)?stepper(s,'arms','Lengan'):null;
    const cart=tag('section','fc-cart');
    s.cart=tag('div','');cart.append(tag('h4','','Keranjang'),s.cart);
    s.list.append(head,s.model.row,...[s.colour,s.sleeves].filter(Boolean).map(x=>x.row),cart);
    if(turned)return queue(s);
    update(s);
  }
  function edit(s){
    screen(s,'edit','Toko pakaian');
    const body=tag('div','fc-body'),rail=tag('nav','fc-rail');
    rail.setAttribute('aria-label','Kategori pakaian');
    s.rail=s.parts.map(([p,,short,title],k)=>{
      const b=act(s,'cat-'+p,null,()=>category(s,k,true));
      // Reuse the bag's garment drawings.
      const icon=document.querySelector('#outfit [data-part="'+p+'"] svg')?.cloneNode?.(true);
      if(icon){icon.setAttribute('aria-hidden','true');b.append(icon);}
      b.append(tag('span','',short));b.setAttribute('aria-label',title);
      return b;
    });
    rail.append(...s.rail);
    s.list=tag('div','fs-list fc-detail');
    body.append(rail,s.list);s.content.append(body);
    const tools=tag('div','fs-tools'),views=tag('div','fs-switch'),turn=tag('div','fs-switch fc-turn');
    views.setAttribute('aria-label','Fokus kamera');turn.setAttribute('aria-label','Putar tampilan');
    s.views=['Wajah','Badan','Kaki','Sepatu'].map((title,k)=>act(s,'view'+k,title,()=>{s.focus=k;return queue(s);}));
    const left=act(s,'turn-left','↺',()=>{s.angle=(s.angle+315)%360;return queue(s);});
    const right=act(s,'turn-right','↻',()=>{s.angle=(s.angle+45)%360;return queue(s);});
    left.setAttribute('aria-label','Putar ke kiri');right.setAttribute('aria-label','Putar ke kanan');
    views.append(...s.views);turn.append(left,right);tools.append(views,turn);s.root.append(tools);
    s.reset=act(s,'reset','Atur ulang',()=>{
      s.sel=Object.fromEntries(catalogue.map(([p])=>[p,{...s.base[p]}]));s.arms=s.baseArms;
      return queue(s);
    });
    s.reset.setAttribute('aria-label','Kembalikan semua pilihan ke pakaian yang sedang dipakai');
    s.review=act(s,'review','Tinjau',()=>{if(ready(s))review(s);},'fs-primary');
    s.retry=act(s,'retry','Coba lagi',()=>queue(s),'fs-primary');
    s.footer.append(act(s,'cancel','Batal',()=>leave(s)),s.reset,s.review,s.retry);
    s.retry.hidden=true;
    category(s,s.cat,false);
    return queue(s);
  }
  function review(s){
    s.failed=false;
    s.bill=lines(s).map(([p,,,title])=>({title,price:price(s,p),body:order(s,p),
      text:describe(s,p,s.base[p],s.baseArms)+' → '+describe(s,p,s.sel[p],s.arms)}));
    screen(s,'review','Tinjau belanja');
    const list=tag('div','fs-summary');
    for(const line of s.bill){
      const row=tag('p','fs-change'),name=tag('span','',line.title);
      name.append(tag('small','',line.text));
      line.status=tag('strong','',money(line.price));
      row.append(name,line.status);list.append(row);
    }
    s.total=tag('p','fs-total');
    s.content.append(list,s.total);
    s.back=act(s,'back','Kembali',()=>edit(s));
    s.pay=act(s,'pay','',()=>pay(s),'fs-primary');
    s.footer.append(s.back,s.pay);
    bill(s);
    s.back.focus({preventScroll:true});
  }
  function bill(s){
    const due=s.bill.filter(l=>!l.paid).reduce((n,l)=>n+l.price,0);
    s.balance.textContent='Tunai '+money(s.cash);
    s.total.textContent=due>s.cash?'Uang tunai tidak cukup.':'Total '+money(due)+' · Sisa '+money(s.cash-due);
    s.pay.disabled=!due||due>s.cash;
    s.pay.textContent=(s.failed?'Coba lagi · ':'Bayar · ')+money(due);
  }
  // Pay line by line like transact(): a lost reply retries the same request with
  // the same nonce, and the first refusal stops the rest while paid lines stay paid.
  async function pay(s){
    if(!live(s)||s.paying||s.page!=='review')return;
    const due=s.bill.filter(l=>!l.paid);
    if(!due.length||due.reduce((n,l)=>n+l.price,0)>s.cash)return;
    s.paying=busy=true;s.back.disabled=s.pay.disabled=true;
    s.pay.textContent='Memproses…';report(s);
    let problem='',fresh=false;
    try{
      for(const line of due){
        const key=JSON.stringify(line.body);
        if(!s.nonces.has(key))s.nonces.set(key,transactionID());
        try{
          const receipt=await api({...line.body,nonce:s.nonces.get(key)});
          if(receipt?.ok!==true)throw Error('Pembayaran belum terkonfirmasi. Coba lagi untuk memeriksa transaksi yang sama.');
        }catch(e){problem=e.message||String(e);break;}
        if(!live(s))return;
        line.paid=true;s.cash=Math.max(0,s.cash-line.price);
        line.status.textContent='Lunas';line.status.className='fc-paid';
      }
      if(!live(s))return;
      // Load the bought pieces into the native loadout before the preview closes.
      try{await refresh();fresh=!!state;}catch{}
      if(!live(s))return;
      if(fresh){
        rebase(s,state);
        // A line whose reply was lost may still have been bought: the refreshed wear shows it.
        for(const line of s.bill)if(!line.paid&&!changed(s,line.body.part)){
          line.paid=true;line.status.textContent='Lunas';line.status.className='fc-paid';
        }
      }
      if(problem){
        // Keep the preview: a retry must still match it.
        s.failed=true;report(s,problem);s.back.disabled=false;bill(s);
        return;
      }
      await api({action:'stopPreview'}).catch(()=>{});
      if(!live(s))return;
      const spent=s.bill.reduce((n,l)=>n+l.price,0);
      screen(s,'done','Pakaian tersimpan');
      s.content.append(tag('p','fs-explain',fresh?'Pembayaran tunai '+money(spent)+' berhasil. Terima kasih sudah berbelanja.':
        'Pembayaran berhasil. Muat ulang untuk melihat pakaian barumu.'));
      s.footer.append(act(s,'again','Belanja lagi',()=>openView(place)),act(s,'done','Selesai',()=>leave(s),'fs-primary'));
    }finally{if(live(s))s.paying=busy=false;}
  }
  function sync(data){
    const s=session;
    if(!s||!live(s)||s.closing||s.paying||s.page==='done'||s.page==='error')return;
    if(data.shop!=='clothes'||data.waitingForShop||data.id!==s.id||data.owner!==s.owner||
        signature(data)!==s.sig||!currency(data.cash)){
      failure(s,'Data pakaian berubah. Muat ulang sebelum melanjutkan.');return;
    }
    s.cash=data.cash;
    if(s.page==='review')bill(s);
    else update(s);
  }
  function open(data){
    dispose();
    const root=tag('div','fs-stage');root.id='fi-clothes';
    root.setAttribute('role','dialog');root.setAttribute('aria-label','Toko pakaian');root.setAttribute('aria-modal','true');
    document.body.append(root);
    // wearPrices tells that the server stores colour and sleeves and sells every part.
    const full=!!data.wearPrices&&typeof data.wearPrices==='object';
    const s=session={root,id:data.id,owner:data.owner,place:data.place,epoch,full,prices:data.wearPrices,
      caps:Array.isArray(data.caps)?data.caps:[],counts:new Map(),nonces:new Map(),angle:0,cat:0};
    s.parts=catalogue.filter(([p,i])=>cap(s,i)&&(full?currency(s.prices[p])&&s.prices[p]>0:classic.includes(p)));
    if(!currency(data.cash)||!s.parts.length)return failure(s,'Pilihan pakaian belum tersedia. Muat ulang untuk mencoba lagi.');
    rebase(s,data);
    s.sel=Object.fromEntries(catalogue.map(([p])=>[p,{...s.base[p]}]));s.arms=s.baseArms;
    s.focus=s.parts[0][4];
    return edit(s);
  }
  document.addEventListener('keydown',e=>{
    const s=session;
    if(!s||!live(s)||e.key!=='Escape')return;
    e.preventDefault();
    if(s.paying||s.closing)return;
    if(s.page==='review')edit(s);
    else leave(s);
  });
  window.FIClothes=Object.freeze({open,dispose,sync,isOpen:()=>!!session});
})();
