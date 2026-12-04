import React,{useEffect,useRef,useState} from 'react';
import {MusicTransport,orderedTracks,libraryOf,readMusicPreferences,LIBRARIES,clamp} from '../services/music26.js';
const DB='npcc26-private-media';
function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open(DB,1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function mediaOp(mode,action){const d=await db();return new Promise((resolve,reject)=>{const tx=d.transaction('files',mode);const r=action(tx.objectStore('files'));tx.oncomplete=()=>{d.close();resolve(r.result)};tx.onerror=()=>{d.close();reject(tx.error)};tx.onabort=()=>{d.close();reject(tx.error)};});}
const loadFiles=()=>mediaOp('readonly',s=>s.getAll());
const putFile=f=>mediaOp('readwrite',s=>s.put(f));
const removeFile=id=>mediaOp('readwrite',s=>s.delete(id));
const putFiles=files=>mediaOp('readwrite',s=>{let r;for(const f of files)r=s.put(f);return r});
export function MediaDesk({pt,onLog}){
 const tr=(en,p)=>pt?p:en;
 const [files,setFiles]=useState([]),[status,setStatus]=useState(''),[prefs,setPrefs]=useState(()=>readMusicPreferences(localStorage)),[busy,setBusy]=useState(false),[routing,setRouting]=useState(false);
 const {volume,fade,repeat,sink,sinkLabel}=prefs;
 const [transport,setTransport]=useState({id:null,mode:null,paused:true,position:0,duration:0,pending:false,transition:null,backgroundId:null});
 const {id:playing,paused,position,duration}=transport;
 const [slides,setSlides]=useState(()=>{try{return JSON.parse(localStorage.getItem('npcc26-slides')||'[]')}catch{return[]}}),[slide,setSlide]=useState(-1),[present,setPresent]=useState(false),[outputs,setOutputs]=useState([]),[pa,setPa]=useState(false);
 const player=useRef(null),filesRef=useRef(files),prefsRef=useRef(prefs),logRef=useRef(onLog),urls=useRef(new Set()),sound=useRef(null),mic=useRef(null),micAudio=useRef(null),stage=useRef(null),importLock=useRef(false),routeLock=useRef(false);
 filesRef.current=files;prefsRef.current=prefs;logRef.current=onLog;
 const tracks=orderedTracks(files),background=orderedTracks(files,'background'),effects=files.filter(f=>f.kind==='effect'),images=files.filter(f=>f.kind==='image');
 const changePrefs=change=>{const next={...prefsRef.current,...change};prefsRef.current=next;setPrefs(next);try{localStorage.setItem('npcc26-music-preferences',JSON.stringify(next))}catch{}};
 const libraryName=k=>k==='background'?tr('Background music','Música ambiente'):k==='performance'?tr('Performance music','Música das atuações'):tr('Theatre soundtrack','Banda sonora do teatro');
 const urlFor=f=>{const u=URL.createObjectURL(f.blob);urls.current.add(u);return u};
 const releaseUrl=u=>{URL.revokeObjectURL(u);urls.current.delete(u)};
 async function route(a,id=prefsRef.current.sink){if(typeof a.setSinkId==='function')await a.setSinkId(id==='default'?'':id);else if(id!=='default')throw Error('Output selection is not supported in this browser.')}
 function closePA(){mic.current?.getTracks().forEach(t=>t.stop());mic.current=null;micAudio.current?.pause();micAudio.current=null;setPa(false)}
 useEffect(()=>{
  let alive=true;
  const m=new MusicTransport({makeAudio:()=>new Audio(),makeUrl:urlFor,revokeUrl:releaseUrl,route,files:()=>filesRef.current,settings:()=>prefsRef.current,onLog:(...args)=>logRef.current(...args),onError:e=>setStatus(String(e))});
  player.current=m;
  let last=0;
  const timer=setInterval(()=>{m.tick();const now=performance.now();if(now-last>=180){last=now;setTransport(m.snapshot())}},50);
  loadFiles().then(x=>{if(alive){filesRef.current=x;setFiles(x)}}).catch(e=>{if(alive)setStatus(String(e))});
  const enumerate=()=>navigator.mediaDevices?.enumerateDevices().then(list=>{if(alive)setOutputs(list.filter(d=>d.kind==='audiooutput'&&d.deviceId))}).catch(()=>{});
  enumerate();navigator.mediaDevices?.addEventListener?.('devicechange',enumerate);
  return()=>{alive=false;clearInterval(timer);navigator.mediaDevices?.removeEventListener?.('devicechange',enumerate);m.close();player.current=null;sound.current?.pause();mic.current?.getTracks().forEach(t=>t.stop());micAudio.current?.pause();for(const u of urls.current)URL.revokeObjectURL(u);urls.current.clear()};
 },[]);
 useEffect(()=>{try{localStorage.setItem('npcc26-slides',JSON.stringify(slides))}catch(e){setStatus(String(e))}},[slides]);
 useEffect(()=>{const f=()=>{if(!document.fullscreenElement)setPresent(false)};document.addEventListener('fullscreenchange',f);return()=>document.removeEventListener('fullscreenchange',f)},[]);
 async function reloadFiles(){const list=await loadFiles();filesRef.current=list;setFiles(list)}
 async function importFiles(e,kind,library){
  const list=Array.from(e.target.files||[]);e.target.value='';if(!list.length||importLock.current)return;
  importLock.current=true;setBusy(true);
  try{
   let order=Math.max(0,...filesRef.current.map(f=>Number.isFinite(f.order)?f.order:0));
   let accepted=0,ignored=0;
   for(const blob of list){
    if(kind==='image'?(!blob.type.startsWith('image/')&&!/\.(webp|png|jpe?g|gif)$/i.test(blob.name)):(!blob.type.startsWith('audio/')&&!/\.(mp3|wav|m4a|aac|ogg|flac|opus|aiff?)$/i.test(blob.name))){ignored++;continue}
    await putFile({id:crypto.randomUUID(),kind,name:blob.name,blob,order:++order,...(kind==='music'?{library}: {})});accepted++;
   }
   await reloadFiles();setStatus(tr('Imported locally: ','Importados localmente: ')+accepted+(ignored?tr(' · Unsupported files skipped: ',' · Ficheiros incompatíveis ignorados: ')+ignored:''));
  }catch(err){await reloadFiles().catch(()=>{});setStatus(String(err))}finally{importLock.current=false;setBusy(false)}
 }
 async function moveLibrary(f,library){
  if(importLock.current)return;
  importLock.current=true;setBusy(true);
  try{const order=Math.max(0,...filesRef.current.map(x=>Number.isFinite(x.order)?x.order:0))+1;await putFile({...f,library,order});await reloadFiles()}catch(e){setStatus(String(e))}finally{importLock.current=false;setBusy(false)}
 }
 async function moveTrack(f,direction){
  if(importLock.current)return;
  const list=orderedTracks(filesRef.current,libraryOf(f)),i=list.findIndex(x=>x.id===f.id),j=i+direction;if(i<0||j<0||j>=list.length)return;
  [list[i],list[j]]=[list[j],list[i]];
  importLock.current=true;setBusy(true);
  try{await putFiles(list.map((x,index)=>({...x,order:index+1})));await reloadFiles()}catch(e){setStatus(String(e))}finally{importLock.current=false;setBusy(false)}
 }
 async function applyOutput(id,label){
  const probe=new Audio();
  try{
   await route(probe,id);
   // Do not move an active microphone or music stream onto a different speaker.
   player.current?.pause();sound.current?.pause();closePA();
   changePrefs({sink:id,sinkLabel:label||''});setStatus(tr('Output saved. Playback paused; test before the show.','Saída guardada. Reprodução em pausa; teste antes do espetáculo.'));
  }catch(e){setStatus(String(e))}
 }
 async function refreshOutputs(){
  if(routeLock.current)return;routeLock.current=true;setRouting(true);
  try{
   if(navigator.mediaDevices?.selectAudioOutput){const d=await navigator.mediaDevices.selectAudioOutput();await applyOutput(d.deviceId,d.label)}
   const list=await navigator.mediaDevices.enumerateDevices();setOutputs(list.filter(d=>d.kind==='audiooutput'&&d.deviceId));
  }catch(e){setStatus(String(e))}finally{routeLock.current=false;setRouting(false)}
 }
 async function selectSink(id){
  if(routeLock.current)return;routeLock.current=true;setRouting(true);
  try{await applyOutput(id,outputs.find(o=>o.deviceId===id)?.label)}finally{routeLock.current=false;setRouting(false)}
 }
 async function play(id,seconds=fade,mode='manual'){
  if(routeLock.current)return false;setStatus('');return player.current?.play(id,{seconds,mode});
 }
 function fadeOut(seconds=fade){player.current?.fadeOut(seconds)}
 function stop(){player.current?.stop()}
 function resume(){if(!routeLock.current){setStatus('');void player.current?.resume()}}
 async function effect(f){if(routeLock.current)return;try{sound.current?.pause();if(sound.current?.src.startsWith('blob:')){URL.revokeObjectURL(sound.current.src);urls.current.delete(sound.current.src)}const a=new Audio(urlFor(f));sound.current=a;a.volume=Math.min(.65,volume);await route(a);await a.play();onLog('sound-effect',f.name)}catch(e){setStatus(String(e))}}
 async function togglePA(){if(routeLock.current)return;if(mic.current){mic.current.getTracks().forEach(t=>t.stop());mic.current=null;micAudio.current?.pause();micAudio.current=null;setPa(false);onLog('pa','Closed');return}
  try{const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});const a=new Audio();a.srcObject=stream;a.volume=.35;mic.current=stream;micAudio.current=a;await route(a);await a.play();setPa(true);onLog('pa','Opened')}catch(e){mic.current?.getTracks().forEach(t=>t.stop());mic.current=null;micAudio.current=null;setPa(false);setStatus(String(e))}}
 function addSlide(){if(!images.length)return;setSlides(x=>[...x,{id:crypto.randomUUID(),image:images[0].id,music:'',fade:fade}])}
 const updateSlide=(id,change)=>setSlides(x=>x.map(s=>s.id===id?{...s,...change}:s));
 async function goSlide(index){if(index<0||index>=slides.length)return;const s=slides[index];setSlide(index);onLog('slide',String(index+1));if(s.music==='silence')fadeOut(s.fade);else if(s.music&&(s.music!==player.current?.snapshot().id||player.current?.snapshot().paused||player.current?.snapshot().mode==='background'))await play(s.music,s.fade,'manual')}
 async function startShow(){if(!slides.length)return;setPresent(true);const cue=goSlide(0);try{if(stage.current?.requestFullscreen)await stage.current.requestFullscreen()}catch(e){setStatus(tr('Fullscreen unavailable; using presentation overlay.','Ecrã inteiro indisponível; a usar modo apresentação.'))}await cue}
 function exitShow(){setPresent(false);if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})}
 useEffect(()=>{if(!present)return;function key(e){if(e.key==='Escape'){exitShow();return}if(['ArrowRight','ArrowDown',' '].includes(e.key)){e.preventDefault();goSlide(slide+1)}else if(['ArrowLeft','ArrowUp'].includes(e.key)){e.preventDefault();goSlide(slide-1)}}window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[present,slide,slides,tracks,sink,fade,volume]);
 async function deleteFile(f){if(!confirm(tr('Remove this local file?','Remover este ficheiro local?')))return;if(importLock.current)return;importLock.current=true;setBusy(true);try{player.current?.remove(f.id);await removeFile(f.id);setSlides(x=>x.filter(s=>s.image!==f.id).map(s=>s.music===f.id?{...s,music:''}:s));await reloadFiles()}catch(e){setStatus(String(e))}finally{importLock.current=false;setBusy(false)}}
 const img=images.find(f=>f.id===slides[slide]?.image);
 return <section className="np-panel media-desk" aria-label={tr('Show control','Controlo do espetáculo')}>
  <div className="np-heading"><div><span className="np-kicker">{tr('Public audio · local files','Áudio público · ficheiros locais')}</span><h2>{tr('Music & stage','Música e palco')}</h2></div><span className="np-chip">{pa?'PA LIVE':tr('Control desk','Mesa de controlo')}</span></div>
  <div className="np-note">{tr('Use music you own or may legally use. Files stay in this browser. Test speaker output before the show.','Use música que possui ou tem autorização para usar. Os ficheiros ficam neste navegador. Teste a coluna antes do espetáculo.')}</div>
  <div className="np-row"><label>{tr('Speaker output','Saída da coluna')}<select disabled={routing} value={sink} onChange={e=>selectSink(e.target.value)}><option value="default">{tr('System default (private until configured)','Predefinição do sistema (privada até configurar)')}</option>{sink!=='default'&&!outputs.some(o=>o.deviceId===sink)&&<option value={sink}>{sinkLabel||tr('Saved output','Saída guardada')} — {tr('reconnect / refresh','voltar a ligar / atualizar')}</option>}{outputs.filter(o=>o.deviceId!=='default').map(o=><option key={o.deviceId} value={o.deviceId}>{o.label||o.deviceId.slice(0,8)}</option>)}</select></label><button disabled={routing} onClick={refreshOutputs}>{tr('Choose / refresh output','Escolher / atualizar saída')}</button></div>
  <div className="np-music-now">
   <span className="np-kicker">{tr('Now playing','Em reprodução')} · {transport.pending?tr('Loading','A carregar'):transport.transition?tr('Transition','Transição'):paused?tr('Paused / idle','Em pausa / inativo'):tr('Playing','A tocar')}</span>
   <strong>{tracks.find(f=>f.id===playing)?.name||tr('No music selected','Sem música selecionada')}</strong>
   <small>{transport.mode==='background'?tr('Continuous background playlist','Lista de música ambiente contínua'):tr('Manual cue','Faixa manual')}</small>
   <label>{tr('Position','Posição')} {Math.floor(position/60)}:{String(Math.floor(position%60)).padStart(2,'0')} / {Math.floor(duration/60)}:{String(Math.floor(duration%60)).padStart(2,'0')}<input aria-label={tr('Playback position','Posição')} type="range" min="0" max={duration||1} step=".1" disabled={!duration} value={Math.min(position,duration||1)} onChange={e=>{player.current?.seek(+e.target.value);setTransport(player.current.snapshot())}}/></label>
   <div className="np-row"><button disabled={!playing||routing} onClick={paused?resume:()=>player.current?.pause()}>{paused?tr('Resume / fade in','Retomar / transição'):tr('Pause','Pausa')}</button><button disabled={!playing&&!transport.pending} onClick={()=>fadeOut()}>{tr('Fade out to silence','Desvanecer até silêncio')}</button><button disabled={!playing&&!transport.pending} onClick={stop}>{tr('Stop','Parar')}</button></div>
   <div className="np-row"><label>{tr('Volume','Volume')} {Math.round(volume*100)}%<input type="range" min="0" max="1" step=".01" value={volume} onChange={e=>changePrefs({volume:+e.target.value})}/></label><label>{tr('Crossfade / fade (seconds)','Transição (segundos)')}<input type="number" min="0" max="12" value={fade} onChange={e=>changePrefs({fade:clamp(e.target.value,0,12,2)})}/></label></div>
  </div>
  {LIBRARIES.map(library=>{
   const list=orderedTracks(files,library);
   return <div key={library} className="np-music-library">
    <div className="np-subhead">{libraryName(library)} <span className="np-chip">{list.length} {tr('tracks','faixas')}</span></div>
    <label className="np-upload">{tr('Import files into this library','Importar ficheiros para esta biblioteca')}<input disabled={busy} type="file" accept="audio/*,.m4a,.mp3,.wav,.aac,.flac,.ogg" multiple onChange={e=>importFiles(e,'music',library)}/></label>
    {library==='background'?<>
     <p className="np-muted">{tr('Plays in the listed order and crossfades automatically. A single file can loop too. Performance and theatre cues interrupt the playlist; resume it when ready.','Reproduz por ordem e faz transições automáticas. Um só ficheiro também pode repetir. As atuações e o teatro interrompem a lista; retome-a quando estiver pronto.')}</p>
     <label className="np-inline"><input type="checkbox" checked={repeat} onChange={e=>changePrefs({repeat:e.target.checked})}/>{tr('Repeat all — crossfade back to first track','Repetir tudo — transição para a primeira faixa')}</label>
     <div className="np-row"><button className="np-gold" disabled={!background.length||routing} onClick={()=>player.current?.startBackground(false)}>{tr('Start background','Iniciar ambiente')}</button><button disabled={!background.length||!transport.backgroundId||routing} onClick={()=>player.current?.startBackground(true)}>{tr('Resume background','Retomar ambiente')}</button><button disabled={!background.length||routing} onClick={()=>player.current?.advance(-1)}>{tr('Previous','Anterior')}</button><button disabled={!background.length||routing} onClick={()=>player.current?.advance(1)}>{tr('Next','Seguinte')}</button></div>
    </>:<p className="np-muted">{tr('Manual playback only. Does not loop or automatically advance.','Reprodução manual. Não repete nem avança automaticamente.')}</p>}
    {!list.length&&<p className="np-muted">{tr('No files yet.','Sem ficheiros.')}</p>}
    {list.map((f,i)=><div className={'np-track '+(f.id===playing?'np-track-active':'')} key={f.id}>
     <div className="np-track-title"><small>{i+1}.</small><strong>{f.name}</strong>{f.id===playing&&<span className="np-chip">{tr('Selected','Selecionada')}</span>}</div>
     <div className="np-row"><button disabled={routing} onClick={()=>play(f.id,fade,library==='background'?'background':'manual')}>{tr('Play / crossfade','Tocar / transição')}</button><button disabled={busy||i===0} aria-label={tr('Move track up','Subir faixa')} onClick={()=>moveTrack(f,-1)}>↑</button><button disabled={busy||i===list.length-1} aria-label={tr('Move track down','Descer faixa')} onClick={()=>moveTrack(f,1)}>↓</button><button disabled={busy} aria-label={tr('Remove file','Remover ficheiro')} onClick={()=>deleteFile(f)}>×</button></div>
     <label>{tr('Move to library','Mover para biblioteca')}<select disabled={busy} value={library} onChange={e=>moveLibrary(f,e.target.value)}>{LIBRARIES.map(k=><option key={k} value={k}>{libraryName(k)}</option>)}</select></label>
    </div>)}
   </div>
  })}
  <button className={pa?'np-danger':'np-secondary'} disabled={routing} onClick={togglePA}>{pa?tr('Stop public microphone','Desligar microfone público'):tr('Open public microphone','Ligar microfone público')}</button>
  <p className="np-muted">{tr('Public microphone is live on the selected speaker; keep it away from that speaker to avoid feedback.','O microfone público toca na coluna selecionada; mantenha-o afastado da coluna para evitar realimentação.')}</p>
  <div className="np-subhead">{tr('Soundboard','Efeitos sonoros')}</div>
  <label className="np-upload">{tr('Import recorded sound effects','Importar efeitos gravados')}<input disabled={busy} type="file" multiple accept="audio/*" onChange={e=>importFiles(e,'effect')}/></label>
  <p className="np-muted"><a href="https://freesound.org/people/BrianJamesLong/sounds/330415/" target="_blank" rel="noreferrer">CC0 · The Bells of Santa Claus — BrianJamesLong</a> · <a href="https://freesound.org/people/Sadiquecat/sounds/791477/" target="_blank" rel="noreferrer">CC0 · Bell 03 OS — Sadiquecat</a></p>
  {effects.map(f=><div className="np-file" key={f.id}><span>{f.name}</span><button disabled={routing} onClick={()=>effect(f)}>{tr('Cue','Tocar')}</button><button aria-label={tr('Remove effect','Remover efeito')} onClick={()=>deleteFile(f)}>×</button></div>)}
  <button onClick={()=>sound.current?.pause()}>{tr('Stop effects','Parar efeitos')}</button>
  <div className="np-subhead">{tr('Theatre slides','Diapositivos do teatro')}</div>
  <label className="np-upload">{tr('Import images','Importar imagens')}<input disabled={busy} type="file" accept="image/*" multiple onChange={e=>importFiles(e,'image')}/></label>
  {slides.map((s,i)=><div className="np-slide-row" key={s.id}><strong>{i+1}</strong><label>{tr('Image','Imagem')}<select value={s.image} onChange={e=>updateSlide(s.id,{image:e.target.value})}>{images.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>{tr('Music cue','Música')}<select value={s.music} onChange={e=>updateSlide(s.id,{music:e.target.value})}><option value="">{tr('Keep current','Manter atual')}</option><option value="silence">{tr('Fade to silence','Desvanecer até silêncio')}</option>{tracks.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>{tr('Fade (s)','Transição (s)')}<input type="number" min="0" max="12" value={s.fade} onChange={e=>updateSlide(s.id,{fade:Math.max(0,Math.min(12,+e.target.value))})}/></label><button aria-label={tr('Move slide up','Subir diapositivo')} disabled={i===0} onClick={()=>setSlides(x=>{const y=[...x];[y[i-1],y[i]]=[y[i],y[i-1]];return y})}>↑</button><button aria-label={tr('Remove slide','Remover diapositivo')} onClick={()=>setSlides(x=>x.filter(z=>z.id!==s.id))}>×</button></div>)}
  <div className="np-row"><button disabled={!images.length} onClick={addSlide}>{tr('Add slide','Adicionar diapositivo')}</button><button className="np-gold" disabled={!slides.length} onClick={startShow}>{tr('Start presentation','Iniciar apresentação')}</button></div>
  <p className="np-muted">{tr('Arrow keys change slides and linked music; Escape exits. Test wireless mirroring and silence private notifications before sharing your whole screen.','As setas mudam o diapositivo e a música associada; Escape sai. Teste a projeção sem fios e silencie notificações privadas antes de partilhar o ecrã inteiro.')}</p>
  <div ref={stage} className={'np-stage '+(present?'np-stage-open':'np-stage-closed')} aria-hidden={!present}>{present&&<><StageImage file={img}/><div className="np-stage-tools"><button onClick={()=>goSlide(slide-1)} disabled={slide<=0}>‹</button><span>{slide+1} / {slides.length}</span><button onClick={()=>goSlide(slide+1)} disabled={slide>=slides.length-1}>›</button><button onClick={exitShow}>{tr('Exit','Sair')}</button></div></>}</div>
  <p className="np-status" role="status">{status}</p>
 </section>
}
function StageImage({file}){const [src,setSrc]=useState('');useEffect(()=>{if(!file){setSrc('');return}const u=URL.createObjectURL(file.blob);setSrc(u);return()=>URL.revokeObjectURL(u)},[file]);return src?<img src={src} alt={file?.name||''}/>:<div className="np-stage-blank"/>}
