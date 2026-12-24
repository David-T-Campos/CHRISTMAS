const ALPHABET='23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const normalizeCode=value=>String(value??'').toUpperCase().replace(/\s/g,'').replace(/[^A-Z0-9]/g,'').slice(0,4);
export const validCode=value=>typeof value==='string'&&value.length===4&&[...value].every(c=>ALPHABET.includes(c));
export const makeCode=()=>[...crypto.getRandomValues(new Uint8Array(4))].map(x=>ALPHABET[x%ALPHABET.length]).join('');
export const validSession=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value);
export const freshRoom=(room,now)=>{const stamp=room?.lastSeen?.toMillis?.();return room?.active===true&&Number.isFinite(stamp)&&Math.abs(now-stamp)<30000;};
export const candidateKey=c=>c&&typeof c.candidate==='string'&&c.candidate.length<8192?`${c.candidate}|${c.sdpMid??''}|${c.sdpMLineIndex??''}`:null;
export const retryDelay=attempt=>Math.min(5000,1000*2**Math.max(0,attempt-1));
export const validCommand=(c,now)=>!!c&&validSession(c.id)&&Number.isFinite(c.issuedAt)&&Math.abs(now-c.issuedAt)<=15000&&(c.type==='SWITCH_CAMERA'||c.type==='MESSAGE'&&typeof c.text==='string'&&c.text.trim().length>0&&c.text.length<=300);
export class CommandIds { constructor(){this.ids=new Set();}add(id){if(this.ids.has(id))return false;this.ids.add(id);if(this.ids.size>128)this.ids.delete(this.ids.values().next().value);return true;} }
export const normalizeBackupCode=value=>String(value??'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,20);
export const validBackupCode=value=>typeof value==='string'&&value.length===20&&[...value].every(c=>ALPHABET.includes(c));
export const makeBackupCode=()=>[...crypto.getRandomValues(new Uint8Array(20))].map(x=>ALPHABET[x%ALPHABET.length]).join('');
