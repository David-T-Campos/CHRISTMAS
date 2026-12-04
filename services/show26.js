export const STORAGE_KEY = 'npcc26-show-v1';
export const terminal = s => ['completed','skipped'].includes(s);
export const groups = {
  'operator-diana': ['operator','Diana'],
  'operator-carolina': ['operator','Carolina'],
  'diana-carolina': ['Diana','Carolina'],
  'all-staff': ['operator','Diana','Carolina']
};
export const channelsFor = role => Object.keys(groups).filter(k=>groups[k].includes(role));
export const canChat = (role, channel) => Object.hasOwn(groups,channel) && groups[channel].includes(role);
export const voiceTarget = (target,d) => d.status==='approved'&&d.role!=='Audience'&&(target==='all'||(target==='staff'&&['Diana','Carolina'].includes(d.role))||target===d.id);
export const validRole = role => ['Diana','Carolina','Guest','Audience'].includes(role);
export const unlock = pin => typeof pin==='string' && pin==='547700'; // Convenience lock only; not authentication.
const event = (id,en,pt,time,optional=false,after=null) => ({id,en,pt,time,optional,after,status:'upcoming',start:null,end:null,elapsed:0,resume:null});
export const initialShow = () => ({version:1,activeId:null,standby:false,events:[
  event('arrival','Family arrival','Chegada da família','18:30'),
  event('feast','Christmas feast','Ceia de Natal','20:30'),
  event('act-01','Underneath the Tree','Underneath the Tree','21:35'),
  event('karaoke','Karaoke / social time','Karaoke / convívio','21:40',true),
  event('act-02','Carol of the Bells','Carol of the Bells','22:15'),
  event('extra','Additional activity','Atividade adicional','',true),
  event('theatre','A Prenda que Não se Embrulha','A Prenda que Não se Embrulha','22:35'),
  event('gifts','Santa & gifts','Pai Natal e prendas','22:45',false,'theatre'),
  event('midnight','Happy Christmas','Feliz Natal','00:00',true)
],log:[]});
export function appendLog(state,type,detail,now=Date.now()){
  return {...state,log:[...state.log,{id:crypto.randomUUID(),time:now,type,detail:String(detail).slice(0,400)}]};
}
export function elapsed(e,now=Date.now()){
  return Math.max(0,(e.elapsed||0)+(e.status==='running'&&e.resume!=null?now-e.resume:0));
}
export function nextEvent(state){
  const candidates=state.events.filter(e=>e.id!==state.activeId&&['upcoming','postponed'].includes(e.status)&&(!e.after||state.events.find(x=>x.id===e.after)?.status==='completed'));
  const gift=candidates.find(e=>e.id==='gifts');
  if(gift&&state.events.find(e=>e.id==='theatre')?.status==='completed')return gift;
  return candidates.find(e=>e.status==='upcoming')||candidates[0];
}
export function applyShow(state,action,now=Date.now()){
  const copy={...state,events:state.events.map(e=>({...e})),log:[...state.log]};
  const e=copy.events.find(x=>x.id===action.id);
  const active=copy.events.find(x=>x.id===copy.activeId);
  let detail='';
  switch(action.type){
    case 'start':
      if(!e||!['upcoming','postponed'].includes(e.status)||active||copy.standby) throw Error('Finish or resume the active event first.');
      if(e.after&&copy.events.find(x=>x.id===e.after)?.status!=='completed') throw Error('Complete the preceding event first.');
      if(e.id!=='gifts'&&copy.events.find(x=>x.id==='theatre')?.status==='completed'&&['upcoming','postponed'].includes(copy.events.find(x=>x.id==='gifts')?.status))throw Error('Santa and gifts follow the completed theatre finale.');
      Object.assign(e,{status:'running',start:now,resume:now,end:null,elapsed:0});copy.activeId=e.id;detail=e.en;break;
    case 'finish':
      if(!e||e.id!==copy.activeId||!['running','paused'].includes(e.status))throw Error('This event is not active.');
      Object.assign(e,{elapsed:elapsed(e,now),status:'completed',end:now,resume:null});copy.activeId=null;copy.standby=false;detail=e.en;break;
    case 'standby':
      if(copy.standby)throw Error('Already on standby.');
      if(active?.status==='running')Object.assign(active,{elapsed:elapsed(active,now),status:'paused',resume:null});
      copy.standby=true;detail=active?.en||'No active event';break;
    case 'resume':
      if(!copy.standby)throw Error('Not on standby.');
      if(active?.status==='paused')Object.assign(active,{status:'running',resume:now});
      copy.standby=false;detail=active?.en||'Programme';break;
    case 'skip':
    case 'postpone':
      if(!e||!['upcoming','postponed'].includes(e.status))throw Error('Only upcoming events can be changed.');
      if(e.id==='theatre'||e.id==='gifts'){if(action.type==='skip')throw Error('The theatre and gifts are required activities.');}
      e.status=action.type==='skip'?'skipped':'postponed';detail=e.en;break;
    case 'restore':
      if(!e||!['skipped','postponed'].includes(e.status))throw Error('This event cannot be restored.');
      e.status='upcoming';detail=e.en;break;
    case 'reorder': {
      const other=copy.events.find(x=>x.id===action.before);
      if(!e||!other||e===other||!['upcoming','postponed'].includes(e.status)||!['upcoming','postponed'].includes(other.status))throw Error('Reorder upcoming activities only.');
      copy.events.splice(copy.events.indexOf(e),1);
      copy.events.splice(copy.events.indexOf(other)+(action.after?1:0),0,e);detail=e.en;break;
    }
    case 'add': {
      const name=String(action.en||'').trim().slice(0,120);
      if(!name)throw Error('Enter an activity name.');
      const item=event(crypto.randomUUID(),name,String(action.pt||name).trim().slice(0,120),String(action.time||'').slice(0,20),!!action.optional);
      copy.events.push(item);detail=name;break;
    }
    case 'edit':
      if(!e||terminal(e.status))throw Error('Completed history cannot be edited.');
      if(!String(action.en||'').trim())throw Error('Enter an activity name.');
      Object.assign(e,{en:String(action.en).trim().slice(0,120),pt:String(action.pt||action.en).trim().slice(0,120),time:String(action.time||'').slice(0,20),optional:!!action.optional});detail=e.en;break;
    default:throw Error('Unknown activity action.');
  }
  return appendLog(copy,action.type,detail,now);
}
export function loadShow(){
  try{const x=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');if(x?.version===1&&Array.isArray(x.events)&&Array.isArray(x.log))return x;}catch{}
  return initialShow();
}
export function scheduleView(state){
  return {events:state.events.map(({id,en,pt,time,optional,status,start,end,elapsed,resume,after})=>({id,en,pt,time,optional,status,start,end,elapsed,resume,after})),activeId:state.activeId,standby:state.standby};
}
