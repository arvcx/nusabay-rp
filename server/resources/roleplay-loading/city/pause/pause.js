'use strict';
const el=id=>document.getElementById(id);
const send=action=>window.webkit.messageHandlers.pause.postMessage({action});
const money=new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const date=new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',year:'numeric'});
const time=new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const clock=d=>time.format(d).replace('.',':');
let reading=false, readingNews=false, acting=false, lastNews;
function renderNews(posts) {
    if(!Array.isArray(posts) || posts.some(p=>!p || !['admin','welcome'].includes(p.type) ||
       typeof p.text!=='string' || !Number.isSafeInteger(p.created) || p.created<0 || p.created>8640000000000)) {
        el('notice').textContent='Pengumuman belum tersambung. Mencoba lagi…';
        if(!lastNews)el('news').textContent='Kabar kota akan muncul di sini.';
        return;
    }
    el('notice').textContent='';
    const next=JSON.stringify(posts);
    if(lastNews===next)return;
    lastNews=next;
    const area=el('news'), offset=area.scrollTop;
    el('count').textContent=posts.length;
    area.textContent=posts.length?'':'Belum ada pengumuman kota.';
    for(const entry of posts) {
        const article=document.createElement('article');
        const add=(tag,text)=>{
            const child=document.createElement(tag);
            child.textContent=text;
            article.appendChild(child);
        };
        const d=new Date(entry.created*1000), welcome=entry.type==='welcome';
        add('b',welcome?'Warga baru':'Admin');
        add('small',date.format(d)+' · '+clock(d));
        add('h2',welcome?'Selamat datang, '+entry.text+'!':'Pengumuman kota');
        add('p',welcome?'Semoga betah di NusaBay. Kalau butuh bantuan, sapa warga sekitar atau gabung ke Discord kota.':entry.text);
        area.appendChild(article);
    }
    area.scrollTop=offset;
}
async function refresh() {
    if(reading || document.hidden)return;
    reading=true;
    try {
        const data=await send('state');
        el('name').textContent=data.name || 'Warga';
        el('online').textContent=(data.online??'—')+' / '+(data.maxPlayers??'—');
        el('id').textContent=data.id??'—';
        el('job').textContent=data.role || 'Warga';
        el('role').textContent=data.role || 'Warga';
        el('weather').textContent=data.weather || '—';
        for(const key of ['cash','bank'])
            el(key).textContent=Number.isFinite(data[key])?'$'+money.format(data[key]):'—';
    } catch {el('notice').textContent='Informasi warga belum tersambung.';return;}
    finally {reading=false;}
    if(readingNews || document.hidden)return;
    readingNews=true;
    try {renderNews(await send('announcements'));}
    catch {renderNews(null);}
    finally {readingNews=false;}
}
function showTime() {
    const now=new Date();
    el('clock').textContent=clock(now);
    el('date').textContent=date.format(now);
}
const actions=['resume','map','settings','disconnect','discord','tiktok'].filter(id=>!el(id).hidden);
async function select(id) {
    if(acting||!actions.includes(id))return;
    acting=true;
    try {await send(id);}
    catch {el('notice').textContent='Pilihan belum bisa dibuka. Coba lagi.';}
    finally {acting=false;}
}
for(const id of actions)el(id).addEventListener('click',()=>select(id));
let cursor='resume';
document.addEventListener('focusin',e=>{
    if(actions.includes(e.target.id)||e.target.id==='news')cursor=e.target.id;
});
document.addEventListener('keydown',e=>{
    if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter','Escape'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Escape'){select('resume');return;}
    if(e.key==='Enter'){if(!e.repeat)select(cursor);return;}
    const i=actions.indexOf(cursor);
    if(cursor==='news' && ['ArrowDown','ArrowUp'].includes(e.key)){
        el('news').scrollTop+=el('news').clientHeight*(e.key==='ArrowDown' ? .7 : -.7);
        return;
    }
    const col=i<0?2:i<4?0:1;
    if(e.key==='ArrowRight')cursor=col===0?(i<2?'discord':actions[actions.length-1]):'news';
    if(e.key==='ArrowLeft')cursor=col===2?'discord':col===1?(i===4?'map':'settings'):cursor;
    if(e.key==='ArrowUp')cursor=actions[Math.max(col===0?0:4,i-1)];
    if(e.key==='ArrowDown')cursor=actions[Math.min(col===0?3:actions.length-1,i+1)];
    el(cursor).focus({preventScroll:true});
});
showTime();
refresh();
setInterval(showTime,1000);
setInterval(refresh,10000);
document.addEventListener('visibilitychange',refresh);
