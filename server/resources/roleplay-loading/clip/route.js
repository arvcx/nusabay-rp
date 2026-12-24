// Touch port of Arbat16 shared/core.lua and shared/flight.lua. Sample without
// copying the source recording, even during a seek through 9001 samples.
(function(root){
'use strict';
const mix=(a,b,t)=>a+(b-a)*t;
const angle=(a,b,t)=>a+(((b-a+180)%360+360)%360-180)*t;
const easing={linear:t=>t,smooth:t=>t*t*(3-2*t),easeIn:t=>t**3,easeOut:t=>1-(1-t)**3,
 easeInOut:t=>t<.5?4*t**3:1-(-2*t+2)**3/2,smoother:t=>t**3*(t*(6*t-15)+10)};
function pose(f){return [f.pos.x,f.pos.y,f.pos.z,f.rot.x,f.rot.y,f.rot.z,f.fov,f.dof.focus,f.dof.enabled?f.dof.strength:0]}
function sample(scene,time){
 const frames=scene.frames;if(!frames.length)return null;
 const total=frames.reduce((sum,f)=>sum+f.duration,0);
 let t=scene.loop&&total?((time%total)+total)%total:Math.min(total,Math.max(0,time)),i=0;
 while(i+1<frames.length&&t>=frames[i].duration)t-=frames[i++].duration;
 const a=frames[i],b=frames[i+1],u=Math.min(1,t/(a.duration||.000001));
 if(a.take){
   const s=a.take.samples,at=a.take.duration*u;
   let lo=0,hi=s.length-1;
   while(lo<hi){const m=(lo+hi+1)>>1;if(s[m][0]<=at)lo=m;else hi=m-1}
   const l=s[lo],r=s[lo+1]||l,w=r===l?0:(at-l[0])/(r[0]-l[0]),out=pose(a);
   for(let j=0;j<8;j++)out[j]=(j>=3&&j<=5?angle:mix)(l[j+1],r[j+1],w);
   return out;
 }
 if(!b||a.transition==='hold')return pose(a);
 if(a.transition==='cut')return pose(b);
 const w=easing[a.easing](u),v=1-w,A=pose(a),B=pose(b),out=A.map((n,j)=>(j>=3&&j<=5?angle:mix)(n,B[j],w));
 if(a.transition==='smooth')for(let j=0;j<3;j++){
    const k='xyz'[j],x=A[j],y=B[j],p=(frames[i-1]||a).pos[k],q=(frames[i+2]||b).pos[k];
    if(a.handleOut||b.handleIn){
       const c=x+(a.handleOut?.[k]??(y-x)/3),d=y+(b.handleIn?.[k]??(x-y)/3);
       out[j]=x*v**3+3*c*w*v*v+3*d*w*w*v+y*w**3;
    }else out[j]=.5*(2*x+(-p+y)*w+(2*p-5*x+4*y-q)*w*w+(-p+3*x-3*y+q)*w**3);
 }
 return out;
}
function stabilize(value,target,dt,level,rot){
 const tau=(rot?[0,.07,.17,.35]:[0,.10,.22,.40])[level];
 return tau?mix(value,target,1-Math.exp(-dt/tau)):target;
}
const api={sample,pose,stabilize};
if(typeof module==='object')module.exports=api;else root.ClipRoute=api;
})(globalThis);
