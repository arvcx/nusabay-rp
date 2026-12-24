'use strict';
// Face indices mirror creator_ios.mm. The final native neck control is not
// part of the clinic, nor are identity, hair, outfits or any other attributes.
(() => {
  const labels=[
    'Lebar hidung','Tinggi ujung hidung','Panjang hidung','Lengkung hidung','Sudut ujung hidung','Arah hidung',
    'Tinggi alis','Kedalaman alis','Tinggi tulang pipi','Lebar tulang pipi','Lebar pipi','Bukaan mata',
    'Ketebalan bibir','Lebar rahang','Kedalaman rahang','Tinggi dagu','Kedalaman dagu','Lebar dagu','Lekuk dagu'
  ];
  const groups=[['Hidung',[0,1,2,3,4,5]],['Alis & mata',[6,7,11]],['Pipi',[8,9,10]],
    ['Bibir',[12]],['Rahang',[13,14]],['Dagu',[15,16,17,18]]];
  const price=500;
  const valid=a=>Array.isArray(a)&&a.length===labels.length&&Array.from(a).every(x=>Number.isFinite(x)&&Math.abs(x)<=1);
  const same=(a,b)=>valid(a)&&valid(b)&&a.every((x,i)=>Math.abs(x-b[i])<=1e-6);
  const currency=n=>Number.isSafeInteger(n)&&n>=0;
  const percent=n=>{const v=Math.round(n*100);return (v>0?'+':'')+v+'%';};
  let session;
  const live=s=>session===s&&active&&s.epoch===epoch;
  const editing=s=>live(s)&&s.page==='edit'&&!s.closing;
  const changed=s=>!same(s.base,s.face);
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
  function dispose(){
    if(!session)return;
    session.root.remove();session=null;
  }
  async function leave(s){
    if(!live(s)||s.paying||s.closing)return;
    s.closing=true;
    // Native close discards the preview and restores the saved face and camera.
    try{await api({action:'close'});}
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
    const name=tag('h2','fs-title',title);
    s.balance=tag('span','fs-balance',currency(s.cash)?'Tunai '+money(s.cash):'');
    head.append(name,s.balance);
    s.notice=tag('output','fs-notice');
    s.notice.setAttribute('role','status');s.notice.hidden=true;
    s.content=tag('div','fs-content');
    s.footer=tag('footer','fs-footer');
    panel.append(head,s.content,s.notice,s.footer);
    s.root.append(panel);
  }
  function failure(s,text){
    screen(s,'error','Operasi wajah');
    s.content.append(tag('p','fs-explain',text));
    s.footer.append(act(s,'cancel','Tutup',()=>leave(s)),act(s,'reload','Muat ulang',()=>openView('surgery1'),'fs-primary'));
  }
  function ready(s){return !s.before&&s.previewed&&!s.pending&&changed(s)&&s.cash>=price;}
  function update(s){
    if(!editing(s))return;
    s.balance.textContent='Tunai '+money(s.cash);
    s.review.disabled=!ready(s);
    s.review.hidden=!s.retry.hidden;
    s.review.textContent=(s.cash<price?'Tunai kurang':'Tinjau')+' · '+money(price);
    s.reset.disabled=!changed(s);
    s.beforeBtn.setAttribute('aria-pressed',String(s.before));
    s.afterBtn.setAttribute('aria-pressed',String(!s.before));
    for(const [angle,b] of s.angles)b.setAttribute('aria-pressed',String(angle===s.angle));
    for(const [i,{slider,number}] of s.sliders){
      const x=s.before?s.base[i]:s.face[i];
      slider.disabled=s.before;
      slider.value=String(x);
      slider.style.setProperty('--amount',((x+1)*50)+'%');
      number.textContent=percent(x);
      slider.setAttribute('aria-valuetext',number.textContent);
    }
  }
  // Send one local preview at a time. A slider drag replaces the queued frame,
  // so a late reply can neither restore an old angle nor enable payment early.
  async function queue(s){
    if(!editing(s))return;
    s.next={action:'previewFace',face:(s.before?s.base:s.face).slice(),angle:s.angle};
    s.previewed=false;s.retry.hidden=true;report(s);
    if(s.pending){update(s);return;}
    s.pending=true;update(s);
    try{
      while(editing(s)&&s.next){
        const frame=s.next;s.next=null;
        try{
          const result=await api(frame);
          if(result?.ok===false)throw Error('Pratinjau belum tersedia.');
          if(editing(s)&&!s.next)s.previewed=true;
        }catch(e){
          if(editing(s)&&!s.next){
            report(s,e.message||String(e));s.retry.hidden=false;
          }
        }
      }
    }finally{s.pending=false;update(s);}
  }
  function group(s,which){
    s.group=which;s.sliders=new Map();
    s.tabs.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===which)));
    s.list.replaceChildren();s.list.scrollTop=0;
    for(const i of groups[which][1]){
      const row=tag('label','fs-row'),number=tag('span','fs-value');
      const slider=tag('input','fs-slider');
      slider.type='range';slider.min='-1';slider.max='1';slider.step='0.01';
      slider.dataset.feature=String(i);slider.setAttribute('aria-label',labels[i]);
      slider.oninput=()=>{
        if(!editing(s)||s.before||s.sliders.get(i)?.slider!==slider)return;
        const x=Number(slider.value);
        if(!Number.isFinite(x)||Math.abs(x)>1){update(s);return;}
        s.face[i]=x;
        return queue(s);
      };
      row.append(tag('span','fs-label',labels[i]),number,slider);
      s.sliders.set(i,{slider,number});s.list.append(row);
    }
    update(s);
  }
  function edit(s){
    screen(s,'edit','Operasi wajah');
    const tabs=tag('nav','fs-tabs');tabs.setAttribute('aria-label','Bagian wajah');
    s.tabs=groups.map(([title],i)=>act(s,'group'+i,title,()=>group(s,i)));
    tabs.append(...s.tabs);
    s.list=tag('div','fs-list');s.content.append(tabs,s.list);
    const tools=tag('div','fs-tools');
    function compare(before){s.before=before;return queue(s);}
    s.beforeBtn=act(s,'original','Sebelum',()=>compare(true));
    s.afterBtn=act(s,'modified','Sesudah',()=>compare(false));
    const phases=tag('div','fs-switch');phases.append(s.beforeBtn,s.afterBtn);
    const camera=tag('div','fs-switch');
    camera.setAttribute('aria-label','Sudut kamera');
    s.angles=new Map();
    for(const [angle,id,title] of [[-45,'left','Kiri'],[0,'center','Depan'],[45,'right','Kanan']]){
      const b=act(s,id,title,()=>{s.angle=angle;return queue(s);});
      s.angles.set(angle,b);camera.append(b);
    }
    tools.append(phases,camera);s.root.append(tools);
    s.reset=act(s,'reset','Reset',()=>{s.face=s.base.slice();s.before=false;return queue(s);});
    s.reset.setAttribute('aria-label','Kembalikan seluruh wajah ke bentuk awal');
    s.review=act(s,'review','Tinjau',()=>{if(ready(s))review(s);},'fs-primary');
    s.retry=act(s,'retry','Coba lagi',()=>queue(s),'fs-primary');
    s.footer.append(act(s,'cancel','Batal',()=>leave(s)),s.reset,s.review,s.retry);
    s.retry.hidden=true;
    group(s,s.group);
    return queue(s);
  }
  function review(s){
    screen(s,'review','Konfirmasi operasi');
    const changes=tag('div','fs-summary');
    s.face.forEach((x,i)=>{
      if(Math.abs(x-s.base[i])<=1e-6)return;
      const row=tag('p','fs-change');
      row.append(tag('span','',labels[i]),tag('strong','',percent(s.base[i])+' → '+percent(x)));
      changes.append(row);
    });
    s.total=tag('p','fs-total','Bayar tunai '+money(price)+' · Sisa '+money(s.cash-price));
    s.content.append(changes,s.total);
    s.back=act(s,'back','Kembali',()=>edit(s));
    s.pay=act(s,'pay','Bayar '+money(price),()=>save(s),'fs-primary');
    s.footer.append(s.back,s.pay);
    s.back.focus({preventScroll:true});
  }
  async function save(s){
    if(!live(s)||s.paying||s.page!=='review'||!ready(s))return;
    const signature=JSON.stringify(s.face);
    if(s.purchase?.signature!==signature)s.purchase={signature,nonce:transactionID()};
    s.paying=busy=true;s.back.disabled=s.pay.disabled=true;
    s.pay.textContent='Menyimpan…';report(s);
    try{
      const receipt=await api({action:'surgery',baseFace:s.base.slice(),face:s.face.slice(),nonce:s.purchase.nonce});
      if(!live(s))return;
      // The native bridge owns the clinic: it validates the face, applies it and
      // replies with a receipt when the build charges. A server-fronted build
      // replies with the full receipt shape. Anything else is a refusal.
      if(receipt?.ok===true&&valid(receipt.face)&&currency(receipt.cash)&&receipt.price===price){
        s.cash=receipt.cash;
      }else if(receipt?.ok===false){
        throw Error('Pembayaran belum terkonfirmasi. Coba lagi untuk memeriksa transaksi yang sama.');
      }else if(receipt==null){
        // Applied locally by the native applier; take the wallet from the next snapshot.
        try{await api({action:'state',gifts:1,place:'surgery1'});}catch{}
      }else{
        throw Error('Pembayaran belum terkonfirmasi. Coba lagi untuk memeriksa transaksi yang sama.');
      }
      if(!live(s))return;
      screen(s,'done','Wajah tersimpan');
      s.content.append(tag('p','fs-explain','Pembayaran tunai '+money(price)+' berhasil.'));
      s.footer.append(act(s,'done','Selesai',()=>leave(s),'fs-primary'));
    }catch(e){
      if(!live(s))return;
      report(s,e.message||String(e));
      s.pay.textContent='Coba lagi · '+money(price);
      s.back.disabled=s.pay.disabled=false;
    }finally{if(live(s))s.paying=busy=false;}
  }
  function sync(data){
    const s=session;
    if(!s||!live(s)||s.closing||s.paying||s.page==='done'||s.page==='error')return;
    if(data.shop!=='surgery'||data.waitingForShop||data.id!==s.id||data.owner!==s.owner||
        !same(data.face,s.base)||!currency(data.cash)){
      failure(s,'Data wajah berubah. Muat ulang sebelum melanjutkan.');return;
    }
    s.cash=data.cash;
    if(s.page==='review'){
      s.balance.textContent='Tunai '+money(s.cash);
      s.pay.disabled=s.cash<price;
      s.total.textContent=s.pay.disabled?'Uang tunai tidak cukup.':'Bayar tunai '+money(price)+' · Sisa '+money(s.cash-price);
    }else update(s);
  }
  function open(data){
    dispose();
    const root=tag('div','fs-stage');root.id='fi-surgery';
    root.setAttribute('role','dialog');root.setAttribute('aria-label','Operasi wajah');root.setAttribute('aria-modal','true');
    document.body.append(root);
    const s=session={root,id:data.id,owner:data.owner,epoch,cash:data.cash,group:0,angle:0,before:false};
    if(!valid(data.face)||!currency(s.cash))return failure(s,'Data wajah belum tersedia. Muat ulang untuk mencoba lagi.');
    s.base=data.face.slice();s.face=s.base.slice();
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
  window.FISurgery=Object.freeze({open,dispose,sync,isOpen:()=>!!session});
})();
