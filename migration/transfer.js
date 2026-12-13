/* Official MRT Spotter browser-origin transfer, v2 (compatible collections merge). No remote requests. */
(function(){
'use strict';
const OLD='https://dannyiswandyy.github.io', NEXT='https://sgmrtspotter.github.io';
const OLD_PATH='/Mrt-app/migration/', NEXT_PATH='/migration/';
const PERSONAL=['mrt.spots','mrt.spots.legacyUnrenderable.v1','mrt.backup.archivedProgress.v1','mrt.badges.alerted.v1','mrt.badges.notifications.v2','mrt.collector.rank.v2','mrt.phm.reward.v1','mrt.fleetDex.alerted','mrt.fleetDex.watchStation','mrt.fleetDex.watchTRN','mrt.companion.watch','mrt.companion.photos','mrt.trip.saved.v1','mrt.tripReminders.v1','mrt.opsPreview.goals','mrt.opsPreview.archive','mrt.spot.integrity.clock.v1'];
const PREF=['mrt.favs','mrt.theme','mrt.auto','mrt.m3d','mrt.trainView','mrt.wxAnim','camAngle','camSound','mrt.public.railTheme.v1','mrt.map3.preferences.v1','mrt.opsPreview.settings','mrt.map.immersive.v1','mrt.quickstart.completed.v1','mrt.quickstart.step.v1','mrt.quickstart.tipMode.v2','mrt.quickstart.tips.v1'];
const ALLOWED=new Set([...PERSONAL,...PREF]), PREFS=new Set(PREF), LIMIT=4*1024*1024;
function parse(k,v){
 if(typeof v!=='string')throw Error('Invalid stored value.');
 if(k==='camAngle'){if(!/^[a-z0-9_-]{1,32}$/i.test(v))throw Error('Invalid camera setting.');return v}
 if(k==='camSound'){if(!['0','1'].includes(v))throw Error('Invalid camera setting.');return v}
 const x=JSON.parse(v);
 if(k==='mrt.spots'&&(!Array.isArray(x)||x.length>10000))throw Error('Unsupported sighting collection.');
 if(k==='mrt.favs'&&(!Array.isArray(x)||x.length>500||x.some(a=>typeof a!=='string'||a.length>150)))throw Error('Unsupported favourites.');
 return x;
}
function empty(k,v){
 if(v===null)return true;
 try{const x=parse(k,v);return x===null||Array.isArray(x)&&x.length===0||x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===0}catch(_){return false}
}
function validate(data){
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).length>ALLOWED.size)throw Error('Invalid transfer.');
 let n=0;for(const [k,v] of Object.entries(data)){
  if(!ALLOWED.has(k)||typeof v!=='string')throw Error('Unexpected transfer field.');
  n+=2*(k.length+v.length);if(n>LIMIT)throw Error('Collection exceeds the safe transfer limit. Keep the old site and use its backup tools.');
  parse(k,v);
 }return data;
}
function capture(storage){
 const data=Object.create(null);
 for(const k of ALLOWED){const v=storage.getItem(k);if(v!==null)data[k]=v}
 return validate(data);
}
// Canonical equality ignores property ordering, never record fields.
function canonical(x){
 if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';
 if(x!==null&&typeof x==='object')return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
 return JSON.stringify(x);
}
function recordId(row){
 return row&&typeof row==='object'&&!Array.isArray(row)&&typeof row.id==='string'&&row.id.length?row.id:null;
}
// Keep destination records unchanged; append unseen source records.
// Never mint IDs or rewrite integrity flags. Anonymous legacy rows retain max multiplicity.
function mergeRows(oldRows,newRows){
 const result=newRows.slice(),ids=new Map(),seen=new Map(),anonymous=new Map();
 let added=0,duplicates=0,collisions=0;
 for(const row of newRows){
  const key=canonical(row),id=recordId(row);
  seen.set(key,(seen.get(key)||0)+1);
  if(id!==null){if(!ids.has(id))ids.set(id,new Set());ids.get(id).add(key)}
 }
 for(const row of oldRows){
  const key=canonical(row),id=recordId(row);
  if(id!==null){
   if(ids.has(id)){if(ids.get(id).has(key))duplicates++;else collisions++;continue}
   ids.set(id,new Set([key]));
  }else{
   const n=(anonymous.get(key)||0)+1;anonymous.set(key,n);
   if(n<=(seen.get(key)||0)){duplicates++;continue}
  }
  result.push(row);added++;
 }
 return {result,added,duplicates,collisions};
}
function plan(data,storage){
 validate(data);
 const writes=[],skipped=[],conflicts=[],retained=[];
 const stats={added:0,duplicates:0,collisions:0};
 for(const [k,v] of Object.entries(data)){
  const before=storage.getItem(k);
  if(before===v){if(k==='mrt.spots')stats.duplicates+=parse(k,v).length;continue}
  if(k==='mrt.spot.integrity.clock.v1'&&before!==null){
   try{const a=Number(parse(k,before)),b=Number(parse(k,v));if(Number.isFinite(a)&&Number.isFinite(b)){if(b>a)writes.push({k,v,before});continue}}catch(_){}
  }
  if(k==='mrt.spots'||k==='mrt.spots.legacyUnrenderable.v1'){
   try{
    const oldRows=parse(k,v),newRows=before===null?[]:parse(k,before);
    if(Array.isArray(oldRows)&&Array.isArray(newRows)){
     const m=mergeRows(oldRows,newRows);
     if(m.added){const merged=JSON.stringify(m.result);parse(k,merged);writes.push({k,v:merged,before})}
     if(k==='mrt.spots'){stats.added+=m.added;stats.duplicates+=m.duplicates;stats.collisions+=m.collisions}
     if(m.collisions)retained.push({k,reason:'different records share an ID',count:m.collisions});
     continue;
    }
   }catch(_){retained.push({k,reason:'collection could not be safely merged',count:1});continue}
  }
  if(empty(k,before)){writes.push({k,v,before});continue}
  if(PREFS.has(k)){skipped.push(k);continue}
  if(empty(k,v))continue;
  // Unknown entitlement and progress structures must not be guessed.
  retained.push({k,reason:'existing progress differs',count:1});
 }
 let bytes=0;
 for(const item of writes)bytes+=2*(item.k.length+item.v.length);
 if(bytes>LIMIT)throw Error('Merged collection exceeds the safe transfer limit. Both original collections are unchanged.');
 return {writes,skipped,conflicts,retained,stats};
}
function apply(p,storage){
 if(p.conflicts.length)throw Error('Existing collection conflict. Nothing was copied.');
 for(const item of p.writes)if(storage.getItem(item.k)!==item.before)throw Error('Storage changed. Close other tabs and restart the transfer.');
 const done=[];
 try{for(const item of p.writes){storage.setItem(item.k,item.v);done.push(item);if(storage.getItem(item.k)!==item.v)throw Error('Storage verification failed.');}}
 catch(e){for(const item of done.reverse()){try{if(item.before===null)storage.removeItem(item.k);else storage.setItem(item.k,item.before)}catch(_){}}throw Error('Copy failed. Your old collection is unchanged; check the new website before retrying.')}
 return done.length;
}
if(typeof module==='object'&&module.exports){module.exports={capture,validate,plan,apply,mergeRows};return}
const $=id=>document.getElementById(id),say=t=>{$('status').textContent=t};
const role=location.origin===OLD&&[OLD_PATH,OLD_PATH+'index.html'].includes(location.pathname)?'old':location.origin===NEXT&&[NEXT_PATH,NEXT_PATH+'index.html'].includes(location.pathname)?'new':'unknown';
let target=null,nonce='',received=null,prepared=null,source=null,locked=false;
const validNonce=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const send=(w,origin,type,extra={})=>w.postMessage({protocol:'mrt-origin-transfer-v1',type,nonce,...extra},origin);
function message(e){
 const m=e.data;if(!m||m.protocol!=='mrt-origin-transfer-v1'||m.nonce!==nonce||!validNonce(nonce))return;
 if(role==='old'&&e.origin===NEXT&&e.source===target){
  if(m.type==='ready'&&!locked){locked=true;try{const data=capture(localStorage);send(target,NEXT,'collection',{data});say('Collection sent to the new transfer tab. Review and confirm there.')}catch(err){say(err.message);$('start').disabled=false;locked=false}}
  if(m.type==='done'&&locked){say('Transfer completed on the new website. Check the result there for any fields kept only on the old site. Your original data is still here.');$('start').disabled=false;locked=false}
 }
 if(role==='new'&&e.origin===OLD&&e.source===source&&m.type==='collection'&&!received){
  try{received=validate(m.data);const p=prepared=plan(received,localStorage);
   const kept=p.retained.map(x=>x.k+' ('+x.reason+(x.count>1?', '+x.count:'')+')');
   say('Ready to merge: '+p.stats.added+' additional sighting records, '+p.stats.duplicates+' matching records already present. '+p.writes.length+' fields will be saved. Existing new-site sightings stay unchanged. '+(p.skipped.length?'Existing preferences kept: '+p.skipped.length+'. ':'')+(kept.length?'Some old data cannot be merged safely and remains on the original website: '+kept.join('; ')+'. ':'')+'Original timestamps and record integrity are preserved.');$('confirm').hidden=false;
  }catch(err){received=null;prepared=null;say('Unable to prepare transfer: '+err.message)}
 }
}
window.addEventListener('message',message);
if(role==='old'){
 $('intro').textContent='Move your saved sightings and supported collection settings from the original website to the new official address.';
 $('home').href=OLD+'/Mrt-app/';$('start').hidden=false;say('Choose Copy to new website to start.');
 $('start').onclick=()=>{try{capture(localStorage);nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');locked=false;target=window.open(NEXT+NEXT_PATH+'#'+nonce,'_blank');if(!target){say('The browser blocked the transfer tab. Allow pop-ups and try again.');return}$('start').disabled=true;say('New transfer tab opened. If it does not respond, keep this page open and try again.');setTimeout(()=>{$('start').disabled=false},20000)}catch(err){say(err.message)}};
}else if(role==='new'){
 $('intro').textContent='Receive your original website collection on this device.';
 $('home').href=NEXT+'/';nonce=location.hash.slice(1);source=window.opener;
 if(!validNonce(nonce)||!source){say('Start the transfer from the original website.');const a=document.createElement('a');a.href=OLD+OLD_PATH;a.textContent='Open original transfer page';document.querySelector('main').append(a)}
 else{say('Waiting for the original website…');send(source,OLD,'ready');}
 $('confirm').onclick=()=>{if(!received||!prepared)return;try{const p=prepared;const current=plan(received,localStorage);if(JSON.stringify(current)!==JSON.stringify(p))throw Error('Collection changed since review. Restart the transfer.');const count=apply(p,localStorage);$('confirm').hidden=true;received=null;prepared=null;say('Transfer complete: '+p.stats.added+' sighting records added, '+count+' fields saved. '+(p.retained.length?'Some conflicting old data remains only on the original site: '+p.retained.map(x=>x.k+' ('+x.reason+')').join('; ')+'. ':'')+'Open MRT Spotter to verify your history. The old site remains unchanged.');send(source,OLD,'done');try{history.replaceState(null,'',NEXT_PATH)}catch(_){}}catch(err){say(err.message);$('confirm').hidden=true}};
}else{say('This transfer page is only supported at the two official MRT Spotter website addresses.')}
})();
