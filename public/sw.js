self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('push',e=>{
 let d={};try{d=e.data?.json()||{}}catch{}
 const valid=/^npcc26-[a-f0-9]{32}$/.test(d.room||'');
 if(!valid)return;
 e.waitUntil(self.registration.showNotification(d.urgent?'NPCC · Urgent instruction':'North Pole Command Center',{body:d.urgent?'Urgent instruction. Open the staff portal.':'New message. Open the staff portal.',tag:'npcc26-'+(d.id||'notice'),icon:'/npcc-icon.svg',silent:true,data:{url:'/#staff?room='+d.room},requireInteraction:!!d.urgent}));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();const raw=e.notification.data?.url||'/#staff';
 const url=new URL(raw,self.location.origin);
 if(url.origin!==self.location.origin)return;
 e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async list=>{
  const c=list.find(c=>c.url.startsWith(self.location.origin+'/'));if(c){await c.navigate(url.href);return c.focus()}return self.clients.openWindow(url.href);
 }));
});