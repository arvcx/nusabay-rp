// NusaBay customizable speedometer + fuel widget hook.
// Native HUD calls FiveIndCustomSpeedo.update(riding, data) from SetSpeedo().
(function(){
  'use strict';
  let root, speedEl, unitEl, barEl, fuelEl, fuelFill, fuelText, litersText, fuelSvg, metaEl;
  let last={riding:false,speed:-1,maxspeed:-1,fuel:null,engine:null,lights:null,key:null,damage:null};
  function ensure(){
    if(root && root.isConnected) return root;
    root=document.createElement('section');
    root.className='fiveind-speedo';
    root.setAttribute('aria-label','Speedometer');
    root.hidden=true;
    root.innerHTML=`
      <div class="fiveind-speedo__top"><span class="fiveind-speedo__kmh">000</span><span class="fiveind-speedo__unit">KMH</span></div>
      <div class="fiveind-speedo__bar" aria-hidden="true"></div>
      <div class="fiveind-speedo__fuel">
        <svg class="fiveind-speedo__fuel-icon" viewBox="0 0 24 24"><path d="M2 21h12M4 21V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v16M4 10h8M12 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9l-4-4M17 6v3a2 2 0 0 0 2 2h1"/></svg>
        <div class="fiveind-speedo__fuel-track"><div class="fiveind-speedo__fuel-fill"></div></div>
        <span class="fiveind-speedo__fuel-text">—</span>
        <span class="fiveind-speedo__liters"></span>
      </div>
      <div class="fiveind-speedo__meta"><span class="fiveind-speedo__engine">ENGINE</span><span class="fiveind-speedo__lock">LOCK</span><span class="fiveind-speedo__light">LIGHTS</span><span class="fiveind-speedo__dmg">DMG</span></div>`;
    (document.body || document.documentElement).append(root);
    speedEl=root.querySelector('.fiveind-speedo__kmh');
    unitEl=root.querySelector('.fiveind-speedo__unit');
    barEl=root.querySelector('.fiveind-speedo__bar');
    for(let i=0;i<20;i++){ const b=document.createElement('i'); if(i>=15)b.className='redline'; barEl.append(b); }
    fuelEl=root.querySelector('.fiveind-speedo__fuel');
    fuelFill=root.querySelector('.fiveind-speedo__fuel-fill');
    fuelText=root.querySelector('.fiveind-speedo__fuel-text');
    litersText=root.querySelector('.fiveind-speedo__liters');
    fuelSvg=root.querySelector('.fiveind-speedo__fuel-icon');
    metaEl=root.querySelector('.fiveind-speedo__meta');
    return root;
  }
  function setFuel(fuel){
    ensure();
    const percentOnly=Number.isFinite(fuel);
    const capacity=percentOnly?100:Number(fuel && fuel.capacity);
    const amount=percentOnly?fuel:Number(fuel && fuel.litres);
    if(!Number.isFinite(capacity)||capacity<=0||!Number.isFinite(amount)){
      fuelEl.hidden=true; return;
    }
    fuelEl.hidden=false;
    const ratio=Math.max(0,Math.min(1,amount/capacity));
    const pct=Math.round(ratio*100);
    fuelFill.style.width=(ratio*100)+'%';
    fuelText.textContent=(ratio>0&&pct===0?'<1':pct)+'%';
    const electric=!!(fuel && fuel.electric);
    litersText.textContent=percentOnly?'':((amount>0&&amount<.05?'<0,1':amount.toFixed(1).replace('.',','))+(electric?' kWh':' L'));
    fuelEl.classList.toggle('low',ratio<=.15 && !electric);
    fuelEl.classList.toggle('electric',electric);
    if(electric){
      fuelSvg.innerHTML='<path d="M14 2 4 14h7l-1 8 10-12h-7z"/>';
    }else{
      fuelSvg.innerHTML='<path d="M2 21h12M4 21V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v16M4 10h8M12 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 4 0V9l-4-4M17 6v3a2 2 0 0 0 2 2h1"/>';
    }
  }
  function update(riding, data){
    data=data||{};
    ensure();
    if(!riding){ root.hidden=true; last.riding=false; return true; }
    root.hidden=false; last.riding=true;
    const speed=Math.max(0,Math.min(999,Math.round(Number(data.speed)||0)));
    const digits=String(speed).padStart(3,'0');
    if(digits!==last.speed){ speedEl.textContent=digits; last.speed=digits; }
    const max=Number(data.maxspeed||data.max)||120;
    const count=max>0?Math.max(0,Math.min(20,Math.ceil(speed/max*20))):0;
    if(count!==last.bars){
      [...barEl.children].forEach((b,i)=>b.classList.toggle('on',i<count));
      last.bars=count;
    }
    setFuel(data.fuel);
    const engine=data.engine!==undefined?!!data.engine:null;
    const key=data.key!==undefined?!!data.key:null;
    const lights=data.lights!==undefined?!!data.lights:null;
    const damage=data.damaged!==undefined?!!data.damaged:null;
    const engEl=metaEl.querySelector('.fiveind-speedo__engine');
    const lockEl=metaEl.querySelector('.fiveind-speedo__lock');
    const lightEl=metaEl.querySelector('.fiveind-speedo__light');
    const dmgEl=metaEl.querySelector('.fiveind-speedo__dmg');
    engEl.className='fiveind-speedo__engine '+(engine===null?'':engine?'ok':'warn');
    lockEl.className='fiveind-speedo__lock '+(key===null?'':key?'ok':'warn');
    lightEl.className='fiveind-speedo__light '+(lights?'on':'');
    dmgEl.className='fiveind-speedo__dmg '+(damage?'ok':'warn');
    last={riding:true,speed:digits,maxspeed:max,bars:count};
    return true;
  }
  window.FiveIndCustomSpeedo={update,version:'1.0.0'};
})();
