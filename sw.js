const VERSION='v1.8.2';
const CACHE='elite-studio-'+VERSION;
const SHELL=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png'];
const NET_TIMEOUT=4000;

self.addEventListener('message',e=>{const d=e.data||{};
  if(d.type==='SKIP_WAITING')self.skipWaiting();
  if(d.type==='GET_VERSION'&&e.ports[0])e.ports[0].postMessage(VERSION);});

self.addEventListener('install',e=>{
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL).catch(()=>{})));
});

self.addEventListener('activate',e=>{
  e.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
      .then(()=>self.clients.claim())
  );
});

function isDoc(req,url){
  return req.mode==='navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/version.txt');
}

function isStatic(url){
  return url.pathname.includes('/vendor/') ||
    /\.(png|jpg|jpeg|webp|svg|woff2?|ttf|otf|wasm|gz|mp4)$/i.test(url.pathname);
}

function networkFirst(req,timeoutMs){
  const ctrl = typeof AbortController!=='undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(()=>{try{ctrl.abort()}catch(e){}},timeoutMs) : null;
  const opts = ctrl ? {signal:ctrl.signal,cache:'no-store'} : {cache:'no-store'};
  return fetch(req,opts).then(res=>{
    if(timer)clearTimeout(timer);
    if(res && res.ok){
      const copy=res.clone();
      caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});
    }
    return res;
  }).catch(()=>{
    if(timer)clearTimeout(timer);
    return caches.match(req,{ignoreSearch:true})
      .then(hit=>hit||caches.match('./index.html'))
      .then(hit=>hit||new Response('offline',{status:503,headers:{'Content-Type':'text/plain'}}));
  });
}

function cacheFirst(req){
  return caches.match(req,{ignoreSearch:true}).then(hit=>{
    if(hit){
      fetch(req).then(res=>{
        if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});}
      }).catch(()=>{});
      return hit;
    }
    return fetch(req).then(res=>{
      if(res&&res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(req,copy)).catch(()=>{});}
      return res;
    });
  });
}

self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  let url;
  try{ url=new URL(req.url); }catch(err){ return; }
  if(url.origin!==self.location.origin)return;
  if(isDoc(req,url)){ e.respondWith(networkFirst(req,NET_TIMEOUT)); return; }
  if(isStatic(url)){ e.respondWith(cacheFirst(req)); return; }
  e.respondWith(networkFirst(req,NET_TIMEOUT));
});
