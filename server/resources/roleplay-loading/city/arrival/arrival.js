'use strict';
const el=id=>document.getElementById(id);
const send=data=>window.webkit.messageHandlers.arrival.postMessage(data);
const fields=['first','last','height','birth'].map(el);
const register=el('register'),notice=document.querySelector('output'),keyboard=el('keyboard');
const previewActions=['edit','style','play','discard','left','right'];
let editor=null,busy=false,committed=false,focused,keyboardTimer;

function error(message,field) {
  if(field){
    field.setAttribute('aria-invalid','true');
    field.focus();
  }
  notice.textContent=message;
  clearTimeout(error.timer);error.timer=setTimeout(()=>{notice.textContent='';},4000);
}
function formState(preview) {
  register.hidden=preview;el('preview').hidden=!preview;
  document.body.classList.toggle('ready',preview);
  clearTimeout(keyboardTimer);clearTimeout(error.timer);
  keyboard.hidden=true;notice.textContent='';window.scrollTo(0,0);
  el('confirm').hidden=true;
  for(const id of previewActions)el(id).disabled=!preview;
  for(const input of [...fields,el('sex'),el('submit')])input.disabled=!!editor;
  el('submit').hidden=!!editor;el('loading').hidden=!editor;
  register.setAttribute('aria-busy',String(!!editor));
}
// The native editor owns steps 2 through 5. Its final confirmation can
// arrive before the WebKit reply. Each editor trip owns only its own reply.
function beginEditor() {
  editor={confirmed:false,replied:false};
  formState(false);
  return editor;
}
function editorReplied() {
  editor.replied=true;
  if(editor.confirmed)review();
}
function review() {
  if(!editor)return;
  editor.confirmed=true;
  if(!editor.replied)return;
  editor=null;
  formState(true);
}
function editIdentity() {
  if(!editor)return;
  editor=null;
  formState(false);
}
function modelFailed() {
  if(!editor)return;
  editIdentity();
  notice.textContent='Model karakter gagal dimuat. Ketuk panah untuk mencoba lagi.';
}
formState(false);
function formatDate(raw) {
  if(/^\d{4}-\d\d-\d\d$/.test(raw))return raw.split('-').reverse().join('/');
  const digits=raw.replace(/\D/g,'').slice(0,8);
  return [digits.slice(0,2),digits.slice(2,4),digits.slice(4)].filter(Boolean).join('/');
}
function dateForServer(raw) {
  // Also accept an ISO date pasted from a password manager.
  const iso=/^\d\d\/\d\d\/\d{4}$/.test(raw)?raw.split('/').reverse().join('-'):raw;
  if(!/^(19|20)\d\d-\d\d-\d\d$/.test(iso))return null;
  const date=new Date(iso+'T00:00:00Z');
  return date.getTime()<Date.now() && date.toISOString().slice(0,10)===iso ? iso : null;
}
function normalizeName(s) {
  return s.trim().normalize('NFC').replace(/[‘’]/g,"'").replace(/\s+/g,' ');
}
function edited(field) {
  if(field===el('birth')){
    const before=field.value,after=formatDate(before);
    if(before!==after){
      const caret=field.selectionStart;
      field.value=after;
      if(caret!==null && caret<before.length) {
        const pos=formatDate(before.slice(0,caret)).length;
        field.setSelectionRange(pos,pos);
      }
    }
  }
  field.setAttribute('aria-invalid','false');
  keyboard.hidden=true;clearTimeout(keyboardTimer);
  notice.textContent='';
}
function positionKeyboardButton() {
  // A physical keyboard also leaves the viewport unchanged. Only offer the
  // fallback on an explicit tap, never steal focus while typing.
  if(!focused || editor || register.hidden || !window.webkit?.messageHandlers?.arrival ||
     (window.visualViewport && window.visualViewport.height<window.innerHeight*.8)) {
    keyboard.hidden=true;return;
  }
  const rect=focused.getBoundingClientRect();
  keyboard.style.top=(rect.top+window.scrollY+rect.height/2-20)+'px';
  keyboard.hidden=false;
}
for(const [i,field] of fields.entries()){
  field.oninput=e=>{if(!e.isComposing)edited(field);};
  field.oncompositionend=()=>edited(field);
  field.onkeydown=e=>{
    if(e.key!=='Enter'||e.isComposing)return;
    e.preventDefault();
    if(fields[i+1])fields[i+1].focus();
    else field.blur();
  };
  field.onfocus=field.onclick=()=>{
    focused=field;
    clearTimeout(keyboardTimer);
    keyboardTimer=setTimeout(positionKeyboardButton,800);
  };
}
keyboard.onpointerdown=e=>e.preventDefault();
keyboard.onclick=async()=>{
  if(!focused || busy || editor || register.hidden)return;
  const field=focused;
  busy=true;keyboard.hidden=true;field.blur();
  try{
    const value=await send({action:'keyboard',field:field.id,value:field.value});
    if(typeof value==='string'){field.value=value;edited(field);}
  }catch(e){error(e.message||String(e));}
  finally{busy=false;}
};
function revealField() {
  keyboard.hidden=true;
  if(!focused || document.activeElement!==focused)return;
  const viewport=window.visualViewport,rect=focused.getBoundingClientRect();
  if(rect.top<viewport.offsetTop+24 || rect.bottom>viewport.offsetTop+viewport.height-12)
    focused.scrollIntoView({block:'center',inline:'nearest'});
}
window.visualViewport?.addEventListener('resize',revealField);
document.addEventListener('pointerdown',e=>{
  // A lost first responder may produce an immediate blur. Keep the manual
  // fallback available until the user taps away, types or opens the keyboard.
  if(!keyboard.contains(e.target) && !fields.includes(e.target)) {
    clearTimeout(keyboardTimer);
    keyboard.hidden=true;
  }
});
register.onsubmit=async e=>{
  e.preventDefault();
  if(editor || busy || register.hidden)return;
  const first=normalizeName(el('first').value),last=normalizeName(el('last').value);
  for(const [id,value] of [['first',first],['last',last]])
    if(!/^\p{L}+(?:[' -]\p{L}+)*$/u.test(value))return error('Isi nama depan dan belakang karakter dengan huruf.',el(id));
  const name=first+' '+last;
  if(new TextEncoder().encode(name).length>16)return error('Nama lengkap maksimal 16 byte, termasuk spasi.',el('last'));
  const height=Number(el('height').value);
  if(!/^\d{3}$/.test(el('height').value)||height<120||height>220)return error('Tinggi harus 120–220 cm.',el('height'));
  const date=dateForServer(el('birth').value);
  if(!date)return error('Periksa tanggal lahir karakter (dd/mm/yyyy).',el('birth'));
  const gender=new FormData(register).get('gender');
  if(!['m','f'].includes(gender))return error('Pilih jenis kelamin karakter.');
  const female=gender==='f';
  document.activeElement?.blur();
  const attempt=beginEditor();
  try{
    const data=await send({action:'preview',first,last,height,birth:date,female});
    if(editor!==attempt)return;
    el('citizen').textContent=name;
    el('cash').textContent='$'+Number(data.cash||0).toLocaleString('en-US');
    el('bank').textContent='$'+Number(data.bank||0).toLocaleString('en-US');
    el('birthday').textContent=formatDate(date);
    el('gender').textContent=female?'Female':'Male';
    editorReplied();
  } catch(e) {
    if(editor!==attempt)return;
    editIdentity();error(e.message||String(e));
  }
};
function canReview() {
  return !editor && !busy && !committed && !el('preview').hidden;
}
el('style').onclick=async()=>{
  if(!canReview() || !el('confirm').hidden)return;
  const attempt=beginEditor();
  try{
    await send({action:'style'});
    if(editor===attempt)editorReplied();
  }catch(e){
    if(editor!==attempt)return;
    editor=null;formState(true);error(e.message||String(e));
  }
};
for(const id of ['edit','play','left','right','clear'])el(id).onclick=async()=>{
  if(!canReview())return;
  if((id==='clear')!==(el('confirm').hidden===false))return;
  busy=true;
  try{
    await send({action:id});
    if(id==='play'){
      committed=true;
      for(const action of previewActions)el(action).disabled=true;
    }
    if(id==='clear')register.reset();
    if(id==='edit'||id==='clear')formState(false);
  }catch(e){error(e.message||String(e));}
  finally{busy=false;}
};
el('discard').onclick=()=>{
  if(!canReview() || !el('confirm').hidden)return;
  el('confirm').hidden=false;
  for(const id of previewActions)el(id).disabled=true;
  el('cancel').focus();
};
el('cancel').onclick=()=>{
  if(!canReview() || el('confirm').hidden)return;
  el('confirm').hidden=true;
  for(const id of previewActions)el(id).disabled=false;
  el('discard').focus();
};
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !el('confirm').hidden)el('cancel').click();
});
