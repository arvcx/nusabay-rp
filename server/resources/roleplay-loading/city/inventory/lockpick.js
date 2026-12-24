'use strict';
// Only timings leave this overlay. The city verifies the attempt and decides
// whether the vehicle stays open to everyone until insurance.
(() => {
  let active;
  const pause=400, maxTaps=24;
  const prompt='Ketuk saat jarum masuk zona putih';
  const template=`
    <button type="button" class="lp-play" aria-label="Ketuk saat jarum masuk zona putih">
      <span class="lp-title"><span class="lp-mode"></span><span class="lp-plate"></span></span>
      <span class="lp-face">
        <svg viewBox="0 0 220 220" class="lp-dial" aria-hidden="true">
          <circle cx="110" cy="110" r="97" stroke="#fff" stroke-opacity=".24" stroke-width="12"/>
          <circle cx="110" cy="110" r="84" stroke="#fff" stroke-opacity=".36" stroke-width="5" stroke-dasharray="1 7.796"/>
          <circle cx="110" cy="110" r="82" stroke="#fff" stroke-opacity=".6" stroke-width="9" stroke-dasharray="1 41.935"/>
          <path class="lp-zone" d="M84.894 16.305 A97 97 0 0 1 135.106 16.305" stroke-width="16"/>
          <g transform="translate(110,104)">
            <path d="M-14 -2 V-11 a14 14 0 1 1 28 0 V-2" stroke="white" stroke-width="6"/>
            <rect x="-22" y="-5" width="44" height="33" rx="6" fill="#fff" fill-opacity=".25"/>
            <clipPath id="lp-shape"><rect x="-22" y="-5" width="44" height="33" rx="6"/></clipPath>
            <rect class="lp-fill" x="-22" y="-5" width="44" height="33" clip-path="url(#lp-shape)" fill="#fff"/>
            <rect x="-22" y="-5" width="44" height="33" rx="6" stroke="#fff" stroke-width="3"/>
            <path d="M-2 12 a5 5 0 1 1 4 0 l1 7 h-6z" fill="#171820"/>
          </g>
        </svg>
        <svg viewBox="0 0 220 220" class="lp-hand" aria-hidden="true">
          <path d="M110 3 V32" stroke="#15161b" stroke-width="7" stroke-linecap="round"/>
          <path d="M110 3 V31" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
          <path d="M110 26 l7 10 h-14z" fill="currentColor"/>
        </svg>
        <span class="lp-time"></span>
        <span class="lp-marks" aria-hidden="true"></span>
        <span class="lp-count"></span>
      </span>
      <span class="lp-tip" role="status"></span>
    </button>
    <button type="button" class="lp-cancel">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10 M13 3 3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      Batal
    </button>`;

  function cancel(){active?.stop(true);}

  function play(challenge){
    cancel();
    const {rounds,periods,duration,plate,level,mode='door'}=challenge||{};
    if(!['door','motorcycle','ignition'].includes(mode)||![1,2,3].includes(level)||rounds!==[0,7,5,4][level]||!Array.isArray(periods)||periods.length!==maxTaps||
       !Array.from(periods).every(p=>Number.isSafeInteger(p)&&p>=1800&&p<=2600)||
       duration!==45000||document.hidden)
      return Promise.resolve({taps:[],cancelled:true});

    return new Promise(resolve=>{
      const root=document.createElement('div');
      root.id='fi-lockpick';
      root.setAttribute('role','dialog');
      root.setAttribute('aria-modal','true');
      const label=mode==='motorcycle'?'Kontak motor':mode==='ignition'?'Kontak mobil':'Pintu mobil';
      root.setAttribute('aria-label','Lockpick · '+label);
      root.innerHTML=template;
      const find=name=>root.querySelector('.lp-'+name);
      const playButton=find('play'),quit=find('cancel'),tip=find('tip'),clock=find('time');
      const count=find('count'),hand=find('hand'),fill=find('fill'),marks=find('marks');
      const speed=periods.slice(),taps=[];
      const previous=document.activeElement;
      find('mode').textContent=label.toUpperCase();
      find('plate').textContent=String(plate||'');
      tip.textContent=prompt;
      for(let i=0;i<rounds;i++)marks.append(document.createElement('i'));
      document.body.classList.add('fi-picking');
      document.body.append(root);
      playButton.focus({preventScroll:true});

      let frame,deadline,finishTimer,audio,ended=false,score=0,start=0,seconds;
      const origin=performance.now();
      const now=()=>Math.floor(performance.now()-origin);
      const game=active={stop};
      const events=[];
      function listen(target,name,handler){
        target.addEventListener(name,handler,true);
        events.push([target,name,handler]);
      }
      function stop(cancelled){
        if(active!==game)return;
        active=null;
        cancelAnimationFrame(frame);
        clearTimeout(deadline);
        clearTimeout(finishTimer);
        for(const [element,name,fn] of events)element.removeEventListener(name,fn,true);
        audio?.close().catch(()=>{});
        root.remove();
        document.body.classList.remove('fi-picking');
        if(previous?.isConnected)previous.focus({preventScroll:true});
        resolve({taps,cancelled});
      }
      // Generated locally inside the gesture. Muted devices and WebViews
      // without Web Audio still use exactly the same input and feedback.
      function sound(hit){
        try{
          const Audio=window.AudioContext||window.webkitAudioContext;
          if(!Audio)return;
          if(!audio)audio=new Audio();
          if(audio.state==='suspended')audio.resume().catch(()=>{});
          const tone=audio.createOscillator(),volume=audio.createGain(),t=audio.currentTime;
          tone.type=hit?'sine':'triangle';
          tone.frequency.setValueAtTime(hit?820:185,t);
          tone.frequency.exponentialRampToValueAtTime(hit?1150:95,t+.07);
          volume.gain.setValueAtTime(.075,t);
          volume.gain.exponentialRampToValueAtTime(.001,t+.1);
          tone.connect(volume);volume.connect(audio.destination);
          tone.start(t);tone.stop(t+.11);
        }catch{}
      }
      function progress(){
        for(let i=0;i<rounds;i++)marks.children[i].className=i<score?'lp-on':'';
        fill.setAttribute('y',String(28-33*score/rounds));
        count.textContent='Lv. '+level+'  ·  '+score+' / '+rounds;
      }
      // The needle begins 20 degrees clockwise from twelve every round.
      // Compare integer phase to avoid rounding either edge of the 30° arc.
      function phase(ms){
        const period=speed[taps.length];
        const angle=((ms-start)%period)*360;
        hand.style.transform='rotate('+(20+angle/period)+'deg)';
        return angle>=325*period && angle<=355*period;
      }
      function paint(){
        if(active!==game||ended)return;
        const ms=now();
        if(ms>=duration){stop(false);return;}
        const left=Math.ceil((duration-ms)/1000);
        if(left!==seconds){
          seconds=left;
          clock.textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0');
          clock.className='lp-time'+(left<=10?' lp-urgent':'');
        }
        if(ms>=start){
          if(root.dataset.feedback){
            delete root.dataset.feedback;
            tip.textContent=prompt;
          }
          phase(ms);
        }
        frame=requestAnimationFrame(paint);
      }
      function tap(){
        const ms=now();
        if(active!==game||ended||ms<start)return;
        if(ms>=duration){stop(false);return;}
        const hit=phase(ms);
        taps.push(ms);
        ended=(!hit&&score===0)||taps.length===maxTaps;
        score=Math.max(0,score+(hit?1:-1));
        ended=ended||score===rounds;
        start=ms+pause;
        progress();
        root.dataset.feedback=hit?'hit':'miss';
        tip.textContent=hit?'Tepat!':'Meleset';
        sound(hit);
        if(ended){
          clearTimeout(deadline);
          cancelAnimationFrame(frame);
          finishTimer=setTimeout(()=>stop(false),220);
        }
      }
      function consume(e){e.preventDefault();e.stopImmediatePropagation();}
      function press(e){
        consume(e);
        if(e.isPrimary===false||e.button>0)return;
        if(quit.contains(e.target))cancel();
        else tap();
      }
      function key(e){
        consume(e);
        if(e.repeat)return;
        if(e.key==='Escape'||e.key==='Backspace')cancel();
        else if(e.key==='Tab')(document.activeElement===playButton?quit:playButton).focus();
        else if(e.key===' '||e.code==='Space'||e.key==='Enter'){
          if(document.activeElement===quit)cancel();
          else tap();
        }
      }
      listen(window,'pointerdown',press);
      listen(window,'pointerup',consume);
      listen(window,'click',e=>e.detail===0?press(e):consume(e));
      listen(window,'keydown',key);
      listen(window,'keyup',consume);
      listen(window,'contextmenu',consume);
      listen(document,'visibilitychange',()=>{if(document.hidden)cancel();});
      listen(window,'pagehide',cancel);
      progress();
      deadline=setTimeout(()=>stop(false),duration);
      paint();
    });
  }

  window.FILockpick=Object.freeze({play,cancel});
})();
