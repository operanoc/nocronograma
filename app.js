const INITIAL_DATA = {};

// ===== ALMACENAMIENTO (Supabase) =====
// La clave "anon" de Supabase es publica por diseno: sin una sesion valida no permite leer ni escribir nada.
const SB_URL='https://qhhsqoydsnpmpvfkyxpf.supabase.co';
const SB_KEY='sb_publishable_ZvU1Q_ob5-ybJJV1L2ZyNA_rHAqrFI1';
// Se mantiene la forma de la GitHub Contents API para no reescribir toda la app.
const GH_CONFIG={token:'supabase',branch:'main',dataDir:'data'};
const GH_API='sb:/files';
let GH_HEADERS={};
function refreshGHHeaders(){}
function _sbTok(){try{return sessionStorage.getItem('bitacora_sess')||'';}catch(e){return '';}}
async function sbRpc(fn,args){
  const r=await fetch(SB_URL+'/rest/v1/rpc/'+fn,{method:'POST',cache:'no-store',
    headers:{apikey:SB_KEY,'Content-Type':'application/json'},
    body:JSON.stringify(args||{})});
  const t=await r.text();
  if(!r.ok){
    var msg=t;try{msg=JSON.parse(t).message||t;}catch(e){}
    var err=new Error(msg);err.status=r.status;
    if(r.status===403&&/Sesi.n vencida/.test(msg))_sbSessionExpired();
    throw err;
  }
  return t?JSON.parse(t):null;
}
var _sbExpiredShown=false;
function _sbSessionExpired(){
  if(_sbExpiredShown||!currentUser)return;
  _sbExpiredShown=true;
  try{sessionStorage.clear();}catch(e){}
  try{toast('Tu sesión venció. Volvé a iniciar sesión.','warn');}catch(e){}
  setTimeout(function(){location.reload();},1500);
}
function _sbResp(status,obj){return{ok:status>=200&&status<300,status:status,json:async function(){return obj;},text:async function(){return JSON.stringify(obj);}};}
// Emula GET/PUT de la GitHub Contents API sobre Supabase
async function ghApi(url,opts){
  opts=opts||{};
  var path=url.slice(GH_API.length+1).split('?')[0];
  try{
    if(!_sbTok())return _sbResp(401,{message:'Sin sesion'});
    if((opts.method||'GET')==='GET'){
      if(!/\.json$/.test(path)){
        var list=await sbRpc('file_list',{p_token:_sbTok(),p_dir:path});
        return _sbResp(200,list||[]);
      }
      var f=await sbRpc('file_get',{p_token:_sbTok(),p_path:path});
      if(!f)return _sbResp(404,{message:'Not Found'});
      return _sbResp(200,{sha:f.sha,content:utf8ToBase64(f.content)});
    }
    var b=JSON.parse(opts.body||'{}');
    var content=decodeURIComponent(escape(atob(String(b.content||'').replace(/\s/g,''))));
    var res=await sbRpc('file_put',{p_token:_sbTok(),p_path:path,p_content:content,p_sha:b.sha||null});
    return _sbResp(200,{content:{sha:res.sha}});
  }catch(e){
    return _sbResp(e.status===409?409:(e.status||500),{message:e.message});
  }
}

let currentDate=(function(){const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');})(),activeTab='pollings',calMonth,calYear,store={};
const SEARCH=document.getElementById('searchInput');

// Cache of file SHAs for updates (avoids extra GET before PUT)
let _ghSHAs={};
// Debounce save timer
let _saveTimer=null;
// Sync status
let _syncStatus='idle'; // idle | saving | error | ok
// Live polling for admins
let _livePollTimer=null;
const _LIVE_POLL_INTERVAL=15000;
function startLivePoll(){
  if(_livePollTimer)return;
  console.log('[live] Iniciando polling en vivo cada',_LIVE_POLL_INTERVAL,'ms');
  document.getElementById('liveIndicator').style.display='';
  _livePollTimer=setInterval(async function(){
    if(!currentUser||currentUser.role!=='admin'){stopLivePoll();return;}
    try{
      var dayToCheck=currentDate;
      var fresh=await ghFetchDay(dayToCheck);
      if(!fresh)return;
      var current=store[dayToCheck];
      var currentJSON=current?JSON.stringify(current):'';
      var freshJSON=JSON.stringify(fresh);
      if(currentJSON!==freshJSON){
        store[dayToCheck]=fresh;
        try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
        console.log('[live] Datos actualizados para',dayToCheck);
        render();
      }
    }catch(e){console.warn('[live] Poll error',e);}
  },_LIVE_POLL_INTERVAL);
}
function stopLivePoll(){
  if(_livePollTimer){clearInterval(_livePollTimer);_livePollTimer=null;}
  var el=document.getElementById('liveIndicator');if(el)el.style.display='none';
  console.log('[live] Polling detenido');
}
// Helper: resolve username to display name
function _userLabel(u){
  if(!u)return '';
  var usr=USERS[u];
  return usr?(usr.name||u):u;
}
// Helper: small user badge for admin view
function _userBadge(u){
  if(!u||!isAdmin())return '';
  var label=_userLabel(u);
  return '<span style="font-size:10px;color:var(--gray-500);background:var(--gray-100);padding:1px 7px;border-radius:99px;margin-left:4px;white-space:nowrap">'+label+'</span>';
}

function setSyncStatus(s,msg){
  _syncStatus=s;
  const el=document.getElementById('syncIndicator');
  if(!el)return;
  if(s==='idle'){el.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>';el.title='Click para sincronizar con GitHub';el.style.color='var(--gray-400)';}
  else if(s==='saving'){el.innerHTML='<svg class="spin-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg>';el.title='Guardando en GitHub...';el.style.color='var(--sky-600)';}
  else if(s==='ok'){el.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';el.title='Sincronizado con GitHub';el.style.color='var(--emerald-600)';}
  else if(s==='error'){el.innerHTML='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';el.title=msg||'Error de sincronización';el.style.color='var(--red-500)';}
  // Reset ok/idle after 4 seconds
  if(s==='ok'||s==='error'){setTimeout(()=>{if(_syncStatus===s)setSyncStatus('idle');},4000);}
}

// Helper: btoa for Unicode
function utf8ToBase64(str){return btoa(unescape(encodeURIComponent(str)));}

// Push a single day file to GitHub
async function ghPushDay(dateKey,dayData){
  const path=GH_CONFIG.dataDir+'/'+dateKey+'.json';
  const content=utf8ToBase64(JSON.stringify(dayData,null,2));
  const body={message:'bitacora: actualizar '+dateKey,content:content,branch:GH_CONFIG.branch};
  // If we know the SHA, include it for update
  if(_ghSHAs[dateKey]){body.sha=_ghSHAs[dateKey];}
  const resp=await ghApi(GH_API+'/'+path,{method:'PUT',headers:GH_HEADERS,body:JSON.stringify(body)});
  if(!resp.ok)throw new Error('GitHub API '+resp.status+': '+await resp.text());
  const data=await resp.json();
  _ghSHAs[dateKey]=data.content.sha;
}

// Fetch a single day file from GitHub
async function ghFetchDay(dateKey){
  const path=GH_CONFIG.dataDir+'/'+dateKey+'.json';
  const resp=await ghApi(GH_API+'/'+path+'?ref='+GH_CONFIG.branch+'&_t='+Date.now(),{headers:GH_HEADERS,cache:'no-store'});
  if(resp.status===404)return null;
  if(!resp.ok)throw new Error('GitHub API '+resp.status);
  const data=await resp.json();
  _ghSHAs[dateKey]=data.sha;
  var b64=(data.content||'').replace(/\s/g,'');
  return JSON.parse(decodeURIComponent(escape(atob(b64))));
}

// Fetch all day files from the data/ directory
async function ghFetchAll(){
  const _cb='_t='+Date.now();
  const resp=await ghApi(GH_API+'/'+GH_CONFIG.dataDir+'?ref='+GH_CONFIG.branch+'&'+_cb,{headers:GH_HEADERS,cache:'no-store'});
  if(resp.status===404)return{};
  if(!resp.ok)throw new Error('GitHub API '+resp.status);
  const files=await resp.json();
  const result={};
  for(const f of files){
    if(!f.name.endsWith('.json'))continue;
    if(f.name==='chat.json')continue; // chat interno deshabilitado
    if(f.name==='passwords.json')continue;
    const dateKey=f.name.replace('.json','');
    try{
      const dayData=await ghFetchDay(dateKey);
      if(dayData)result[dateKey]=dayData;
    }catch(e){console.warn('Failed to fetch '+dateKey,e);}
  }
  return result;
}

function loadStoreLocal(){
  // Synchronous load from localStorage + INITIAL_DATA (instant)
  store={};
  try{const s=localStorage.getItem('bitacora_v2');if(s)store=JSON.parse(s);}catch(e){}
  for(const[k,v]of Object.entries(INITIAL_DATA)){if(!store[k])store[k]=JSON.parse(JSON.stringify(v));}
  try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
}
async function syncFromGitHub(){
  if(!_sbTok())return;
  console.log('[sync] syncFromGitHub iniciando...');
  setSyncStatus('saving');
  try{
    const ghData=await ghFetchAll();
    console.log('[sync] ghFetchAll devolvió',Object.keys(ghData).length,'días');
    if(Object.keys(ghData).length>0){
      for(const[k,v]of Object.entries(ghData)){store[k]=v;}
      for(const[k,v]of Object.entries(INITIAL_DATA)){if(!store[k])store[k]=JSON.parse(JSON.stringify(v));}
      try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
    }
    setSyncStatus('ok');
    render();
  }catch(e){
    console.error('[sync] GitHub sync failed',e);
    setSyncStatus('error','Error al sincronizar con GitHub');
    render();
  }
}

function saveStore(){
  // Always save locally first (immediate)
  try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
  // Debounce GitHub push (500ms) to avoid rapid commits
  if(_saveTimer)clearTimeout(_saveTimer);
  _saveTimer=setTimeout(async()=>{
    setSyncStatus('saving');
    const dayData=store[currentDate];
    try{
      await ghPushDay(currentDate,dayData);
      setSyncStatus('ok');
      console.log('[save] Guardado en GitHub:',currentDate);
    }catch(e){
      console.warn('GitHub save error',e);
      setSyncStatus('error','Error al guardar en GitHub');
    }
    _saveTimer=null;
  },500);
}
function getDay(d){if(!store[d]){const dt=new Date(d+'T12:00:00');const dow=dt.getDay();store[d]={date:d,dayType:(dow===0||dow===6)?'FIN_DE_SEMANA':'DIARIA',pollings:[],backups:[],processes:[],notes:''};try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}}return store[d];}
function isAdmin(){return currentUser&&currentUser.role==='admin';}
function isFullAdmin(){return isAdmin();}
function isReadOnly(){return currentUser&&currentUser.role==='readonly';}
function _canEdit(entryShift){
  if(isAdmin()) return true;
  if(isReadOnly()) return false;
  var sk=currentUser?currentUser.shiftKey:'';
  // If entry has no shift (legacy data), check if ANY handover exists on this day
  if(!entryShift){
    var day2=store[currentDate];
    if(day2&&day2.handovers&&day2.handovers.length) return false; // any shift closed = legacy entries locked
    return true;
  }
  if(sk!==entryShift) return false;
  // Same shift: check if this shift was already handed over
  var day=store[currentDate];
  if(day&&day.handovers&&day.handovers.length){
    if(day.handovers.some(function(h){return h.shift===entryShift;})){
      return false;
    }
  }
  return true;
}
function _canCompleteBackup(b){
  if(isAdmin()) return true;
  if(!b) return false;
  // If backup has no end time/status, it's "in progress" — any operator can complete it
  if(!b.endTime&&!b.status) return true;
  return false;
}
function isDayLocked(d){
  const day=store[d];
  if(!day||!day.handovers||!day.handovers.length) return false;
  if(isAdmin()) return false;
  const sk=currentUser?currentUser.shiftKey:'';
  if(!sk) return day.handovers.length>0;
  return day.handovers.some(function(h){return h.shift===sk;});
}
function checkLock(){
  const locked=isDayLocked(currentDate)&&!isAdmin();
  document.getElementById('lockBanner').style.display=locked?'flex':'none';
  return locked;
}

const RL={ARGENTINA:'🇦🇷 Argentina',REGIONAL:'🌐 Regional',PERU:'🇵🇪 Perú',PANAMA:'🇵🇦 Panamá',CHILE:'🇨🇱 Chile',MEXICO:'🇲🇽 México'};
const RB={ARGENTINA:'badge-sky',REGIONAL:'badge-violet',PERU:'badge-red',PANAMA:'badge-emerald',CHILE:'badge-amber',MEXICO:'badge-rose'};
const TL={DIARIA:'Diaria (L-V)',FIN_DE_SEMANA:'Fin de Semana',BKP_MENSUAL:'BKP Mensual'};
const TB={DIARIA:'badge-emerald',FIN_DE_SEMANA:'badge-amber',BKP_MENSUAL:'badge-rose'};
const SERVERS=['Depu Gran Base','Argentina P$','Argentina P1','Argentina P2','Perú D1','Perú D2','Perú D3','Perú Aserviban MT','Perú OC','Perú X30','Perú X50','Panamá D1','Panamá MT','Panamá OC','Panamá A. Propias','Panamá Mas Me Dan','Chile MT','Chile OP','Chile Vigo','Chile OC','Chile Cencosud','Chile Los Heroes','Chile CencoPay','México - SIE - M1','México - GDE - M2'];
const BKN=['Regional','Pinot','Semillon','Semillón','Merlot','REGDRS'];
const JOBS=['BKPDIARIO','BKPDIARIOU','BKPMIMIX','OP.21','SEMANAL'];
const PROCS=['Tarjeta Naranja','EPE','BANCOR','Rentas de Córdoba','AFIP 72','AFIP 24','AFIP 48','Cierre AFIP','Montaje de cintas'];
const STATS=['OK','Error'];
const MN=['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const DN=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
const DAYN=['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];

function _fmt24(d){var dd=d||new Date();var Y=dd.getFullYear(),M=String(dd.getMonth()+1).padStart(2,'0'),D=String(dd.getDate()).padStart(2,'0'),h=String(dd.getHours()).padStart(2,'0'),m=String(dd.getMinutes()).padStart(2,'0'),s=String(dd.getSeconds()).padStart(2,'0');return D+'/'+M+'/'+Y+' '+h+':'+m+':'+s;}
function fmt(d){const dt=new Date(d+'T12:00:00');return dt.getDate()+' de '+MN[dt.getMonth()]+' '+dt.getFullYear();}
function calcDur(s,e){if(!s||!e)return'\u2014';const p=t=>{const x=t.split(':').map(Number);return(x[0]||0)*3600+(x[1]||0)*60+(x[2]||0)};var d=p(e)-p(s);if(d<0)d+=86400;const h=Math.floor(d/3600),m=Math.floor((d%3600)/60),sc=d%60;if(h>0)return h+'h '+m+'m';if(m>0)return m+'m '+sc+'s';return sc+'s';}
function sIcon(s){if(!s||s==='')return'<svg class="status-icon none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>';const u=s.toUpperCase();if(u==='OK')return'<svg class="status-icon ok" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';if(u==='ERROR')return'<svg class="status-icon fail" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';return'<svg class="status-icon none" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/></svg>';}
function sBadge(s){if(!s||s==='')return'<span class="badge badge-gray">—</span>';const u=s.toUpperCase();if(u==='OK')return'<span class="badge badge-emerald">'+escHtml(s)+'</span>';if(u==='ERROR')return'<span class="badge badge-red">'+escHtml(s)+'</span>';return'<span class="badge badge-gray">'+escHtml(s)+'</span>';}
function getRegion(s){if(s.startsWith('Argentina'))return'ARGENTINA';if(s.startsWith('Perú'))return'PERU';if(s.startsWith('Panamá'))return'PANAMA';if(s.startsWith('Chile'))return'CHILE';if(s.startsWith('México'))return'MEXICO';return'REGIONAL';}
function uid(){return Date.now().toString(36)+Math.random().toString(36).substr(2,5);}
let toastT;function toast(m){const e=document.getElementById('toast');e.textContent=m;e.classList.add('show');clearTimeout(toastT);toastT=setTimeout(()=>e.classList.remove('show'),2500);}

// Admin menu
function toggleAdminMenu(){document.getElementById('adminMenu').classList.toggle('show');document.getElementById('adminOverlay').classList.toggle('show');}
function closeAdminMenu(){document.getElementById('adminMenu').classList.remove('show');document.getElementById('adminOverlay').classList.remove('show');}
function toggleExportMenu(){document.getElementById('exportDropdown').classList.toggle('show');}
function closeExportMenu(){document.getElementById('exportDropdown').classList.remove('show');}
function toggleLoginPass(){var inp=document.getElementById('loginPass');var ic=document.getElementById('eyeIcon');if(inp.type==='password'){inp.type='text';ic.innerHTML='<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>';}else{inp.type='password';ic.innerHTML='<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';}}

// Dark mode
function toggleDark(){document.documentElement.classList.toggle('dark');localStorage.setItem('bitacora_dark',document.documentElement.classList.contains('dark')?'1':'0');updateDarkIcon();}
function updateDarkIcon(){const d=document.documentElement.classList.contains('dark');document.getElementById('darkIcon').innerHTML=d?'<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>':'<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';}
if(localStorage.getItem('bitacora_dark')==='1'){document.documentElement.classList.add('dark');}else{document.documentElement.classList.remove('dark');}updateDarkIcon();

// Search filter
function matchesFilter(text){const q=(SEARCH.value||'').toLowerCase();return!q||text.toLowerCase().includes(q);}

// Render
function render(){
  const day=getDay(currentDate);
  document.getElementById('dateDisplay').textContent=fmt(currentDate);
  const d=new Date(currentDate+'T12:00:00');
  document.getElementById('dayLabel').textContent=DAYN[d.getDay()];
  document.getElementById('typeSelect').value=day.dayType;
  const tb=document.getElementById('typeBadge');tb.className='badge '+TB[day.dayType];tb.textContent=TL[day.dayType];
  const endings=day.pollings.filter(p=>p.phase==='ENDING').length;
  const total=day.pollings.length;
  document.getElementById('statPollings').textContent=total>0?(endings+'/'+Math.floor(total/2)):'0/0';
  document.getElementById('statBackups').textContent=day.backups.length;
  const okP=day.processes.filter(p=>p.status==='OK').length;
  document.getElementById('statProcesses').textContent=day.processes.length>0?(okP+'/'+day.processes.length):'\u2014';
  // Hide edit controls for readonly users
  if(isReadOnly()){
    document.querySelector('.quick-bar').style.display='none';
    document.getElementById('tlAddBar').style.display='none';
    document.getElementById('typeSelect').disabled=true;
  }else{
    document.querySelector('.quick-bar').style.display='';
    document.getElementById('tlAddBar').style.display='';
    document.getElementById('typeSelect').disabled=false;
  }
  // Idle warning: check if day has no data after X hours into the shift
  var _hasData=day.pollings.length>0||day.backups.length>0||day.processes.length>0;
  var _idleHrs=2; // hours threshold
  var _now=new Date();
  var _hrsIntoDay=(_now.getHours()+(_now.getMinutes()/60));
  var _showIdle=currentDate===_now.getFullYear()+'-'+String(_now.getMonth()+1).padStart(2,'0')+'-'+String(_now.getDate()).padStart(2,'0')&&_hrsIntoDay>=_idleHrs&&!_hasData;
  document.getElementById('statCardPollings').classList.toggle('stat-idle',_showIdle);
  document.getElementById('statCardBackups').classList.toggle('stat-idle',_showIdle);
  document.getElementById('statCardProcesses').classList.toggle('stat-idle',_showIdle);
  const _locked=isDayLocked(currentDate)&&!isAdmin();
  if(activeTab==='pollings')renderPollings(day,_locked);else if(activeTab==='backups')renderBackups(day,_locked);else renderProcesses(day,_locked);
  checkLock();
}

const PENCIL='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>';
const TRASH='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>';

function renderPollings(day,locked){
  const el=document.getElementById('tabContent');
  const byS={};day.pollings.forEach(p=>{if(!byS[p.server])byS[p.server]=[];byS[p.server].push(p);});
  const byR={};Object.entries(byS).forEach(([s,e])=>{const r=e[0].region||'REGIONAL';if(!byR[r])byR[r]=[];byR[r].push({server:s,entries:e});});
  const order=['ARGENTINA','PERU','PANAMA','CHILE','MEXICO','REGIONAL'];
  const regions=order.filter(r=>byR[r]);
  const addBtn=locked?'':'<button class="btn btn-primary btn-sm" onclick="openPollingModal()">+ Agregar</button>';
  if(!regions.length){el.innerHTML='<div class="card"><div class="card-header"><h2>Pollings de Servidores</h2>'+addBtn+'</div><div class="empty-state"><p>No hay pollings para este día</p></div></div>';return;}
  let h='<div class="card"><div class="card-header"><h2>Pollings de Servidores</h2>'+addBtn+'</div><div class="card-body">';
  regions.forEach(r=>{h+='<div class="region-group'+(matchesFilter(RL[r])?'':' hidden')+'"><span class="badge '+RB[r]+'">'+RL[r]+'</span><div style="margin-top:6px">';
    byR[r].forEach(({server:srv,entries})=>{
      if(!matchesFilter(srv))return;
      const beg=entries.find(e=>e.phase==='BEGINNING'),end=entries.find(e=>e.phase==='ENDING');
      const sinAc=beg&&beg.note==='SIN AC'||end&&end.note==='SIN AC';
      const dur=beg&&end?calcDur(beg.time,end.time):'';
      const srvShift=beg?beg.shift:(end?end.shift:null);
      const canAct=!locked&&_canEdit(srvShift);
      const acts=canAct?'<span class="server-actions"><button class="btn-icon" title="Editar" onclick="openPollingModal(\''+srv+'\')">'+PENCIL+'</button><button class="btn-icon danger" title="Eliminar" onclick="deletePolling(\''+srv+'\')">'+TRASH+'</button></span>':'';

      const srvUser=beg?beg.user:(end?end.user:null);

      h+='<div class="server-row'+(sinAc?' error':'')+'"><div style="display:flex;align-items:center;gap:6px;flex:1;min-width:100px"><span class="server-name">'+srv+'</span>'+_userBadge(srvUser)+(sinAc?'<span class="badge badge-red">Sin AC</span>':'')+'</div><div class="server-meta"><span><span class="label">Ini </span><span class="time-val">'+(beg?beg.time||'\u2014':'\u2014')+'</span></span><span><span class="label">Fin </span><span class="time-val">'+(end?end.time||'\u2014':'\u2014')+'</span></span>'+(dur&&dur!=='\u2014'?'<span class="dur">'+dur+'</span>':'')+acts+'</div></div>';
    });h+='</div></div>';});h+='</div></div>';el.innerHTML=h;
}

function renderBackups(day,locked){
  const el=document.getElementById('tabContent');
  const addBtn=locked?'':'<button class="btn btn-primary btn-sm" onclick="openBackupModal()">+ Agregar</button>';
  let h='<div class="card"><div class="card-header"><h2>Backups</h2>'+addBtn+'</div><div class="card-body">';
  if(!day.backups.length){h+='<div class="empty-state"><p>No hay backups</p></div>';}
  else{h+='<div style="padding:12px 16px">';day.backups.forEach((b,i)=>{if(!matchesFilter(b.name+(b.job||'')))return;const fail=b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP'));const canAct=!locked&&_canEdit(b.shift);const canComp=!locked&&_canCompleteBackup(b);let acts='';if(canAct){acts='<span class="server-actions"><button class="btn-icon" onclick="openBackupModal('+i+')">'+PENCIL+'</button><button class="btn-icon danger" onclick="deleteBackup('+i+')">'+TRASH+'</button></span>';}else if(canComp){acts='<span class="server-actions"><button class="btn-icon" style="color:#00E5B8" title="Completar backup" onclick="openBackupModal('+i+','+true+')">'+PENCIL+'</button></span>';}const iniShow=(b.iniDate||currentDate)+' '+(b.iniTime||'\u2014');const endShow=(b.endDate||currentDate)+' '+(b.endTime||'\u2014');const isInProgress=!b.endTime&&!b.status;h+='<div class="bkp-row'+(fail?' fail':'')+(isInProgress?' bkp-inprog':'')+'"><div class="bkp-name"><span>'+b.name+'</span>'+_userBadge(b.user)+(b.job?'<span class="badge badge-gray badge-mono" style="font-size:10px">'+b.job+'</span>':'')+sBadge(b.status)+(isInProgress?'<span class="badge" style="background:rgba(0,229,184,.15);color:#00E5B8;font-size:10px;margin-left:4px">EN EJECUCI\u00d3N</span>':'')+'</div><div class="server-meta"><span><span class="label">Inicio </span><span class="time-val">'+iniShow+'</span></span><span><span class="label">Fin </span><span class="time-val">'+endShow+'</span></span>'+(b.duration?'<span class="dur">'+b.duration+'</span>':'')+acts+'</div></div>';});h+='</div>';}h+='</div></div>';el.innerHTML=h;
}

function renderProcesses(day,locked){
  const el=document.getElementById('tabContent');
  const addBtn=locked?'':'<button class="btn btn-primary btn-sm" onclick="openProcessModal()">+ Agregar</button>';
  let h='<div class="card"><div class="card-header"><h2>Procesos</h2>'+addBtn+'</div><div class="card-body">';
  if(!day.processes.length){h+='<div class="empty-state"><p>No hay procesos</p></div>';}
  else{h+='<div style="padding:12px 16px">';day.processes.forEach((p,i)=>{if(!matchesFilter(p.name+(p.status||'')))return;const canAct=!locked&&_canEdit(p.shift);const acts=canAct? sBadge(p.status)+'<button class="btn-icon" onclick="openProcessModal('+i+')">'+PENCIL+'</button><button class="btn-icon danger" onclick="deleteProcess('+i+')">'+TRASH+'</button>' : sBadge(p.status);h+='<div class="proc-row"><div class="proc-name">'+sIcon(p.status)+'<span>'+escHtml(p.name)+'</span>'+_userBadge(p.user)+'</div><div style="display:flex;align-items:center;gap:6px">'+acts+'</div></div>';});h+='</div>';}h+='</div></div>';el.innerHTML=h;
}

// Navigation
function navDay(dir){const d=new Date(currentDate+'T12:00:00');d.setDate(d.getDate()+dir);currentDate=d.toISOString().split('T')[0];SEARCH.value='';render();}
function goToday(){const t=new Date();t.setHours(12,0,0,0);currentDate=t.toISOString().split('T')[0];SEARCH.value='';render();}
function changeType(v){_adminGate(function(){getDay(currentDate).dayType=v;saveStore();render();});}
function switchTab(t){activeTab=t;document.querySelectorAll('.tab-btn').forEach(b=>b.classList.toggle('active',b.dataset.tab===t));render();}

// Copy from previous day
function copyFromPrev(){
  _adminGate(function(){_execCopyFromPrev();});
}
function _execCopyFromPrev(){
  const d=new Date(currentDate+'T12:00:00');d.setDate(d.getDate()-1);
  const prev=d.toISOString().split('T')[0];
  const src=store[prev];
  if(!src||(!src.pollings.length&&!src.backups.length&&!src.processes.length)){toast('El dia anterior no tiene datos');return;}
  var pLen=src.pollings.length,bLen=src.backups.length,prLen=src.processes.length;
  document.getElementById('modalTitle').textContent='Copiar dia anterior ('+fmt(prev)+')';
  document.getElementById('modalBody').innerHTML=
    '<div style="padding:8px 0">'+
    '<p style="margin-bottom:14px;color:var(--gray-700);font-size:13px;line-height:1.5">Se copiara la <b>estructura</b> del dia <b>'+fmt(prev)+'</b> al dia actual. Los valores quedaran vacios para carga manual.</p>'+
    '<div style="background:var(--gray-50);border:1px solid var(--gray-200);border-radius:8px;padding:12px 16px;margin-bottom:14px">'+
    '<div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px">Que se copia</div>'+
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:13px">'+
    '<div><b style="color:#6A0DAD">'+pLen+'</b> pollings <span style="color:var(--gray-400)">(nombre, region, fase)</span></div>'+
    '<div><b style="color:#6A0DAD">'+bLen+'</b> backups <span style="color:var(--gray-400)">(nombre)</span></div>'+
    '<div><b style="color:#6A0DAD">'+prLen+'</b> procesos <span style="color:var(--gray-400)">(nombre)</span></div>'+
    '</div></div>'+
    '<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:10px 14px">'+
    '<div style="font-size:12px;font-weight:600;color:#dc2626;margin-bottom:4px">Importante</div>'+
    '<ul style="font-size:12px;color:#991b1b;padding-left:16px;margin:0;line-height:1.6">'+
    '<li>Horas, duraciones y estados <b>NO</b> se copian (quedan vacios)</li>'+
    '<li>Los datos actuales del dia de hoy <b>se reemplazaran</b></li>'+
    '</ul></div>'+
    '</div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cancelar</button><button class="btn btn-primary" onclick="_execCopy()">Confirmar copia</button>';
  openModal();
}
function _execCopy(){
  const d=new Date(currentDate+'T12:00:00');d.setDate(d.getDate()-1);
  var prev=d.toISOString().split('T')[0];
  var src=store[prev];
  var dst=getDay(currentDate);
  dst.pollings=JSON.parse(JSON.stringify(src.pollings)).map(function(p){return Object.assign({},p,{time:'',id:uid(),shift:null});});
  dst.backups=JSON.parse(JSON.stringify(src.backups)).map(function(b){return Object.assign({},b,{iniDate:currentDate,iniTime:'',endDate:currentDate,endTime:'',duration:'',id:uid(),shift:null});});
  dst.processes=JSON.parse(JSON.stringify(src.processes)).map(function(p){return Object.assign({},p,{status:'',id:uid(),shift:null});});
  dst.dayType=src.dayType;
  saveStore();closeModal();render();toast('Datos copiados (horas limpias para rellenar)');
}

// Export CSV
function exportCSV(){
  const day=getDay(currentDate);
  let csv='Tipo,Nombre,Región/Detalle,Fase,Hora Ini,Hora Fin,Duración,Estado,JOB\n';
  day.pollings.forEach(p=>{csv+='Polling,'+p.server+','+p.region+','+p.phase+','+(p.phase==='BEGINNING'?p.time:'')+','+(p.phase==='ENDING'?p.time:'')+',,,\n';});
  day.backups.forEach(b=>{csv+='Backup,'+b.name+',,,'+b.iniTime+','+b.endTime+','+(b.duration||'')+','+(b.status||'')+','+(b.job||'')+'\n';});
  day.processes.forEach(p=>{csv+='Proceso,'+p.name+',,,,,,,'+(p.status||'')+'\n';});
  const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='bitacora_'+currentDate+'.csv';a.click();toast('CSV descargado');
}

// Export XLSX with formatting (SheetJS)
function exportXLSX(){
  if(typeof XLSX==='undefined'){toast('Libreria XLSX no cargada');return;}
  var day=getDay(currentDate);
  var wb=XLSX.utils.book_new();
  var PURPLE='6A0DAD',PURPLE_LIGHT='F5F0FF',RED='DC2626',RED_LIGHT='FEF2F2',GREEN='059669',GREEN_LIGHT='ECFDF5',GRAY='6B7280',DARK='1F2937',BORDER='D1D5DB';
  var headerStyle={font:{bold:true,color:{rgb:'FFFFFF'},sz:11},fill:{fgColor:{rgb:PURPLE}},alignment:{horizontal:'center',vertical:'center',wrapText:true},border:{bottom:{style:'thin',color:{rgb:PURPLE}}}};
  var subHeaderStyle={font:{bold:true,color:{rgb:DARK},sz:10},fill:{fgColor:{rgb:PURPLE_LIGHT}},alignment:{horizontal:'center',vertical:'center'},border:{bottom:{style:'thin',color:{rgb:BORDER}}}};
  var cellStyle={font:{sz:10,color:{rgb:DARK}},alignment:{vertical:'center'},border:{bottom:{style:'hair',color:{rgb:BORDER}}}};
  var okStyle={font:{bold:true,sz:10,color:{rgb:GREEN}},alignment:{vertical:'center'},border:{bottom:{style:'hair',color:{rgb:BORDER}}},fill:{fgColor:{rgb:GREEN_LIGHT}}};
  var errStyle={font:{bold:true,sz:10,color:{rgb:RED}},alignment:{vertical:'center'},border:{bottom:{style:'hair',color:{rgb:BORDER}}},fill:{fgColor:{rgb:RED_LIGHT}}};
  var centerStyle={font:{sz:10,color:{rgb:DARK}},alignment:{horizontal:'center',vertical:'center'},border:{bottom:{style:'hair',color:{rgb:BORDER}}}};

  // Helper: apply style to a range
  function styleRange(ws,ref,style){if(!ws['!sheetStyles'])ws['!sheetStyles']=[];ws['!sheetStyles'].push({range:ref,style:style});}

  // --- Sheet 1: Resumen ---
  var resData=[['BITACORA NOC'],[fmt(currentDate)],[],['Tipo','Cantidad','Con datos','Con errores']];
  var pWith=day.pollings.filter(function(p){return p.time;}).length;
  var bWith=day.backups.filter(function(b){return b.iniTime||b.endTime;}).length;
  var prOk=day.processes.filter(function(p){return p.status==='OK';}).length;
  var bErr=day.backups.filter(function(b){return b.status&&(b.status.indexOf('Fail')>=0||b.status.indexOf('SUSP')>=0);}).length;
  resData.push(['Pollings',day.pollings.length,pWith,'-']);
  resData.push(['Backups',day.backups.length,bWith,bErr||'-']);
  resData.push(['Procesos',day.processes.length,prOk,day.processes.length-prOk||'-']);
  resData.push([],['Pases de Turno','']);
  (day.handovers||[]).forEach(function(h){resData.push([h.shift,h.operator,h.time||'']);});
  var wsRes=XLSX.utils.aoa_to_sheet(resData);
  wsRes['!cols']=[{wch:18},{wch:14},{wch:14},{wch:14}];
  // Title styling via merge + rich text placeholder
  XLSX.utils.sheet_add_aoa(wsRes,[['BITACORA NOC']],{origin:'A1'});
  wsRes['A1'].s=headerStyle;
  wsRes['A2'].s={font:{bold:true,sz:13,color:{rgb:PURPLE}}};
  wsRes['A4'].s=subHeaderStyle;wsRes['B4'].s=subHeaderStyle;wsRes['C4'].s=subHeaderStyle;wsRes['D4'].s=subHeaderStyle;
  XLSX.utils.book_append_sheet(wb,wsRes,'Resumen');

  // --- Sheet 2: Pollings ---
  var pData=[['POLLINGS - '+fmt(currentDate)],[],['Servidor','Region','Fase','Hora']];
  day.pollings.forEach(function(p){pData.push([p.server,p.region,p.phase,p.time||'']);});
  var wsP=XLSX.utils.aoa_to_sheet(pData);
  wsP['!cols']=[{wch:28},{wch:22},{wch:14},{wch:12}];
  wsP['A1'].s=headerStyle;
  wsP['A3'].s=subHeaderStyle;wsP['B3'].s=subHeaderStyle;wsP['C3'].s=subHeaderStyle;wsP['D3'].s=subHeaderStyle;
  XLSX.utils.book_append_sheet(wb,wsP,'Pollings');

  // --- Sheet 3: Backups ---
  var bData=[['BACKUPS - '+fmt(currentDate)],[],['Nombre','Hora Inicio','Hora Fin','Duracion','Estado','JOB']];
  day.backups.forEach(function(b){
    var st=b.status||'';
    bData.push([b.name,b.iniTime||'',b.endTime||'',b.duration||'',st,b.job||'']);
  });
  var wsB=XLSX.utils.aoa_to_sheet(bData);
  wsB['!cols']=[{wch:28},{wch:14},{wch:14},{wch:14},{wch:12},{wch:16}];
  wsB['A1'].s=headerStyle;
  wsB['A3'].s=subHeaderStyle;wsB['B3'].s=subHeaderStyle;wsB['C3'].s=subHeaderStyle;
  wsB['D3'].s=subHeaderStyle;wsB['E3'].s=subHeaderStyle;wsB['F3'].s=subHeaderStyle;
  // Color status column (E)
  for(var i=0;i<day.backups.length;i++){
    var st=(day.backups[i].status||'');
    var cellRef='E'+(i+4);
    if(st.indexOf('Fail')>=0||st.indexOf('SUSP')>=0){wsB[cellRef].s=errStyle;}
    else if(st==='OK'||st==='Completado'){wsB[cellRef].s=okStyle;}
    else{wsB[cellRef].s=centerStyle;}
  }
  XLSX.utils.book_append_sheet(wb,wsB,'Backups');

  // --- Sheet 4: Procesos ---
  var prData=[['PROCESOS - '+fmt(currentDate)],[],['Nombre','Estado']];
  day.processes.forEach(function(p){prData.push([p.name,p.status||'']);});
  var wsPr=XLSX.utils.aoa_to_sheet(prData);
  wsPr['!cols']=[{wch:28},{wch:14}];
  wsPr['A1'].s=headerStyle;
  wsPr['A3'].s=subHeaderStyle;wsPr['B3'].s=subHeaderStyle;
  // Color status column (B)
  for(var j=0;j<day.processes.length;j++){
    var ps=(day.processes[j].status||'');
    var cRef='B'+(j+4);
    if(ps==='Error'||ps.indexOf('Fail')>=0){wsPr[cRef].s=errStyle;}
    else if(ps==='OK'){wsPr[cRef].s=okStyle;}
    else{wsPr[cRef].s=centerStyle;}
  }
  XLSX.utils.book_append_sheet(wb,wsPr,'Procesos');

  // Write and download
  XLSX.writeFile(wb,'bitacora_'+currentDate+'.xlsx');
  toast('XLSX descargado');
}

// ===== IMPORT XLSX =====
var _pendingImport=null;
function handleXLSXImport(input){
  if(!input||!input.files||!input.files.length)return;
  var file=input.files[0];
  if(!file.name.match(/\.xlsx?$/i)){toast('Seleccionar un archivo .xlsx');input.value='';return;}
  if(isDayLocked(currentDate)&&!isAdmin()){showLockedModal();input.value='';return;}
  var reader=new FileReader();
  reader.onload=function(e){
    try{
      var data=new Uint8Array(e.target.result);
      var wb=XLSX.read(data,{type:'array'});
      var parsed=parseXLSXWorkbook(wb);
      if(!parsed.pollings.length&&!parsed.backups.length&&!parsed.processes.length){
        toast('El archivo no contiene datos reconocibles para importar');input.value='';return;
      }
      _pendingImport=parsed;
      showImportPreview(parsed,file.name);
    }catch(err){
      console.error('Import error',err);
      toast('Error al leer el archivo: '+err.message);
    }
    input.value='';
  };
  reader.readAsArrayBuffer(file);
}
function parseXLSXWorkbook(wb){
  var result={pollings:[],backups:[],processes:[]};
  var sheetNames=wb.SheetNames;
  var pollSheet=null,bkpSheet=null,procSheet=null;
  // 1) Buscar hojas por nombre
  sheetNames.forEach(function(n){
    var u=n.toUpperCase();
    if(u.indexOf('POLLING')>=0)pollSheet=n;
    else if(u.indexOf('BACKUP')>=0||u.indexOf('BKP')>=0)bkpSheet=n;
    else if(u.indexOf('PROCESO')>=0)procSheet=n;
  });
  // 2) Si no encontro por nombre, buscar por encabezados de columna
  if(!pollSheet&&!bkpSheet&&!procSheet){
    sheetNames.forEach(function(n){
      var ws=wb.Sheets[n];
      var json=XLSX.utils.sheet_to_json(ws,{header:1});
      if(json.length<2)return;
      // Buscar fila de encabezado (puede no ser la primera)
      var hdrRow=-1;
      for(var hi=0;hi<Math.min(json.length,6);hi++){
        if(!json[hi])continue;
        var cells=json[hi].map(function(h){return String(h||'').toUpperCase().trim();});
        if(cells.indexOf('SERVIDOR')>=0||cells.indexOf('SERVER')>=0){hdrRow=hi;break;}
        if(cells.indexOf('NOMBRE')>=0&&(cells.indexOf('ESTADO')>=0||cells.indexOf('HORA')>=0||cells.indexOf('JOB')>=0)){hdrRow=hi;break;}
      }
      if(hdrRow<0)return;
      var hdr=json[hdrRow].map(function(h){return String(h||'').toUpperCase().trim();});
      if((hdr.indexOf('SERVIDOR')>=0||hdr.indexOf('SERVER')>=0)&&(hdr.indexOf('FASE')>=0||hdr.indexOf('PHASE')>=0||hdr.indexOf('ESTADO')>=0)){
        if(!pollSheet)pollSheet=n;
      }else if(hdr.indexOf('NOMBRE')>=0&&hdr.indexOf('JOB')>=0){
        if(!bkpSheet)bkpSheet=n;
      }else if(hdr.indexOf('NOMBRE')>=0&&hdr.indexOf('ESTADO')>=0){
        if(!procSheet)procSheet=n;
      }else if(hdr.indexOf('NOMBRE')>=0&&hdr.indexOf('HORA INICIO')>=0){
        if(!bkpSheet)bkpSheet=n;
      }
    });
  }
  // 3) Si todavia no encontro nada, intentar con la primera hoja que tenga datos
  if(!pollSheet&&!bkpSheet&&!procSheet&&sheetNames.length>0){
    // Usar la primera hoja como fallback
    var firstWs=wb.Sheets[sheetNames[0]];
    var firstRows=XLSX.utils.sheet_to_json(firstWs,{header:1});
    if(firstRows.length>=2){
      // Buscar encabezado en cualquier fila
      var hRow=-1;
      for(var fi=0;fi<Math.min(firstRows.length,8);fi++){
        if(!firstRows[fi])continue;
        var fc=firstRows[fi].map(function(h){return String(h||'').toUpperCase().trim();});
        if(fc.join(',').indexOf('SERVIDOR')>=0||fc.join(',').indexOf('SERVER')>=0||fc.join(',').indexOf('POLLING')>=0){
          hRow=fi;break;
        }
        if(fc.join(',').indexOf('BACKUP')>=0||fc.join(',').indexOf('BKP')>=0){hRow=fi;break;}
        if(fc.join(',').indexOf('PROCESO')>=0){hRow=fi;break;}
      }
      if(hRow>=0){
        var hCells=firstRows[hRow].map(function(h){return String(h||'').toUpperCase().trim();});
        if(hCells.indexOf('SERVIDOR')>=0||hCells.indexOf('SERVER')>=0)pollSheet=sheetNames[0];
        else if(hCells.indexOf('BACKUP')>=0||hCells.indexOf('BKP')>=0)bkpSheet=sheetNames[0];
        else if(hCells.indexOf('PROCESO')>=0)procSheet=sheetNames[0];
      }
    }
  }
  // Parsear hoja de Pollings
  if(pollSheet){
    var ws=wb.Sheets[pollSheet];
    var rows=XLSX.utils.sheet_to_json(ws,{header:1});
    var dataStart=0;
    // Encontrar fila de encabezado
    for(var di=0;di<Math.min(rows.length,6);di++){
      if(!rows[di])continue;
      var dc=rows[di].map(function(h){return String(h||'').toUpperCase().trim();});
      if(dc.indexOf('SERVIDOR')>=0||dc.indexOf('SERVER')>=0||dc.indexOf('POLLING')>=0){dataStart=di+1;break;}
    }
    for(var i=dataStart;i<rows.length;i++){
      var r=rows[i];
      if(!r||!r[0])continue;
      var srv=String(r[0]||'').trim();
      if(!srv||srv.toUpperCase()==='SERVIDOR'||srv.toUpperCase()==='POLLINGS'||srv.toUpperCase()==='SERVER')continue;
      var region=String(r[1]||'').trim();
      var phase=String(r[2]||'').trim().toUpperCase();
      var time=String(r[3]||'').trim();
      // Normalizar fases
      if(phase==='INICIO'||phase==='BEGIN')phase='BEGINNING';
      if(phase==='FIN'||phase==='END')phase='ENDING';
      if(phase!=='BEGINNING'&&phase!=='ENDING')continue;
      result.pollings.push({server:srv,region:region||getRegion(srv),phase:phase,time:time||''});
    }
  }
  // Parsear hoja de Backups
  if(bkpSheet){
    var ws2=wb.Sheets[bkpSheet];
    var rows2=XLSX.utils.sheet_to_json(ws2,{header:1});
    var bkpStart=0;
    for(var bi=0;bi<Math.min(rows2.length,6);bi++){
      if(!rows2[bi])continue;
      var bc=rows2[bi].map(function(h){return String(h||'').toUpperCase().trim();});
      if(bc.indexOf('NOMBRE')>=0||bc.indexOf('BACKUP')>=0||bc.indexOf('BKP')>=0){bkpStart=bi+1;break;}
    }
    for(var j=bkpStart;j<rows2.length;j++){
      var r2=rows2[j];
      if(!r2||!r2[0])continue;
      var bname=String(r2[0]||'').trim();
      if(!bname||bname.toUpperCase()==='NOMBRE'||bname.toUpperCase()==='BACKUPS'||bname.toUpperCase()==='BKP')continue;
      result.backups.push({
        name:bname,
        iniTime:String(r2[1]||'').trim(),
        endTime:String(r2[2]||'').trim(),
        duration:String(r2[3]||'').trim(),
        status:String(r2[4]||'').trim(),
        job:String(r2[5]||'').trim()
      });
    }
  }
  // Parsear hoja de Procesos
  if(procSheet){
    var ws3=wb.Sheets[procSheet];
    var rows3=XLSX.utils.sheet_to_json(ws3,{header:1});
    var prcStart=0;
    for(var pi=0;pi<Math.min(rows3.length,6);pi++){
      if(!rows3[pi])continue;
      var pc=rows3[pi].map(function(h){return String(h||'').toUpperCase().trim();});
      if(pc.indexOf('NOMBRE')>=0||pc.indexOf('PROCESO')>=0){prcStart=pi+1;break;}
    }
    for(var k=prcStart;k<rows3.length;k++){
      var r3=rows3[k];
      if(!r3||!r3[0])continue;
      var pname=String(r3[0]||'').trim();
      if(!pname||pname.toUpperCase()==='NOMBRE'||pname.toUpperCase()==='PROCESOS')continue;
      result.processes.push({
        name:pname,
        status:String(r3[1]||'').trim()
      });
    }
  }
  // 4) SMART FALLBACK: si no encontro nada, buscar nombres conocidos en cualquier lugar
  if(!result.pollings.length&&!result.backups.length&&!result.processes.length){
    result=_smartFallbackParse(wb);
  }
  return result;
}
// Parser inteligente: busca servidores/backups/procesos conocidos en cualquier hoja
function _smartFallbackParse(wb){
  var result={pollings:[],backups:[],processes:[]};
  var serverSet={};
  SERVERS.forEach(function(s){serverSet[s.toUpperCase()]=s;});
  var bknSet={};
  BKN.forEach(function(b){bknSet[b.toUpperCase()]=b;});
  var jobSet={};
  JOBS.forEach(function(j){jobSet[j.toUpperCase()]=j;});
  var procSet={};
  PROCS.forEach(function(p){procSet[p.toUpperCase()]=p;});
  wb.SheetNames.forEach(function(sn){
    var ws=wb.Sheets[sn];
    var rows=XLSX.utils.sheet_to_json(ws,{header:1,raw:true});
    for(var ri=0;ri<rows.length;ri++){
      var row=rows[ri];
      if(!row)continue;
      for(var ci=0;ci<row.length;ci++){
        var cellVal=row[ci];
        if(cellVal==null)continue;
        var cellStr=String(cellVal).trim();
        var cellUp=cellStr.toUpperCase();
        // Buscar nombre de servidor conocido
        var matchedServer=null;
        Object.keys(serverSet).forEach(function(sUp){if(cellUp===sUp)matchedServer=serverSet[sUp];});
        if(!matchedServer){
          // Buscar coincidencia parcial (por si esta truncado)
          Object.keys(serverSet).forEach(function(sUp){
            if(sUp.indexOf(cellUp)>=0||cellUp.indexOf(sUp)>=0)matchedServer=serverSet[sUp];
          });
        }
        if(matchedServer){
          // Buscar fase en la misma fila (columnas cercanas)
          var phase=_findPhaseInRow(row,ci);
          if(phase){
            // Buscar hora en la misma fila
            var time=_findTimeInRow(row,ci);
            // Evitar duplicados
            var exists=result.pollings.some(function(p){return p.server===matchedServer&&p.phase===phase;});
            if(!exists){
              result.pollings.push({server:matchedServer,region:getRegion(matchedServer),phase:phase,time:time});
            }
          }
        }
        // Buscar nombre de backup conocido
        var matchedBkp=null;
        Object.keys(bknSet).forEach(function(bUp){if(cellUp===bUp)matchedBkp=bknSet[bUp];});
        if(!matchedBkp){
          Object.keys(bknSet).forEach(function(bUp){
            if(bUp.indexOf(cellUp)>=0||cellUp.indexOf(bUp)>=0)matchedBkp=bknSet[bUp];
          });
        }
        if(matchedBkp){
          var bTime=_findBkpTimesInRow(row,ci);
          var bJob=_findJobInRow(row);
          var existsB=result.backups.some(function(b){return b.name===matchedBkp;});
          if(!existsB){
            result.backups.push({name:matchedBkp,iniTime:bTime.ini,endTime:bTime.end,duration:bTime.dur,status:'',job:bJob});
          }
        }
        // Buscar nombre de proceso conocido
        var matchedProc=null;
        Object.keys(procSet).forEach(function(pUp){if(cellUp===pUp)matchedProc=pUp;});
        if(!matchedProc){
          Object.keys(procSet).forEach(function(pUp){
            if(pUp.indexOf(cellUp)>=0||cellUp.indexOf(pUp)>=0)matchedProc=pUp;
          });
        }
        if(matchedProc){
          // Buscar estado en la misma fila
          var status=_findStatusInRow(row,ci);
          var existsP=result.processes.some(function(p){return p.name===matchedProc;});
          if(!existsP){
            result.processes.push({name:matchedProc,status:status});
          }
        }
      }
    }
  });
  return result;
}
function _findPhaseInRow(row,startCol){
  // Buscar BEGINNING/ENDING/INICIO/FIN/Beginni/Endi en la fila
  for(var c=startCol;c<Math.min(startCol+4,row.length);c++){
    var v=String(row[c]||'').trim().toUpperCase();
    if(v==='BEGINNING'||v==='ENDING'||v==='INICIO'||v==='FIN')return v==='INICIO'||v==='FIN'?(v==='INICIO'?'BEGINNING':'ENDING'):v;
    if(v.indexOf('BEGINN')>=0)return 'BEGINNING';
    if(v.indexOf('END')>=0&&v!=='ENDTIME'&&v!=='enddate')return 'ENDING';
  }
  return null;
}
function _isTimeValue(v){
  if(v==null)return false;
  if(typeof v==='number'){
    // Excel time: fraccion de dia entre 0 y 1, o numero de serie >40000
    if(v>0&&v<1)return true;
    if(v>40000&&v<55000)return true; // fecha Excel
  }
  var s=String(v).trim();
  // Formato HH:MM o HH:MM:SS
  if(/^\d{1,2}:\d{2}(:\d{2})?$/.test(s))return true;
  return false;
}
function _excelTimeToStr(v){
  if(typeof v==='number'){
    if(v>40000){
      // Es una fecha+hora Excel, extraer solo la hora
      var frac=v-Math.floor(v);
      v=frac;
    }
    if(v>=0&&v<1){
      var totalMin=Math.round(v*24*60);
      var h=Math.floor(totalMin/60);
      var m=totalMin%60;
      return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0');
    }
  }
  return String(v).trim();
}
function _findTimeInRow(row,startCol){
  // Buscar un valor que parezca hora en la fila (despues de la fase)
  for(var c=startCol;c<Math.min(startCol+6,row.length);c++){
    var v=row[c];
    if(v==null)continue;
    if(typeof v==='number'&&v>0&&v<1){
      return _excelTimeToStr(v);
    }
    var s=String(v).trim();
    if(/^\d{1,2}:\d{2}(:\d{2})?$/.test(s))return s;
  }
  return '';
}
function _findBkpTimesInRow(row,startCol){
  var ini='',end='',dur='';
  var times=[];
  for(var c=0;c<row.length;c++){
    var v=row[c];
    if(v==null)continue;
    if(typeof v==='number'&&v>0&&v<1){
      times.push({col:c,val:v,str:_excelTimeToStr(v)});
      continue;
    }
    var s=String(v).trim();
    if(/^\d{1,2}:\d{2}(:\d{2})?$/.test(s)){
      times.push({col:c,val:0,str:s});
    }
  }
  if(times.length>=1)ini=times[0].str;
  if(times.length>=2)end=times[1].str;
  if(times.length>=3)dur=times[2].str;
  return {ini:ini,end:end,dur:dur};
}
function _findJobInRow(row){
  var jobSet={};
  JOBS.forEach(function(j){jobSet[j.toUpperCase()]=j;});
  for(var c=0;c<row.length;c++){
    var v=String(row[c]||'').trim().toUpperCase();
    if(jobSet[v])return jobSet[v];
  }
  return '';
}
function _findStatusInRow(row,startCol){
  for(var c=startCol;c<Math.min(startCol+4,row.length);c++){
    var v=String(row[c]||'').trim().toUpperCase();
    if(v==='OK'||v==='ERROR'||v==='COMPLETADO'||v==='EN PROGRESO'||v==='PENDIENTE')return v;
  }
  return '';
}
function showImportPreview(parsed,fileName){
  var pCount=parsed.pollings.length;
  var bCount=parsed.backups.length;
  var prCount=parsed.processes.length;
  // Build preview HTML
  var h='<div style="padding:8px 0">';
  h+='<p style="margin-bottom:14px;color:var(--gray-700);font-size:13px;line-height:1.5">Se leyó el archivo <b>'+escHtml(fileName)+'</b>. Los siguientes datos se <b>agregaran</b> al dia <b>'+fmt(currentDate)+'</b>:</p>';
  h+='<div style="background:var(--gray-50);border:1px solid var(--gray-200);border-radius:8px;padding:12px 16px;margin-bottom:14px">';
  h+='<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;font-size:13px">';
  if(pCount)h+='<div><b style="color:#6A0DAD">'+pCount+'</b> pollings</div>';
  if(bCount)h+='<div><b style="color:#6A0DAD">'+bCount+'</b> backups</div>';
  if(prCount)h+='<div><b style="color:#6A0DAD">'+prCount+'</b> procesos</div>';
  if(!pCount&&!bCount&&!prCount)h+='<div>No se encontraron datos</div>';
  h+='</div></div>';
  // Show mini preview tables
  if(pCount){
    h+='<div style="margin-bottom:10px"><div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px">Pollings</div>';
    h+='<div style="max-height:120px;overflow-y:auto;border:1px solid var(--gray-200);border-radius:6px;font-size:11px">';
    h+='<table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Servidor</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Fase</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Hora</th></tr></thead><tbody>';
    parsed.pollings.forEach(function(p){
      h+='<tr><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(p.server)+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(p.phase)+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(p.time||'—')+'</td></tr>';
    });
    h+='</tbody></table></div></div>';
  }
  if(bCount){
    h+='<div style="margin-bottom:10px"><div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px">Backups</div>';
    h+='<div style="max-height:120px;overflow-y:auto;border:1px solid var(--gray-200);border-radius:6px;font-size:11px">';
    h+='<table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Nombre</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Ini</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Fin</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Estado</th></tr></thead><tbody>';
    parsed.backups.forEach(function(b){
      h+='<tr><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(b.name)+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(b.iniTime||'—')+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(b.endTime||'—')+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(b.status||'—')+'</td></tr>';
    });
    h+='</tbody></table></div></div>';
  }
  if(prCount){
    h+='<div style="margin-bottom:10px"><div style="font-size:12px;font-weight:600;color:var(--gray-500);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px">Procesos</div>';
    h+='<div style="max-height:120px;overflow-y:auto;border:1px solid var(--gray-200);border-radius:6px;font-size:11px">';
    h+='<table style="width:100%;border-collapse:collapse"><thead><tr><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Nombre</th><th style="padding:4px 8px;background:var(--gray-100);text-align:left;font-size:10px">Estado</th></tr></thead><tbody>';
    parsed.processes.forEach(function(p){
      h+='<tr><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(p.name)+'</td><td style="padding:3px 8px;border-top:1px solid var(--gray-100)">'+escHtml(p.status||'—')+'</td></tr>';
    });
    h+='</tbody></table></div></div>';
  }
  // Warning
  h+='<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;margin-top:6px">';
  h+='<div style="font-size:12px;font-weight:600;color:#92400e;margin-bottom:4px">Importante</div>';
  h+='<ul style="font-size:12px;color:#92400e;padding-left:16px;margin:0;line-height:1.6">';
  h+='<li>Los datos se <b>agregan</b> a los existentes (no se reemplazan)</li>';
  h+='<li>Si un servidor de polling ya existe, se actualiza la hora</li>';
  h+='</ul></div>';
  h+='</div>';
  document.getElementById('modalTitle').textContent='Importar desde XLSX';
  document.getElementById('modalBody').innerHTML=h;
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal();_pendingImport=null">Cancelar</button><button class="btn btn-primary" onclick="executeImport()">Importar datos</button>';
  openModal();
}
function executeImport(){
  if(!_pendingImport){toast('No hay datos pendientes');return;}
  var parsed=_pendingImport;
  _pendingImport=null;
  var day=getDay(currentDate);
  // Import pollings: merge by server+phase
  parsed.pollings.forEach(function(p){
    // Remove existing entry for same server+phase
    day.pollings=day.pollings.filter(function(x){return!(x.server===p.server&&x.phase===p.phase);});
    day.pollings.push({id:uid(),server:p.server,region:p.region||getRegion(p.server),phase:p.phase,date:currentDate,time:p.time||'',note:null,shift:currentUser?currentUser.shiftKey:'',user:currentUser?currentUser.username:''});
  });
  // Import backups: append
  parsed.backups.forEach(function(b){
    day.backups.push({id:uid(),name:b.name,iniDate:currentDate,iniTime:b.iniTime||'',endDate:currentDate,endTime:b.endTime||'',duration:b.duration||'',status:b.status||'',job:b.job||'',shift:currentUser?currentUser.shiftKey:'',user:currentUser?currentUser.username:''});
  });
  // Import processes: append (or update if same name exists)
  parsed.processes.forEach(function(p){
    var existing=day.processes.find(function(x){return x.name===p.name;});
    if(existing){
      if(p.status)existing.status=p.status;
    }else{
      day.processes.push({id:uid(),name:p.name,status:p.status||'',shift:currentUser?currentUser.shiftKey:'',user:currentUser?currentUser.username:''});
    }
  });
  saveStore();closeModal();render();
  var total=parsed.pollings.length+parsed.backups.length+parsed.processes.length;
  toast('Se importaron '+total+' registro(s)');
}

// ===== IMPORT HISTORICOS (XLSX a fechas correspondientes) =====
var MN_ES=['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
function _extractDateFromFilename(fileName){
  // Pattern: bitacora_2025-01-15.xlsx or bitacora_2025-01-15
  var m=fileName.match(/(\d{4})-(\d{2})-(\d{2})/);
  if(m){
    var y=parseInt(m[1]),mo=parseInt(m[2]),d=parseInt(m[3]);
    if(mo>=1&&mo<=12&&d>=1&&d<=31){
      return y+'-'+String(mo).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    }
  }
  // Pattern: 15-01-2025 or 15/01/2025
  m=fileName.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})/);
  if(m){
    var dd2=parseInt(m[1]),mm2=parseInt(m[2]),yy2=parseInt(m[3]);
    if(dd2>=1&&dd2<=31&&mm2>=1&&mm2<=12&&yy2>=2020&&yy2<=2030){
      return yy2+'-'+String(mm2).padStart(2,'0')+'-'+String(dd2).padStart(2,'0');
    }
  }
  // Pattern: "10 JULIO 2026" o "10 de Julio de 2026" (mes en texto espanol)
  m=fileName.match(/(\d{1,2})\s*(?:de\s*)?([A-Za-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00c1\u00c9\u00cd\u00d3\u00da\u00f1\u00d1]+)\s*(?:de\s*)?(\d{4})/i);
  if(m){
    var dayNum=parseInt(m[1]);
    var monthName=m[2];
    var yearNum=parseInt(m[3]);
    var mIdx=MN_ES.findIndex(function(n){return n.toLowerCase()===monthName.toLowerCase();});
    if(mIdx>=0&&dayNum>=1&&dayNum<=31&&yearNum>=2020&&yearNum<=2030){
      return yearNum+'-'+String(mIdx+1).padStart(2,'0')+'-'+String(dayNum).padStart(2,'0');
    }
  }
  return null;
}
function _extractDateFromSheetHeader(rows){
  // Try rows like "POLLINGS - 14 de Julio 2026" or "BACKUPS - 14 de Julio 2026"
  for(var i=0;i<Math.min(rows.length,5);i++){
    var txt=String(rows[i][0]||'');
    // Pattern: "WORD - 14 de Julio 2026" or "WORD - 14 de Julio 2026"
    var m=txt.match(/(\d{1,2})\s+de\s+([A-Za-záéíóúÁÉÍÓÚñÑ]+)\s+(\d{4})/i);
    if(m){
      var day=parseInt(m[1]);
      var monthStr=m[2];
      var year=parseInt(m[3]);
      var monthIdx=MN_ES.findIndex(function(n){return n.toLowerCase()===monthStr.toLowerCase();});
      if(monthIdx>=0&&day>=1&&day<=31){
        return year+'-'+String(monthIdx+1).padStart(2,'0')+'-'+String(day).padStart(2,'0');
      }
    }
  }
  return null;
}
function handleHistoricImport(input){
  if(!input||!input.files||!input.files.length)return;
  if(typeof XLSX==='undefined'){toast('Libreria XLSX no cargada');input.value='';return;}
  if(!isAdmin()){toast('Solo admin puede importar históricos');input.value='';return;}
  var files=Array.from(input.files);
  input.value='';
  // Process each file
  var results=[]; // {fileName, dateKey, parsed, error}
  var pending=files.length;
  files.forEach(function(file){
    var reader=new FileReader();
    reader.onload=function(e){
      try{
        var data=new Uint8Array(e.target.result);
        var wb=XLSX.read(data,{type:'array'});
        var parsed=parseXLSXWorkbook(wb);
        if(!parsed.pollings.length&&!parsed.backups.length&&!parsed.processes.length){
          // Generar info de debug: hojas y primeras filas
          var debugInfo='Sin datos reconocibles. Hojas: '+wb.SheetNames.join(', ');
          wb.SheetNames.forEach(function(sn){
            var sr=XLSX.utils.sheet_to_json(wb.Sheets[sn],{header:1});
            var preview=sr.slice(0,4).map(function(row){return (row||[]).map(function(c){return String(c||'').substring(0,30);}).join(' | ');}).join('; ');
            debugInfo+=' \\n['+sn+']: '+preview;
          });
          results.push({fileName:file.name,dateKey:null,parsed:null,error:debugInfo});
          pending--;if(pending===0)_showHistoricResults(results);
          return;
        }
        // Try extract date from filename first
        var dateKey=_extractDateFromFilename(file.name);
        // If not found, try from sheet NAME (e.g. "15-02-2023")
        if(!dateKey){
          for(var si=0;si<wb.SheetNames.length;si++){
            dateKey=_extractDateFromFilename(wb.SheetNames[si]);
            if(dateKey)break;
          }
        }
        // If not found, try from sheet header content
        if(!dateKey){
          var sheetNames=wb.SheetNames;
          for(var s=0;s<sheetNames.length;s++){
            var ws=wb.Sheets[sheetNames[s]];
            var rows=XLSX.utils.sheet_to_json(ws,{header:1});
            dateKey=_extractDateFromSheetHeader(rows);
            if(dateKey)break;
          }
        }
        if(!dateKey){
          results.push({fileName:file.name,dateKey:null,parsed:parsed,error:'No se pudo detectar la fecha del archivo'});
        }else{
          results.push({fileName:file.name,dateKey:dateKey,parsed:parsed,error:null});
        }
      }catch(err){
        results.push({fileName:file.name,dateKey:null,parsed:null,error:err.message});
      }
      pending--;if(pending===0)_showHistoricResults(results);
    };
    reader.readAsArrayBuffer(file);
  });
}
function _showHistoricResults(results){
  var needDate=results.filter(function(r){return r.parsed&&!r.dateKey;});
  var valid=results.filter(function(r){return r.dateKey&&r.parsed;});
  var errors=results.filter(function(r){return r.error;});
  // Si no hay nada util, mostrar error detallado
  if(!valid.length&&!needDate.length){
    var eh='<div style="padding:8px 0">';
    eh+='<div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:12px 16px;font-size:12px;color:#991B1B">';
    eh+='<div style="font-weight:700;margin-bottom:8px">No se pudieron importar los archivos</div>';
    errors.forEach(function(r){
      var errMsg=escHtml(r.error).replace(/\\\\n/g,'<br>');
      eh+='<div style="margin-bottom:6px"><b>'+escHtml(r.fileName)+'</b>: '+errMsg+'</div>';
    });
    eh+='<div style="margin-top:10px;padding-top:8px;border-top:1px solid #FECACA;color:#7F1D1D">';
    eh+='<div style="font-weight:600;margin-bottom:4px">Formatos aceptados:</div>';
    eh+='<ul style="padding-left:16px;margin:0;line-height:1.7">';
    eh+='<li>Archivos exportados por esta app (nombre: <code>bitacora_YYYY-MM-DD.xlsx</code>)</li>';
    eh+='<li>Archivos con hojas llamadas Pollings, Backups, Procesos</li>';
    eh+='<li>Archivos con columnas: Servidor / Region / Fase / Hora</li>';
    eh+='<li>La fecha se detecta del nombre del archivo o del encabezado de la hoja</li>';
    eh+='</ul></div></div></div>';
    document.getElementById('modalTitle').textContent='Importar históricos';
    document.getElementById('modalBody').innerHTML=eh;
    document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>';
    openModal();
    return;
  }
  var h='<div style="padding:8px 0">';
  var totalValid=valid.length+needDate.length;
  h+='<p style="margin-bottom:14px;color:var(--gray-700);font-size:13px;line-height:1.5">Se leyeron <b>'+results.length+'</b> archivo(s). <b>'+totalValid+'</b> tienen datos reconocibles.</p>';
  // Tabla de archivos
  h+='<div style="max-height:200px;overflow-y:auto;border:1px solid var(--gray-200);border-radius:8px;margin-bottom:14px">';
  h+='<table style="width:100%;border-collapse:collapse;font-size:12px">';
  h+='<thead><tr><th style="padding:6px 10px;background:var(--gray-100);text-align:left;position:sticky;top:0">Archivo</th><th style="padding:6px 10px;background:var(--gray-100);text-align:left;position:sticky;top:0">Fecha</th><th style="padding:6px 10px;background:var(--gray-100);text-align:center;position:sticky;top:0">Polls</th><th style="padding:6px 10px;background:var(--gray-100);text-align:center;position:sticky;top:0">BKPs</th><th style="padding:6px 10px;background:var(--gray-100);text-align:center;position:sticky;top:0">Procs</th></tr></thead><tbody>';
  valid.forEach(function(r){
    var pC=r.parsed.pollings.length;var bC=r.parsed.backups.length;var prC=r.parsed.processes.length;
    h+='<tr><td style="padding:4px 10px;border-top:1px solid var(--gray-100);max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+escHtml(r.fileName)+'">'+escHtml(r.fileName)+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);font-weight:600;color:var(--emerald-700)">'+fmt(r.dateKey)+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center">'+pC+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center">'+bC+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center">'+prC+'</td></tr>';
  });
  // Archivos que tienen datos pero sin fecha - mostrar con input de fecha
  needDate.forEach(function(r,idx){
    var pC=r.parsed.pollings.length;var bC=r.parsed.backups.length;var prC=r.parsed.processes.length;
    var inputId='histDate_'+idx;
    h+='<tr style="background:#FFFBEB"><td style="padding:4px 10px;border-top:1px solid var(--gray-100);max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="'+escHtml(r.fileName)+'">'+escHtml(r.fileName)+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100)"><input type="date" id="'+inputId+'" class="hist-date-input" value="" style="padding:3px 6px;border:1px solid var(--gray-300);border-radius:4px;font-size:12px;width:130px"></td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center;font-weight:600;color:#92400e">'+pC+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center;font-weight:600;color:#92400e">'+bC+'</td>';
    h+='<td style="padding:4px 10px;border-top:1px solid var(--gray-100);text-align:center;font-weight:600;color:#92400e">'+prC+'</td></tr>';
  });
  h+='</tbody></table></div>';
  if(needDate.length>0){
    h+='<div style="background:#FFFBEB;border:1px solid #fde68a;border-radius:8px;padding:8px 12px;margin-bottom:14px;font-size:11px;color:#92400e">';
    h+='<b>'+needDate.length+' archivo(s) en amarillo</b>: no se detectó la fecha. Seleccioná la fecha manualmente en cada fila.';
    h+='</div>';
  }
  if(errors.length){
    h+='<div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:8px;padding:8px 12px;margin-bottom:14px;font-size:11px;color:#991B1B">';
    errors.forEach(function(r){
      h+='<div><b>'+escHtml(r.fileName)+'</b>: '+escHtml(r.error)+'</div>';
    });
    h+='</div>';
  }
  h+='<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:10px 14px;margin-bottom:4px">';
  h+='<div style="font-size:12px;font-weight:600;color:#92400e;margin-bottom:4px">Importante</div>';
  h+='<ul style="font-size:12px;color:#92400e;padding-left:16px;margin:0;line-height:1.6">';
  h+='<li>Los datos se <b>agregan</b> a los existentes en cada fecha (no se reemplazan)</li>';
  h+='<li>Si un servidor de polling ya existe para esa fecha, se actualiza la hora</li>';
  h+='<li>Cada fecha se guarda individualmente en GitHub</li>';
  h+='</ul></div>';
  h+='</div>';
  document.getElementById('modalTitle').textContent='Importar históricos';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal();_pendingHistoric=null">Cancelar</button><button class="btn btn-primary" onclick="_confirmHistoricImport('+needDate.length+')">Importar todo</button>';
  // Guardar referencias
  _pendingHistoricValid=valid;
  _pendingHistoricNeedDate=needDate;
  openModal();
}
var _pendingHistoricValid=null;
var _pendingHistoricNeedDate=null;
function _confirmHistoricImport(needDateCount){
  var items=[];
  // Los que ya tienen fecha
  if(_pendingHistoricValid)items=items.concat(_pendingHistoricValid);
  // Los que necesitan fecha manual
  if(_pendingHistoricNeedDate&&needDateCount>0){
    for(var i=0;i<needDateCount;i++){
      var input=document.getElementById('histDate_'+i);
      var dateVal=input?input.value:'';
      if(!dateVal){toast('Seleccioná la fecha para todos los archivos en amarillo');return;}
      var r=_pendingHistoricNeedDate[i];
      items.push({fileName:r.fileName,dateKey:dateVal,parsed:r.parsed,error:null});
    }
  }
  _pendingHistoricValid=null;
  _pendingHistoricNeedDate=null;
  if(!items.length){toast('No hay datos para importar');return;}
  _pendingHistoric=items;
  _execHistoricImport();
}
function _execHistoricImport(){
  if(!_pendingHistoric||!_pendingHistoric.length){toast('No hay datos pendientes');return;}
  var items=_pendingHistoric;
  _pendingHistoric=null;
  // Show progress
  var h='<div style="padding:16px 0;text-align:center">';
  h+='<div style="font-size:14px;font-weight:600;color:var(--gray-700);margin-bottom:12px">Importando...</div>';
  h+='<div id="historicProgress" style="font-size:12px;color:var(--gray-500);line-height:1.8"></div>';
  h+='</div>';
  document.getElementById('modalBody').innerHTML=h;
  document.getElementById('modalFooter').innerHTML='';
  var idx=0;
  var totalFiles=items.length;
  var totalRecords=0;
  var savedDates=[];
  function processNext(){
    if(idx>=totalFiles){
      // Done - save all to localStorage
      try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
      // Now push each date to GitHub sequentially
      pushDatesToGitHub(savedDates,0,function(){
        var finalH='<div style="padding:12px 0;text-align:center">';
        finalH+='<div style="font-size:40px;margin-bottom:8px">✅</div>';
        finalH+='<div style="font-size:14px;font-weight:600;color:var(--gray-800);margin-bottom:6px">Importación completada</div>';
        finalH+='<div style="font-size:13px;color:var(--gray-500)">'+totalFiles+' archivo(s) procesados, '+totalRecords+' registros importados</div>';
        finalH+='<div style="margin-top:10px;font-size:12px;color:var(--gray-400)">Las fechas se navegan con el calendario</div>';
        finalH+='</div>';
        document.getElementById('modalBody').innerHTML=finalH;
        document.getElementById('modalFooter').innerHTML='<button class="btn btn-primary" onclick="closeModal();render()">Listo</button>';
        render();
        toast('Históricos importados: '+totalRecords+' registros');
      });
      return;
    }
    var item=items[idx];
    var dateKey=item.dateKey;
    var parsed=item.parsed;
    var progEl=document.getElementById('historicProgress');
    if(progEl)progEl.textContent='Procesando ('+(idx+1)+'/'+totalFiles+'): '+item.fileName;
    var day=getDay(dateKey);
    var recCount=0;
    // Import pollings: merge by server+phase
    parsed.pollings.forEach(function(p){
      day.pollings=day.pollings.filter(function(x){return!(x.server===p.server&&x.phase===p.phase);});
      day.pollings.push({id:uid(),server:p.server,region:p.region||getRegion(p.server),phase:p.phase,date:dateKey,time:p.time||'',note:null,shift:'',user:'import'});
      recCount++;
    });
    // Import backups: append
    parsed.backups.forEach(function(b){
      day.backups.push({id:uid(),name:b.name,iniDate:dateKey,iniTime:b.iniTime||'',endDate:dateKey,endTime:b.endTime||'',duration:b.duration||'',status:b.status||'',job:b.job||'',shift:'',user:'import'});
      recCount++;
    });
    // Import processes: append or update
    parsed.processes.forEach(function(p){
      var existing=day.processes.find(function(x){return x.name===p.name;});
      if(existing){if(p.status)existing.status=p.status;}
      else{day.processes.push({id:uid(),name:p.name,status:p.status||'',shift:'',user:'import'});recCount++;}
    });
    totalRecords+=recCount;
    savedDates.push(dateKey);
    idx++;
    // Small delay to let UI update
    setTimeout(processNext,50);
  }
  processNext();
}
function pushDatesToGitHub(dates,idx,cb){
  if(idx>=dates.length){cb();return;}
  var dateKey=dates[idx];
  setSyncStatus('saving');
  ghPushDay(dateKey,store[dateKey]).then(function(){
    console.log('[historic] Guardado en GitHub:',dateKey);
    idx++;
    setTimeout(function(){pushDatesToGitHub(dates,idx,cb);},300);
  }).catch(function(e){
    console.warn('[historic] Error guardando',dateKey,e);
    setSyncStatus('error','Error guardando '+dateKey);
    idx++;
    setTimeout(function(){pushDatesToGitHub(dates,idx,cb);},300);
  });
}

// Calendar
function toggleCalendar(){const el=document.getElementById('calPopup');if(el.style.display==='none'){renderCalendar();el.style.display='block';}else el.style.display='none';}
function renderCalendar(){const d=new Date(currentDate+'T12:00:00');calMonth=d.getMonth();calYear=d.getFullYear();drawCalendar();}
function drawCalendar(){const el=document.getElementById('calPopup');const first=new Date(calYear,calMonth,1);const last=new Date(calYear,calMonth+1,0);const startDay=(first.getDay()+6)%7;const today=new Date();today.setHours(12,0,0,0);const sel=new Date(currentDate+'T12:00:00');let h='<div class="cal-header"><button class="btn-icon" onclick="event.stopPropagation();calNav(-1)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></button><span>'+MN[calMonth]+' '+calYear+'</span><button class="btn-icon" onclick="event.stopPropagation();calNav(1)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg></button></div><div class="cal-grid">';DN.forEach(d=>h+='<div class="day-name">'+d+'</div>');for(let i=0;i<startDay;i++){const dd=new Date(calYear,calMonth,-(startDay-i-1));h+='<div class="day other" onclick="calClick('+calYear+','+(calMonth-1)+','+dd.getDate()+')">'+dd.getDate()+'</div>';}for(let i=1;i<=last.getDate();i++){const ds=calYear+'-'+String(calMonth+1).padStart(2,'0')+'-'+String(i).padStart(2,'0');const isT=today.getFullYear()===calYear&&today.getMonth()===calMonth&&today.getDate()===i;const isS=sel.getFullYear()===calYear&&sel.getMonth()===calMonth&&sel.getDate()===i;const has=!!store[ds];const hasErr=has&&store[ds].backups&&store[ds].backups.some(b=>b.status&&(b.status.includes('Fail')||b.status.includes('SUSP')));h+='<div class="day'+(isT?' today':'')+(isS?' selected':'')+(has?(hasErr?' has-data has-error':' has-data'):'')+'" onclick="calClick('+calYear+','+calMonth+','+i+')">'+i+'</div>';}const rem=42-startDay-last.getDate();for(let i=1;i<=rem;i++)h+='<div class="day other" onclick="calClick('+calYear+','+(calMonth+1)+','+i+')">'+i+'</div>';h+='</div>';el.innerHTML=h;}
function calNav(d){calMonth+=d;if(calMonth>11){calMonth=0;calYear++;}if(calMonth<0){calMonth=11;calYear--;}drawCalendar();}
function calClick(y,m,d){const dt=new Date(y,m,d);currentDate=dt.toISOString().split('T')[0];SEARCH.value='';document.getElementById('calPopup').style.display='none';render();}
document.addEventListener('click',e=>{if(!e.target.closest('#dateDisplay')&&!e.target.closest('.cal-popup'))document.getElementById('calPopup').style.display='none';});

// Modals
// Admin gate: if day is locked, non-admin sees info modal, admin sees reason modal
function _adminGate(actionFn){
  if(!isDayLocked(currentDate)){actionFn();return;}
  if(!isAdmin()){showLockedModal();return;}
  _pendingAdminAction=actionFn;showLockedModal();
}
function showLockedModal(){
  if(isAdmin()){
    // Admin: ask for reason to allow editing
    document.getElementById('lockedModalBody').innerHTML=
      '<p style="color:var(--gray-600);font-size:13px;line-height:1.5;margin-bottom:12px">Este dia esta cerrado. Como administrador podes editarlo, pero se registrara la reapertura.</p>'+
      '<div class="form-group"><label>Motivo de reapertura (obligatorio)</label><textarea id="reopenReason" rows="3" placeholder="Ingrese el motivo por el cual necesita editar este dia cerrado..." style="width:100%;font-size:13px;border:1px solid var(--gray-300);border-radius:6px;padding:8px;resize:vertical;min-height:60px"></textarea></div>';
    document.getElementById('lockedModalFooter').innerHTML=
      '<button class="btn btn-outline" onclick="_cancelReopen()">Cancelar</button><button class="btn btn-primary" onclick="_confirmReopen()">Continuar</button>';
    document.getElementById('lockedModal').classList.add('show');
  } else {
    // Operator: just inform
    document.getElementById('lockedModalBody').innerHTML=
      '<div style="text-align:center;padding:10px 0">'+
      '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--red-500)" stroke-width="2" style="margin-bottom:12px"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>'+
      '<h3 style="font-size:16px;font-weight:700;color:var(--red-600);margin-bottom:6px">DIA CERRADO</h3>'+
      '<p style="color:var(--gray-600);font-size:13px">Solo un administrador puede modificar este dia.</p></div>';
    document.getElementById('lockedModalFooter').innerHTML=
      '<button class="btn btn-primary" onclick="closeLockedModal()">Entendido</button>';
    document.getElementById('lockedModal').classList.add('show');
  }
}
function _cancelReopen(){_pendingAdminAction=null;closeLockedModal();}
function _confirmReopen(){
  var reason=document.getElementById('reopenReason').value.trim();
  if(!reason){toast('El motivo es obligatorio');document.getElementById('reopenReason').focus();return;}
  // Log audit
  var day=getDay(currentDate);
  if(!day.audit)day.audit=[];
  var now=new Date();
  var ts=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0');
  day.audit.push({type:'reapertura',user:currentUser.username,timestamp:ts,reason:reason});
  saveStore();
  closeLockedModal();
  // Execute the pending action
  if(_pendingAdminAction){var fn=_pendingAdminAction;_pendingAdminAction=null;fn();}
}
function closeLockedModal(){document.getElementById('lockedModal').classList.remove('show');}
function openModal(){document.getElementById('modalOverlay').classList.add('show');}
function closeModal(){var m=document.querySelector('#modalOverlay > .modal');if(m){m.removeAttribute('data-notif-wide');m.style.maxWidth='';}document.getElementById('modalOverlay').classList.remove('show');}

function openPollingModal(server){
  _adminGate(function(){
    if(server){var day=getDay(currentDate);var es=day.pollings.filter(function(p){return p.server===server;});var srvShift=es.length?(es[0].shift||null):null;if(!_canEdit(srvShift)){toast('No podes editar entries de otro turno');return;}}
    _openPollingModalInner(server);
  });
}
function _openPollingModalInner(server){
  const day=getDay(currentDate);const isEdit=!!server;
  let beg='',end='';
  if(isEdit){const es=day.pollings.filter(p=>p.server===server);const b=es.find(e=>e.phase==='BEGINNING');const e=es.find(e=>e.phase==='ENDING');beg=b?b.time:'';end=e?e.time:'';}
  document.getElementById('modalTitle').textContent=isEdit?'Editar Polling':'Nuevo Polling';
  document.getElementById('modalBody').innerHTML='<div class="form-group"><label>Servidor</label><select id="mSrv">'+SERVERS.map(s=>'<option value="'+s+'"'+(s===server?' selected':'')+'>'+s+'</option>').join('')+'</select></div><div class="form-row"><div class="form-group"><label>Hora Inicio</label><input type="time" lang="es-AR" id="mBeg" value="'+beg+'"></div><div class="form-group"><label>Hora Fin</label><input type="time" lang="es-AR" id="mEnd" value="'+end+'"></div></div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cancelar</button><button class="btn btn-primary" onclick="savePolling('+(isEdit?"'"+server+"'":"null")+')">'+(isEdit?'Actualizar':'Guardar')+'</button>';
  openModal();
}
function savePolling(old){
  const day=getDay(currentDate);const srv=document.getElementById('mSrv').value;
  const beg=document.getElementById('mBeg').value;const end=document.getElementById('mEnd').value;
  if(old)day.pollings=day.pollings.filter(p=>p.server!==old);
  // If server was changed and new server already has entries, remove them first to avoid duplicates
  if(old&&srv!==old){day.pollings=day.pollings.filter(p=>p.server!==srv);}
  var _sk=currentUser?currentUser.shiftKey:'';
  var _u=currentUser?currentUser.username:'';
  if(beg)day.pollings.push({id:uid(),server:srv,region:getRegion(srv),phase:'BEGINNING',date:currentDate,time:beg,note:null,shift:_sk,user:_u});
  if(end)day.pollings.push({id:uid(),server:srv,region:getRegion(srv),phase:'ENDING',date:currentDate,time:end,note:null,shift:_sk,user:_u});
  if(!beg&&!end){day.pollings.push({id:uid(),server:srv,region:getRegion(srv),phase:'BEGINNING',date:currentDate,time:'',note:'SIN AC',shift:_sk,user:_u});day.pollings.push({id:uid(),server:srv,region:getRegion(srv),phase:'ENDING',date:currentDate,time:'',note:'SIN AC',shift:_sk,user:_u});}
  saveStore();closeModal();render();toast('Guardado');
}
function deletePolling(s){_adminGate(function(){var day=getDay(currentDate);var es=day.pollings.filter(function(p){return p.server===s;});var srvShift=es.length?(es[0].shift||null):null;if(!_canEdit(srvShift)){toast('No podes eliminar entries de otro turno');return;}if(!confirm('Eliminar '+s+'?'))return;day.pollings=day.pollings.filter(function(p){return p.server!==s;});saveStore();render();toast('Eliminado');});}

function openBackupModal(idx,completeOnly){_adminGate(function(){if(idx!==undefined){var day=getDay(currentDate);var b=day.backups[idx];if(b&&!_canEdit(b.shift)&&!_canCompleteBackup(b)){toast('No podes editar entries de otro turno');return;}}_openBackupModalInner(idx,!!completeOnly);});}
function _openBackupModalInner(idx,completeOnly){
  const day=getDay(currentDate);const b=idx!==undefined?day.backups[idx]:null;
  const endDate=b&&b.endDate?b.endDate:currentDate;
  const readOnly=completeOnly?'readonly style="background:var(--gray-100);cursor:default"':'';
  document.getElementById('modalTitle').textContent=completeOnly?'Completar Backup':(b?'Editar Backup':'Nuevo Backup');
  var canEditName=isAdmin()?true:!b;
  var canEditJob=isAdmin()?true:!b;
  document.getElementById('modalBody').innerHTML='<div class="form-row"><div class="form-group"><label>Nombre</label><select id="mBkN" '+(completeOnly||!canEditName?'disabled':'')+'>'+BKN.map(n=>'<option value="'+n+'"'+(b&&b.name===n?' selected':'')+'>'+n+'</option>').join('')+'</select></div><div class="form-group"><label>JOB</label><select id="mBkJ" '+(completeOnly||!canEditJob?'disabled':'')+'><option value="">—</option>'+JOBS.map(j=>'<option value="'+j+'"'+(b&&b.job===j?' selected':'')+'>'+j+'</option>').join('')+'</select></div></div><div class="form-row"><div class="form-group"><label>Fecha Inicio</label><input type="date" id="mBkID" value="'+currentDate+'" onchange="autoCalcBkpDur()" '+(completeOnly?'disabled':'')+'></div><div class="form-group"><label>Hora Inicio</label><input type="time" lang="es-AR" id="mBkI" value="'+(b?b.iniTime||'':'')+'" onchange="autoCalcBkpDur()" '+(completeOnly?'disabled':'')+'></div></div><div class="form-row"><div class="form-group"><label>Fecha Fin</label><input type="date" id="mBkED" value="'+endDate+'" onchange="autoCalcBkpDur()"></div><div class="form-group"><label>Hora Fin</label><input type="time" lang="es-AR" id="mBkE" value="'+(b?b.endTime||'':'')+'" onchange="autoCalcBkpDur()"></div></div><div class="form-row"><div class="form-group"><label>Duracion (auto)</label><input id="mBkD" value="'+(b?b.duration||'':'')+'" placeholder="Se calcula solo" readonly style="background:var(--gray-100);cursor:default"></div><div class="form-group"><label>Estado</label><input id="mBkS" value="'+(b?b.status||'':'')+'" placeholder="OK / Robot Fail"></div></div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cancelar</button><button class="btn btn-primary" onclick="saveBackup('+idx+','+!!completeOnly+')">'+(completeOnly?'Completar':(b?'Actualizar':'Guardar'))+'</button>';
  openModal();
}
function autoCalcBkpDur(){const id=document.getElementById('mBkID').value;const it=document.getElementById('mBkI').value;const ed=document.getElementById('mBkED').value;const et=document.getElementById('mBkE').value;const f=document.getElementById('mBkD');if(!id||!it||!ed||!et){f.value='';return;}const iniMs=new Date(id+'T'+it).getTime();const endMs=new Date(ed+'T'+et).getTime();const d=Math.round((endMs-iniMs)/1000);if(d<0){f.value='';return;}const h=Math.floor(d/3600),m=Math.floor((d%3600)/60);f.value=h+':'+String(m).padStart(2,'0');}
function saveBackup(idx,completeOnly){
  const day=getDay(currentDate);
  if(completeOnly&&idx===undefined){closeModal();return;}
  const endDate=document.getElementById('mBkED').value||currentDate;
  const endTime=document.getElementById('mBkE').value||null;
  const status=document.getElementById('mBkS').value||null;
  let duration=document.getElementById('mBkD').value||null;
  if(completeOnly){
    // Only update end fields, preserve original start data and shift
    var b=day.backups[idx];
    if(endTime){
      var iniMs=new Date((b.iniDate||currentDate)+'T'+(b.iniTime||'00:00')).getTime();
      var endMs=new Date(endDate+'T'+endTime).getTime();
      var d=Math.round((endMs-iniMs)/1000);
      if(d>=0){var h=Math.floor(d/3600),m=Math.floor((d%3600)/60);duration=h+':'+String(m).padStart(2,'0');}
    }
    b.endDate=endDate;b.endTime=endTime;b.duration=duration;b.status=status;
    saveStore();closeModal();render();toast('Backup completado');return;
  }
  const iniDate=document.getElementById('mBkID').value||currentDate;
  const iniTime=document.getElementById('mBkI').value||null;
  if(!duration&&iniDate&&iniTime&&endDate&&endTime){const iniMs=new Date(iniDate+'T'+iniTime).getTime();const endMs=new Date(endDate+'T'+endTime).getTime();const d=Math.round((endMs-iniMs)/1000);if(d>=0){const h=Math.floor(d/3600),m=Math.floor((d%3600)/60);duration=h+':'+String(m).padStart(2,'0');}}
  const o={name:document.getElementById('mBkN').value,iniDate:iniDate,iniTime:iniTime,endDate:endDate,endTime:endTime,job:document.getElementById('mBkJ').value||null,duration:duration,status:status,shift:currentUser?currentUser.shiftKey:'',user:currentUser?currentUser.username:''};
  if(idx!==undefined){o.shift=day.backups[idx].shift||o.shift;day.backups[idx]=o;}else day.backups.push(o);saveStore();closeModal();render();toast('Guardado');
}
function deleteBackup(i){_adminGate(function(){var day=getDay(currentDate);var b=day.backups[i];if(b&&!_canEdit(b.shift)){toast('No podes eliminar entries de otro turno');return;}if(!confirm('Eliminar?'))return;day.backups.splice(i,1);saveStore();render();toast('Eliminado');});}

function openProcessModal(idx){
  _adminGate(function(){if(idx!==undefined){var day=getDay(currentDate);var p=day.processes[idx];if(p&&!_canEdit(p.shift)){toast('No podes editar entries de otro turno');return;}}_openProcessModalInner(idx);});
}
function _openProcessModalInner(idx){
  const day=getDay(currentDate);const p=idx!==undefined?day.processes[idx]:null;
  document.getElementById('modalTitle').textContent=p?'Editar Proceso':'Nuevo Proceso';
  const isNew=!p||!PROCS.includes(p.name);
  document.getElementById('modalBody').innerHTML='<div class="form-group"><label>Proceso</label><select id="mPN"'+(isNew?' onchange="toggleCustomProcess(this.value)"':'')+'>'+PROCS.map(n=>'<option value="'+n+'"'+(p&&p.name===n?' selected':'')+'>'+n+'</option>').join('')+'<option value="__custom__"'+(isNew?' selected':'')+'>+ Crear nuevo...</option></select></div>'+(isNew?'<div class="form-group" id="customProcGroup"><label>Nombre del proceso</label><input type="text" id="mPNCustom" value="'+(p&&!PROCS.includes(p.name)?p.name:'')+'" placeholder="Nombre del nuevo proceso"></div>':'')+'<div class="form-group"><label>Estado</label><select id="mPS">'+STATS.map(s=>'<option value="'+s+'"'+(p&&p.status===s?' selected':'')+'>'+(s||'—')+'</option>').join('')+'</select></div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cancelar</button><button class="btn btn-primary" onclick="saveProcess('+idx+')">'+(p?'Actualizar':'Guardar')+'</button>';
  openModal();
}
function toggleCustomProcess(v){document.getElementById('customProcGroup').style.display=v==='__custom__'?'':'none';}
function saveProcess(idx){
  const day=getDay(currentDate);
  const sel=document.getElementById('mPN').value;
  const name=sel==='__custom__'?document.getElementById('mPNCustom').value.trim():sel;
  if(!name){toast('Escribir nombre del proceso');return;}
  var _sk=currentUser?currentUser.shiftKey:'';
  const o={name:name,status:document.getElementById('mPS').value,shift:_sk,user:currentUser?currentUser.username:''};
  if(idx!==undefined){o.shift=day.processes[idx].shift||_sk;day.processes[idx]=o;}else day.processes.push(o);saveStore();closeModal();render();toast('Guardado');
}
function deleteProcess(i){_adminGate(function(){var day=getDay(currentDate);var p=day.processes[i];if(p&&!_canEdit(p.shift)){toast('No podes eliminar entries de otro turno');return;}if(!confirm('Eliminar?'))return;day.processes.splice(i,1);saveStore();render();toast('Eliminado');});}


// ===== AUTH SYSTEM =====
const USERS={
  STORREZ:{role:'operator',name:'Sebastian Torrez'},
  DDIPINO:{role:'operator',name:'Daniel Di Pino'},
  FGODOY:{role:'operator',name:'Fulgencio Godoy'},
  HNUNEZ:{role:'operator',name:'Humberto Nu\u00f1ez'},
  HMAGARINOS:{role:'operator',name:'Hugo Magari\u00f1os'},
  GCASTELLANI:{role:'operator',name:'Gustavo Castellani'},
  ARIVERO:{role:'admin',name:'Anibal Rivero'},
  OBALDOMIR:{role:'operator',name:'Omar Baldomir'},
  OPERAADMIN:{role:'admin'},
  OPERAWU:{role:'readonly'}
};
let currentUser=null;
let confirmedOperator=null;

// Each operator and which shifts they can work
const OPERATOR_SHIFTS={
  STORREZ:{primary:[{shift:'MANANA',day:'weekday'},{shift:'NOCHE',day:'friday'}],backup:['TARDE','NOCHE']},
  DDIPINO:{primary:[{shift:'MANANA',day:'weekend'}],backup:[]},
  FGODOY:{primary:[{shift:'TARDE',day:'weekday'}],backup:[]},
  HNUNEZ:{primary:[{shift:'TARDE',day:'weekend'}],backup:[]},
  HMAGARINOS:{primary:[{shift:'NOCHE',day:'weekday'}],backup:[]},
  GCASTELLANI:{primary:[{shift:'NOCHE',day:'weekend'}],backup:[]},
  ARIVERO:{primary:[{shift:'NOCHE',day:'friday'}],backup:['TARDE','NOCHE','MANANA']},
  OBALDOMIR:{primary:[],backup:['MANANA','TARDE']}
};

function getDayType(){
  var dow=new Date().getDay();
  if(dow===0||dow===6)return 'weekend';
  if(dow===5)return 'friday';
  return 'weekday';
}
function detectShiftKey(){
  var h=new Date().getHours();
  if(h>=6&&h<14)return 'MANANA';
  if(h>=14&&h<22)return 'TARDE';
  return 'NOCHE';
}
function getOperatorCurrentShift(username){
  var shift=detectShiftKey();
  var dayType=getDayType();
  var asgn=OPERATOR_SHIFTS[username];
  if(!asgn)return {shift:shift,isBackup:false};
  for(var i=0;i<asgn.primary.length;i++){
    if(asgn.primary[i].shift===shift&&asgn.primary[i].day===dayType){
      return {shift:shift,isBackup:false};
    }
  }
  if(asgn.backup.indexOf(shift)>=0){
    return {shift:shift,isBackup:true};
  }
  return {shift:shift,isBackup:false};
}
function getShiftSchedule(sk){
  var schedules={
    MANANA:{label:'06:00 a 14:00',weekday:'Lun a Jue',weekend:'Vie Sab Dom y Feriados'},
    TARDE:{label:'14:00 a 22:00',weekday:'Lun a Jue',weekend:'Vie Sab Dom y Feriados'},
    NOCHE:{label:'22:00 a 06:00',weekday:'Lun a Jue',weekend:'Vie Sab Dom y Feriados'}
  };
  return schedules[sk]||{label:'',weekday:'',weekend:''};
}
function getShiftCssClass(sk){
  return sk==='MANANA'?'shift-manana':sk==='TARDE'?'shift-tarde':sk==='NOCHE'?'shift-noche':'shift-admin';
}

function getOperatorAvailableShifts(username){
  var asgn=OPERATOR_SHIFTS[username];
  if(!asgn)return [];
  var shifts=new Set();
  for(var i=0;i<asgn.primary.length;i++)shifts.add(asgn.primary[i].shift);
  for(var j=0;j<asgn.backup.length;j++)shifts.add(asgn.backup[j]);
  return [...shifts];
}

var _shiftselUser=null;
function showShiftSelector(username){
  var user=USERS[username];
  if(!user)return;
  _shiftselUser=username;
  var shifts=getOperatorAvailableShifts(username);
  document.getElementById('shiftselName').textContent=user.name||username;
  var btns='';
  var icons={MANANA:'\u2600\ufe0f',TARDE:'\ud83c\udf24\ufe0f',NOCHE:'\ud83c\udf19'};
  var times={MANANA:'06:00 a 14:00',TARDE:'14:00 a 22:00',NOCHE:'22:00 a 06:00'};
  var cssClass={MANANA:'sk-manana',TARDE:'sk-tarde',NOCHE:'sk-noche'};
  for(var i=0;i<shifts.length;i++){
    var sk=shifts[i];
    var lbl=SHIFT_LABELS?SHIFT_LABELS[sk]||sk:sk;
    btns+='<button class="shiftsel-btn '+cssClass[sk]+'" onclick="selectShift(\''+sk+'\')"><div><div>'+icons[sk]+' TURNO '+lbl.toUpperCase()+'</div><div class="shiftsel-time">'+times[sk]+'</div></div><span class="shiftsel-arrow">\u203a</span></button>';
  }
  document.getElementById('shiftselBtns').innerHTML=btns;
  document.getElementById('shiftselOverlay').classList.add('show');
}
function selectShift(sk){
  document.getElementById('shiftselOverlay').classList.remove('show');
  enterApp(_shiftselUser,sk);
}
function shiftselBack(){
  document.getElementById('shiftselOverlay').classList.remove('show');
  _shiftselUser=null;
  currentUser=null;
  document.getElementById('loginOverlay').classList.remove('hide');
}

function enterApp(username,forceShift){
  var user=USERS[username];
  if(!user)return;
  var shiftKey=user.role==='admin'?'ADMIN':(forceShift||getOperatorCurrentShift(username).shift);
  currentUser={username:username,role:user.role,shiftKey:shiftKey,name:user.name};
  sessionStorage.setItem('bitacora_user',username);
  sessionStorage.setItem('bitacora_shiftKey',shiftKey);

  if(user.role==='operator'){
    confirmedOperator=user.name||'';
    sessionStorage.setItem('bitacora_operator',confirmedOperator);
  }else{
    confirmedOperator=null;
    sessionStorage.removeItem('bitacora_operator');
  }

  document.getElementById('loginOverlay').classList.add('hide');
  document.getElementById('userBar').style.display='flex';
  document.getElementById('userNameDisplay').textContent=username;
  var badge=document.getElementById('userShiftBadge');
  var lbl=SHIFT_LABELS?SHIFT_LABELS[shiftKey]||shiftKey:shiftKey;
  badge.textContent=user.role==='readonly'?'LECTURA':user.role==='admin'?'ADMIN':'TURNO '+lbl.toUpperCase();
  badge.className='shift-badge '+getShiftCssClass(shiftKey);

  var opEl=document.getElementById('userBarOperator');
  if(confirmedOperator){
    opEl.textContent=confirmedOperator;
    opEl.title=confirmedOperator;
    opEl.style.display='';
  }else{
    opEl.style.display='none';
  }

  if(user.role==='admin'||user.role==='readonly'){
    document.getElementById('adminMenuWrap').style.display='';
    if(isReadOnly()){
      var menuItems=document.querySelectorAll('#adminMenu .menu-item');
      menuItems.forEach(function(btn){
        if(btn.textContent.includes('contrase'))btn.style.display='none';
      });
    }
    if(!isReadOnly())startLivePoll();
    startNovPoll();
  }else{
    document.getElementById('adminMenuWrap').style.display='none';
    stopLivePoll();
    startNovPoll();
  }
  // Chat disponible para todos los usuarios logueados
  document.getElementById('chatFab').style.display='flex';
  if(!isAdmin())document.getElementById('novWrap').style.display='';

  startChatPoll();

  document.getElementById('loginError').textContent='';
  render();
  // Re-sync from GitHub after login to ensure fresh data
  syncFromGitHub();
  novLoad().then(function(){novUpdateBadge();novShowPopup();startNovPoll();});
}

async function doLogin(){
  var u=document.getElementById('loginUser').value.trim().toUpperCase();
  var p=document.getElementById('loginPass').value;
  var user=USERS[u];
  if(!user){
    document.getElementById('loginError').textContent='Usuario o contrasena incorrectos';
    document.getElementById('loginPass').value='';
    return;
  }
  var res=null;
  try{res=await sbRpc('login',{p_user:u,p_pass:p});}
  catch(e){
    document.getElementById('loginError').textContent=(e.status===403?e.message:'No se pudo conectar con el servidor. Reintente.');
    document.getElementById('loginPass').value='';
    return;
  }
  if(res&&res.token){sessionStorage.setItem('bitacora_sess',res.token);_sbExpiredShown=false;
    if(res.role&&USERS[u]){USERS[u].role=res.role;sessionStorage.setItem('bitacora_role',res.role);}}
  if(!res||!res.token){
    document.getElementById('loginError').textContent='Usuario o contrasena incorrectos';
    document.getElementById('loginPass').value='';
    return;
  }
  if(user.role==='operator'){
    var avail=getOperatorAvailableShifts(u);
    if(avail.length===1){
      enterApp(u,avail[0]);
      return;
    }
    if(avail.length>1){
      document.getElementById('loginOverlay').classList.add('hide');
      showShiftSelector(u);
      return;
    }
    if(avail.length===0){
      document.getElementById('loginError').textContent='No tiene turnos asignados';
      return;
    }
  }
  enterApp(u);
}

function doLogout(){
  var day=store[currentDate];
  var sk=currentUser?(currentUser.shiftKey||'ADMIN'):'';
  var hasCierre=day&&day.handovers&&day.handovers.some(h=>h.shift===sk);
  if(!hasCierre&&currentUser&&currentUser.role==='operator'){
    if(!confirm('ATENCION: No ha realizado el Pase de Turno. Esta accion es OBLIGATORIA.\n\nDesea salir de todas formas?')){
      return;
    }
  }
  currentUser=null;
  confirmedOperator=null;
  stopLivePoll();
  stopNovPoll();
  stopChatPoll();
  document.getElementById('chatFab').style.display='none';
  document.getElementById('chatPanel').classList.remove('show');
  _chatOpen=false;
  var _oldTok=_sbTok();if(_oldTok){sbRpc('logout',{p_token:_oldTok}).catch(function(){});}
  sessionStorage.removeItem('bitacora_sess');
  sessionStorage.removeItem('bitacora_role');
  sessionStorage.removeItem('bitacora_user');
  sessionStorage.removeItem('bitacora_operator');
  sessionStorage.removeItem('bitacora_shiftKey');
  document.getElementById('loginOverlay').classList.remove('hide');
  document.getElementById('shiftselOverlay').classList.remove('show');
  _shiftselUser=null;
  document.getElementById('userBar').style.display='none';
  document.getElementById('adminMenuWrap').style.display='none';
  document.getElementById('userBarOperator').style.display='none';
  document.getElementById('loginUser').value='';
  document.getElementById('loginPass').value='';
}
function checkSession(){
  try{var _r=sessionStorage.getItem('bitacora_role'),_u=sessionStorage.getItem('bitacora_user');if(_r&&_u&&USERS[_u])USERS[_u].role=_r;}catch(e){}
  var u=sessionStorage.getItem('bitacora_user');
  if(u&&USERS[u]&&_sbTok()){
    var savedShiftKey=sessionStorage.getItem('bitacora_shiftKey')||'ADMIN';
    currentUser={username:u,role:USERS[u].role,shiftKey:savedShiftKey,name:USERS[u].name};
    document.getElementById('loginOverlay').classList.add('hide');
    var savedOp=sessionStorage.getItem('bitacora_operator');
    if(savedOp){confirmedOperator=savedOp;}
    else if(USERS[u].role==='operator'){confirmedOperator=USERS[u].name||'';}
    else{confirmedOperator=null;}
    document.getElementById('userBar').style.display='flex';
    document.getElementById('userNameDisplay').textContent=u;
    var badge=document.getElementById('userShiftBadge');
    var lbl=SHIFT_LABELS?SHIFT_LABELS[savedShiftKey]||savedShiftKey:savedShiftKey;
    badge.textContent=USERS[u].role==='readonly'?'LECTURA':USERS[u].role==='admin'?'ADMIN':'TURNO '+lbl.toUpperCase();
    badge.className='shift-badge '+getShiftCssClass(savedShiftKey);
    var opEl=document.getElementById('userBarOperator');
    if(confirmedOperator){
      opEl.textContent=confirmedOperator;
      opEl.title=confirmedOperator;
      opEl.style.display='';
    }else{
      opEl.style.display='none';
    }
    if(USERS[u].role==='admin'||USERS[u].role==='readonly'){
      document.getElementById('adminMenuWrap').style.display='';
      if(USERS[u].role==='readonly'){
        var menuItems=document.querySelectorAll('#adminMenu .menu-item');
        menuItems.forEach(function(btn){if(btn.textContent.includes('contrase'))btn.style.display='none';});
      }
      if(USERS[u].role==='admin')startLivePoll();
    }else{
      document.getElementById('adminMenuWrap').style.display='none';
      stopLivePoll();
    }
    // Chat disponible para todos los usuarios logueados
    document.getElementById('chatFab').style.display='flex';

    startChatPoll();
    // Novedades: mostrar boton y arrancar polling para no-admin
    if(!isAdmin()){
      document.getElementById('novWrap').style.display='';
    }
    novLoad().then(function(){novUpdateBadge();novShowPopup();startNovPoll();});
  }
}
document.getElementById('loginPass').addEventListener('keydown',function(e){if(e.key==='Enter')doLogin();});
document.getElementById('loginUser').addEventListener('keydown',function(e){if(e.key==='Enter')document.getElementById('loginPass').focus();});
checkSession();
// Entrada directa sin contraseña: pide una sesión al servidor (login_libre) y entra.
// Si el servidor no responde, queda la pantalla de login como respaldo.
async function _autoEntrar(){
  if(_sbTok()&&sessionStorage.getItem('bitacora_user'))return;
  var ov=document.getElementById('loginOverlay');
  ov.classList.add('hide');
  var res=null;
  try{res=await sbRpc('login_libre',{});}catch(e){console.warn('[auto] login_libre',e);}
  if(!res||!res.token||!USERS[res.username]){ov.classList.remove('hide');return;}
  sessionStorage.setItem('bitacora_sess',res.token);_sbExpiredShown=false;
  if(res.role){USERS[res.username].role=res.role;sessionStorage.setItem('bitacora_role',res.role);}
  enterApp(res.username);
}
_autoEntrar();

// ===== ADMIN DASHBOARD =====
var _dashCalMonth,_dashCalYear,_dashCalSelected=null;
function openDashboard(){
  if(!currentUser||(currentUser.role!=='admin'&&currentUser.role!=='readonly'))return;
  document.getElementById('dashOverlay').classList.add('show');
  var now=new Date();_dashCalMonth=now.getMonth();_dashCalYear=now.getFullYear();
  _dashCalSelected=null;
  // Fetch list of available days from GitHub for calendar dots
  _loadDashCalendarDays();
  renderDashSidebar();
  renderDashboard();
}
async function _loadDashCalendarDays(){
  if(_dashCalDaysLoaded)return;
  try{
    const resp=await ghApi(GH_API+'/'+GH_CONFIG.dataDir+'?ref='+GH_CONFIG.branch,{headers:GH_HEADERS});
    if(!resp.ok)return;
    const files=await resp.json();
    files.forEach(function(f){
      if(f.name.endsWith('.json')&&f.name!=='passwords.json'){
        var dk=f.name.replace('.json','');
        if(!store[dk])store[dk]={_stub:true}; // mark as having data without loading full content
      }
    });
    _dashCalDaysLoaded=true;
    renderDashSidebar();
  }catch(e){}
}
var _dashCalDaysLoaded=false;
function closeDashboard(){
  document.getElementById('dashOverlay').classList.remove('show');
}
function renderDashSidebar(){
  var sb=document.getElementById('dashSidebar');
  var today=new Date();today.setHours(12,0,0,0);
  var selDate=_dashCalSelected?new Date(_dashCalSelected+'T12:00:00'):null;
  var first=new Date(_dashCalYear,_dashCalMonth,1);
  var last=new Date(_dashCalYear,_dashCalMonth+1,0);
  var startDay=(first.getDay()+6)%7;
  var h='';
  // Calendar nav
  h+='<div class="dash-cal-nav"><button onclick="_dashCalNav(-1)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 18 9 12 15 6"/></svg></button><span>'+MN[_dashCalMonth]+' '+_dashCalYear+'</span><button onclick="_dashCalNav(1)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="9 18 15 12 9 6"/></svg></button></div>';
  // Grid
  h+='<div class="dash-cal-grid">';
  DN.forEach(function(d){h+='<div class="dc-dayname">'+d+'</div>';});
  // Previous month fill
  for(var i=0;i<startDay;i++){
    var dd=new Date(_dashCalYear,_dashCalMonth,-(startDay-i-1));
    h+='<div class="dc-day other" onclick="_dashCalClick('+(_dashCalMonth===0?_dashCalYear-1:_dashCalYear)+','+(_dashCalMonth===0?11:_dashCalMonth-1)+','+dd.getDate()+')">'+dd.getDate()+'</div>';
  }
  // Current month
  for(var d=1;d<=last.getDate();d++){
    var ds=_dashCalYear+'-'+String(_dashCalMonth+1).padStart(2,'0')+'-'+String(d).padStart(2,'0');
    var isT=today.getFullYear()===_dashCalYear&&today.getMonth()===_dashCalMonth&&today.getDate()===d;
    var isS=selDate&&selDate.getFullYear()===_dashCalYear&&selDate.getMonth()===_dashCalMonth&&selDate.getDate()===d;
    var hasD=!!store[ds];
    var hasErr=hasD&&store[ds].backups&&store[ds].backups.some(function(b){return b.status&&(b.status.indexOf('Fail')>=0||b.status.indexOf('SUSP')>=0);});
    var cls='dc-day';
    if(isS)cls+=' selected';
    else if(isT)cls+=' today';
    if(hasD)cls+=hasErr?' has-err has-data':' has-data';
    h+='<div class="'+cls+'" onclick="_dashCalClick('+_dashCalYear+','+_dashCalMonth+','+d+')" title="'+ds+'">'+d+'</div>';
  }
  // Next month fill
  var rem=42-startDay-last.getDate();
  for(var j=1;j<=rem;j++){
    h+='<div class="dc-day other" onclick="_dashCalClick('+(_dashCalMonth===11?_dashCalYear+1:_dashCalYear)+','+(_dashCalMonth===11?0:_dashCalMonth+1)+','+j+')">'+j+'</div>';
  }
  h+='</div>';
  // Legend
  h+='<div class="dash-sidebar-legend"><div><span class="dot" style="background:var(--emerald-600)"></span> Con datos</div><div><span class="dot" style="background:var(--red-500)"></span> Con errores</div></div>';
  // Clear selection button
  if(_dashCalSelected){
    h+='<button onclick="_dashCalSelected=null;renderDashSidebar();renderDashboard()" style="width:100%;margin-top:10px;padding:8px;border-radius:var(--radius);border:1px solid var(--emerald-600);background:rgba(168,85,247,.08);color:var(--emerald-600);font-size:11px;cursor:pointer;font-weight:600">Ver per\u00edodo completo</button>';
  }
  // Actions

  sb.innerHTML=h;
}
function _dashCalNav(dir){
  _dashCalMonth+=dir;
  if(_dashCalMonth>11){_dashCalMonth=0;_dashCalYear++;}
  if(_dashCalMonth<0){_dashCalMonth=11;_dashCalYear--;}
  renderDashSidebar();
}
function _dashCalClick(y,m,d){
  var dt=new Date(y,m,d);
  var ds=dt.toISOString().split('T')[0];
  // Toggle selection off if clicking the same day
  if(_dashCalSelected===ds){_dashCalSelected=null;}
  else{_dashCalSelected=ds;}
  renderDashSidebar();
  renderDashboard();
}

function getDateRange(){
  // If a specific day is selected in the calendar, use that single day
  if(_dashCalSelected){
    const d=_dashCalSelected;
    return{period:'day',from:new Date(d+'T00:00:00'),to:new Date(d+'T23:59:59'),label:d};
  }
  const period=document.getElementById('dashPeriod').value;
  const now=new Date();now.setHours(12,0,0,0);
  let from,to;
  if(period==='week'){
    const dow=now.getDay();
    const diff=dow===0?6:dow-1;
    from=new Date(now);from.setDate(now.getDate()-diff);from.setHours(0,0,0,0);
    to=new Date(from);to.setDate(from.getDate()+6);to.setHours(23,59,59,999);
  }else if(period==='month'){
    from=new Date(now.getFullYear(),now.getMonth(),1);
    to=new Date(now.getFullYear(),now.getMonth()+1,0,23,59,59,999);
  }else if(period==='year'){
    from=new Date(now.getFullYear(),0,1);
    to=new Date(now.getFullYear(),11,31,23,59,59,999);
  }else{
    from=null;to=null;
  }
  return{period,from,to,label:null};
}
function fmtDate(d){if(typeof d==='string')return d;return d.toISOString().split('T')[0];}
function isInRange(dateStr,from,to){
  if(!from)return true;
  const d=new Date(dateStr+'T12:00:00');
  return d>=from&&d<=to;
}
function _hasContent(day){
  return (day.pollings&&day.pollings.length>0)||(day.backups&&day.backups.length>0)||(day.processes&&day.processes.length>0)||(day.handovers&&day.handovers.length>0)||(day.timeline&&day.timeline.length>0);
}
function getDaysInRange(from,to){
  return Object.entries(store).filter(([k,v])=>!v._stub&&_hasContent(v)&&isInRange(k,from,to));
}

function calcDurSecs(s,e){
  if(!s||!e)return null;
  const p=t=>{const x=t.split(':').map(Number);return(x[0]||0)*3600+(x[1]||0)*60+(x[2]||0);};
  var d=p(e)-p(s);
  if(d<0)d+=86400;
  return d;
}
function fmtSecs(s){
  if(s===null||s<0)return'—';
  const h=Math.floor(s/3600),m=Math.floor((s%3600)/60),sc=s%60;
  if(h>0)return h+'h '+m+'m';
  if(m>0)return m+'m '+sc+'s';
  return sc+'s';
}

function renderDashboard(){_renderDashboard();}
async function _renderDashboard(){
  try{
  const body=document.getElementById('dashContent');
  const{period,from,to,label}=getDateRange();
  // For "all" (historico), fetch all data from GitHub first
  if(period==='all'){
    body.innerHTML='<div style="text-align:center;padding:40px;color:var(--gray-500)"><svg class="spin" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="animation:spin 1s linear infinite;margin-bottom:8px"><path d="M21 12a9 9 0 11-6.219-8.56"/></svg><br>Cargando datos historicos desde GitHub...</div>';
    try{
      const allData=await ghFetchAll();
      Object.assign(store,allData);
    }catch(e){console.warn('Failed to fetch all',e);}
  }
  // If a single day is selected and not in store (or is a stub), try fetching it
  if(_dashCalSelected&&(!store[_dashCalSelected]||store[_dashCalSelected]._stub)){
    body.innerHTML='<div style="text-align:center;padding:40px;color:var(--gray-500)">Cargando datos del d\u00eda...</div>';
    try{
      const d=await ghFetchDay(_dashCalSelected);
      if(d){store[_dashCalSelected]=d;delete store[_dashCalSelected]._stub;}
    }catch(e){}
  }

  const days=getDaysInRange(from,to);
  const totalDays=days.length;

  // Aggregate data
  let totalPollings=0,completedPollings=0,totalBkps=0,failedBkps=0,okBkps=0;
  let totalProcs=0,okProcs=0,failProcs=0,ncProcs=0;
  let allDurations=[];
  let serverDurs={};
  let dailyStats=[];
  let bkpDurations=[];
  let bkpNames={};
  let bkpDetail={};
  let bkpLog=[];
  let procNames={};

  days.forEach(([dateStr,day])=>{
    let dayPollBeg=0,dayPollEnd=0;
    (day.pollings||[]).forEach(p=>{
      totalPollings++;
      if(p.phase==='BEGINNING')dayPollBeg++;
      if(p.phase==='ENDING')dayPollEnd++;
      if(p.phase==='ENDING'&&p.time){
        const beg=day.pollings.find(x=>x.server===p.server&&x.phase==='BEGINNING');
        if(beg&&beg.time){
          const dur=calcDurSecs(beg.time,p.time);
          if(dur!==null&&dur>=0){
            allDurations.push(dur);
            if(!serverDurs[p.server])serverDurs[p.server]=[];
            serverDurs[p.server].push(dur);
          }
        }
      }
    });
    completedPollings+=Math.min(dayPollBeg,dayPollEnd);

    (day.backups||[]).forEach(b=>{
      totalBkps++;
      var bFail=b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP'));
      if(bFail){
        failedBkps++;
      }else if(b.status&&b.status!==''){
        okBkps++;
      }else if(b.iniTime&&b.endTime){
        okBkps++;
      }
      // Detailed BKP stats
      if(b.name){
        bkpNames[b.name]=(bkpNames[b.name]||0)+1;
        if(!bkpDetail[b.name])bkpDetail[b.name]={count:0,ok:0,fail:0,durs:[],jobs:{}};
        bkpDetail[b.name].count++;
        if(bFail){bkpDetail[b.name].fail++;}
        else{bkpDetail[b.name].ok++;}
        if(b.duration){
          var parts=b.duration.split(':').map(Number);
          var secs=(parts[0]||0)*3600+(parts[1]||0)*60;
          if(secs>0){
            bkpDurations.push(secs);
            bkpDetail[b.name].durs.push(secs);
          }
        }
        if(b.job){bkpDetail[b.name].jobs[b.job]=(bkpDetail[b.name].jobs[b.job]||0)+1;}
      }
      // Log each BKP execution with times
      bkpLog.push({
        date:dateStr,
        name:b.name||'—',
        iniDate:b.iniDate||dateStr,
        iniTime:b.iniTime||'',
        endDate:b.endDate||dateStr,
        endTime:b.endTime||'',
        duration:b.duration||'',
        status:b.status||'',
        job:b.job||''
      });
    });

    (day.processes||[]).forEach(p=>{
      totalProcs++;
      const u=(p.status||'').toUpperCase();
      if(u==='OK')okProcs++;
      else if(u==='ERROR')failProcs++;
      else ncProcs++;
      if(p.name)procNames[p.name]=(procNames[p.name]||0)+1;
    });

    dailyStats.push({
      date:dateStr,
      pollCompleted:Math.min(dayPollBeg,dayPollEnd),
      pollTotal:Math.max(dayPollBeg,dayPollEnd),
      bkpOk:(day.backups||[]).filter(b=>!(b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP')))).length,
      bkpFail:(day.backups||[]).filter(b=>b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP'))).length,
      bkpTotal:(day.backups||[]).length,
      procOk:(day.processes||[]).filter(p=>{const u=(p.status||'').toUpperCase();return u==='OK';}).length,
      procTotal:(day.processes||[]).length
    });
  });

  // Averages
  const avgDur=allDurations.length?Math.round(allDurations.reduce((a,b)=>a+b,0)/allDurations.length):0;
  const avgBkpDur=bkpDurations.length?Math.round(bkpDurations.reduce((a,b)=>a+b,0)/bkpDurations.length):0;
  const pollPct=totalPollings>0?Math.round(completedPollings/(totalPollings/2)*100):0;
  const bkpPct=totalBkps>0?Math.round(okBkps/totalBkps*100):0;
  const procPct=totalProcs>0?Math.round(okProcs/totalProcs*100):0;

  // Period label
  const periodLabels={week:'Semanal',month:'Mensual',year:'Anual',all:'Historico',day:'D\u00eda'};
  let rangeLabel=periodLabels[period];
  if(label){rangeLabel=label;}
  else if(from&&to){rangeLabel+=' ('+fmtDate(from)+' al '+fmtDate(to)+')';}

  // Top 5 slowest servers
  const serverAvgs=Object.entries(serverDurs).map(([s,durs])=>({server:s,avg:Math.round(durs.reduce((a,b)=>a+b,0)/durs.length),count:durs.length})).sort((a,b)=>b.avg-a.avg);
  const topSlow=serverAvgs.slice(0,8);
  const topFast=serverAvgs.slice().sort((a,b)=>a.avg-b.avg).slice(0,8);

  // Build HTML
  let h='';

  // Summary cards
  h+='<div class="dash-summary">';
  h+='<div class="dash-stat dash-info"><div class="dash-val">'+totalDays+'</div><div class="dash-lbl">Dias con datos</div></div>';
  h+='<div class="dash-stat dash-ok"><div class="dash-val">'+pollPct+'%</div><div class="dash-lbl">Pollings completados ('+completedPollings+'/'+(totalPollings?Math.floor(totalPollings/2):0)+')</div></div>';
  h+='<div class="dash-stat '+(bkpPct>=90?'dash-ok':bkpPct>=70?'dash-warn':'dash-fail')+'"><div class="dash-val">'+bkpPct+'%</div><div class="dash-lbl">Backups OK ('+okBkps+'/'+totalBkps+')</div></div>';
  h+='<div class="dash-stat '+(procPct>=90?'dash-ok':procPct>=70?'dash-warn':'dash-fail')+'"><div class="dash-val">'+procPct+'%</div><div class="dash-lbl">Procesos OK ('+okProcs+'/'+totalProcs+')</div></div>';
  h+='<div class="dash-stat dash-info"><div class="dash-val">'+fmtSecs(avgDur)+'</div><div class="dash-lbl">Duracion promedio polling</div></div>';
  h+='<div class="dash-stat dash-info"><div class="dash-val">'+fmtSecs(avgBkpDur)+'</div><div class="dash-lbl">Duracion promedio BKP</div></div>';
  h+='<div class="dash-stat dash-warn"><div class="dash-val">'+failedBkps+'</div><div class="dash-lbl">Backups fallidos</div></div>';
  h+='<div class="dash-stat dash-fail"><div class="dash-val">'+failProcs+'</div><div class="dash-lbl">Procesos con Error</div></div>';
  h+='</div>';

  // Charts row
  h+='<div class="dash-chart-row">';
  // Slowest servers
  h+='<div class="dash-chart-card"><h4>Servidores mas lentos (promedio)</h4><div class="dash-bar-chart">';
  const maxDur=topSlow.length?topSlow[0].avg:1;
  topSlow.forEach(s=>{
    const pct=Math.round(s.avg/maxDur*100);
    h+='<div class="dash-bar-row"><span class="dash-bar-label" title="'+s.server+'">'+s.server+'</span><div class="dash-bar-track"><div class="dash-bar-fill" style="width:'+pct+'%;background:#dc2626"></div></div><span class="dash-bar-val">'+fmtSecs(s.avg)+'</span></div>';
  });
  if(!topSlow.length)h+='<div class="dash-empty">Sin datos</div>';
  h+='</div></div>';
  // Fastest servers
  h+='<div class="dash-chart-card"><h4>Servidores mas rapidos (promedio)</h4><div class="dash-bar-chart">';
  const maxFast=topFast.length?topFast[topFast.length-1].avg:1;
  topFast.forEach(s=>{
    const pct=Math.round(s.avg/maxFast*100);
    h+='<div class="dash-bar-row"><span class="dash-bar-label" title="'+s.server+'">'+s.server+'</span><div class="dash-bar-track"><div class="dash-bar-fill" style="width:'+pct+'%;background:#6A0DAD"></div></div><span class="dash-bar-val">'+fmtSecs(s.avg)+'</span></div>';
  });
  if(!topFast.length)h+='<div class="dash-empty">Sin datos</div>';
  h+='</div></div>';
  h+='</div>';

  // Process status chart
  const procOkPct=totalProcs>0?Math.round(okProcs/totalProcs*100):0;
  const procErrPct=totalProcs>0?Math.round(failProcs/totalProcs*100):0;
  h+='<div class="dash-chart-row">';
  h+='<div class="dash-chart-card"><h4>Estado de Procesos</h4>';
  h+='<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">';
  h+='<div style="text-align:center"><div style="font-size:32px;font-weight:700;color:#6A0DAD">'+procOkPct+'%</div><div style="font-size:11px;color:var(--gray-500)">OK ('+okProcs+')</div></div>';
  h+='<div style="text-align:center"><div style="font-size:32px;font-weight:700;color:#dc2626">'+procErrPct+'%</div><div style="font-size:11px;color:var(--gray-500)">Error ('+failProcs+')</div></div>';
  h+='</div></div>';
  // Backup status chart
  h+='<div class="dash-chart-card"><h4>Estado de Backups</h4>';
  h+='<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">';
  h+='<div style="text-align:center"><div style="font-size:32px;font-weight:700;color:#6A0DAD">'+okBkps+'</div><div style="font-size:11px;color:var(--gray-500)">Completados</div></div>';
  h+='<div style="text-align:center"><div style="font-size:32px;font-weight:700;color:#dc2626">'+failedBkps+'</div><div style="font-size:11px;color:var(--gray-500)">Fallidos</div></div>';
  h+='</div></div>';
  h+='</div>';

  // Daily breakdown table
  h+='<div class="dash-section"><div class="dash-section-header"><h3>Desglose por dia - '+rangeLabel+'</h3></div>';
  if(dailyStats.length){
    h+='<div style="overflow-x:auto"><table class="dash-table"><thead><tr><th>Fecha</th><th class="num">Pollings OK</th><th class="num">Pollings Total</th><th class="num">BKP OK</th><th class="num">BKP Total</th><th class="num">BKP Fail</th><th class="num">Proc OK</th><th class="num">Proc Total</th><th>Completitud</th></tr></thead><tbody>';
    dailyStats.forEach(d=>{
      const total=d.pollTotal+d.bkpTotal+d.procTotal;
      const done=d.pollCompleted+d.bkpOk+d.procOk;
      const pct=total>0?Math.round(done/total*100):0;
      const cls=pct>=90?'ok-cell':pct>=70?'warn-cell':'fail-cell';
      h+='<tr><td>'+d.date+'</td><td class="num '+(d.pollCompleted>=d.pollTotal?'ok-cell':'')+'">'+d.pollCompleted+'</td><td class="num">'+d.pollTotal+'</td><td class="num ok-cell">'+d.bkpOk+'</td><td class="num">'+d.bkpTotal+'</td><td class="num '+(d.bkpFail>0?'fail-cell':'')+'">'+d.bkpFail+'</td><td class="num ok-cell">'+d.procOk+'</td><td class="num">'+d.procTotal+'</td><td><div style="display:flex;align-items:center;gap:6px"><div class="dash-pct-bar"><div class="dash-pct-fill '+(pct>=90?'ok-fill':pct>=70?'warn-fill':'fail-fill')+'" style="width:'+pct+'%"></div></div><span class="num '+cls+'" style="min-width:36px">'+pct+'%</span></div></td></tr>';
    });
    h+='</tbody></table></div>';
  }else{
    h+='<div class="dash-empty">No hay datos para el periodo seleccionado</div>';
  }
  h+='</div>';

  // Server duration table
  h+='<div class="dash-section"><div class="dash-section-header"><h3>Tiempos por servidor - '+rangeLabel+'</h3></div>';
  if(serverAvgs.length){
    h+='<div style="overflow-x:auto"><table class="dash-table"><thead><tr><th>Servidor</th><th class="num">Dur. Promedio</th><th class="num">Dur. Min</th><th class="num">Dur. Max</th><th class="num">Registros</th></tr></thead><tbody>';
    serverAvgs.forEach(s=>{
      const durs=serverDurs[s.server];
      const mn=Math.min(...durs),mx=Math.max(...durs);
      h+='<tr><td>'+s.server+'</td><td class="num">'+fmtSecs(s.avg)+'</td><td class="num">'+fmtSecs(mn)+'</td><td class="num '+(mx>7200?'fail-cell':mx>3600?'warn-cell':'')+'">'+fmtSecs(mx)+'</td><td class="num">'+s.count+'</td></tr>';
    });
    h+='</tbody></table></div>';
  }else{
    h+='<div class="dash-empty">No hay datos de duracion</div>';
  }
  h+='</div>';

  // Backup detail section - comprehensive
  h+='<div class="dash-section"><div class="dash-section-header"><h3>Analisis de Backups - '+rangeLabel+'</h3></div>';
  var bkpEntries=Object.entries(bkpDetail).sort((a,b)=>b[1].count-a[1].count);
  if(bkpEntries.length){
    // Summary KPIs row
    var avgBkpSec=bkpDurations.length?Math.round(bkpDurations.reduce((a,b)=>a+b,0)/bkpDurations.length):0;
    var minBkpSec=bkpDurations.length?Math.min(...bkpDurations):0;
    var maxBkpSec=bkpDurations.length?Math.max(...bkpDurations):0;
    var bkpNoDur=totalBkps-bkpDurations.length;
    h+='<div class="dash-summary" style="margin-bottom:16px">';
    h+='<div class="dash-stat dash-ok"><div class="dash-val">'+okBkps+'</div><div class="dash-lbl">Completados</div></div>';
    h+='<div class="dash-stat dash-fail"><div class="dash-val">'+failedBkps+'</div><div class="dash-lbl">Fallidos</div></div>';
    h+='<div class="dash-stat dash-info"><div class="dash-val">'+fmtSecs(avgBkpSec)+'</div><div class="dash-lbl">Duracion promedio</div></div>';
    h+='<div class="dash-stat dash-info"><div class="dash-val">'+fmtSecs(minBkpSec)+'</div><div class="dash-lbl">Duracion minima</div></div>';
    h+='<div class="dash-stat '+(maxBkpSec>7200?'dash-fail':maxBkpSec>3600?'dash-warn':'dash-info')+'"><div class="dash-val">'+fmtSecs(maxBkpSec)+'</div><div class="dash-lbl">Duracion maxima</div></div>';
    h+='</div>';

    // Detailed table
    h+='<div style="overflow-x:auto"><table class="dash-table"><thead><tr><th>Backup</th><th class="num">Ejecuciones</th><th class="num">OK</th><th class="num">Fallidos</th><th class="num">% Exito</th><th class="num">Dur. Prom.</th><th class="num">Dur. Min</th><th class="num">Dur. Max</th><th>JOB mas usado</th></tr></thead><tbody>';
    bkpEntries.forEach(function(entry){
      var name=entry[0],d=entry[1];
      var pct=d.count>0?Math.round(d.ok/d.count*100):0;
      var avgD=d.durs.length?Math.round(d.durs.reduce(function(a,b){return a+b;},0)/d.durs.length):0;
      var minD=d.durs.length?Math.min.apply(null,d.durs):0;
      var maxD=d.durs.length?Math.max.apply(null,d.durs):0;
      var topJob=Object.entries(d.jobs).sort(function(a,b){return b[1]-a[1];})[0];
      var pctCls=pct>=95?'ok-cell':pct>=80?'warn-cell':'fail-cell';
      h+='<tr><td><strong>'+escHtml(name)+'</strong></td><td class="num">'+d.count+'</td><td class="num ok-cell">'+d.ok+'</td><td class="num '+(d.fail>0?'fail-cell':'')+'">'+d.fail+'</td><td class="num '+pctCls+'">'+pct+'%</td><td class="num">'+fmtSecs(avgD)+'</td><td class="num">'+fmtSecs(minD)+'</td><td class="num '+(maxD>7200?'fail-cell':maxD>3600?'warn-cell':'')+'">'+fmtSecs(maxD)+'</td><td style="font-size:11px;color:var(--gray-600)">'+(topJob?escHtml(topJob[0])+' ('+topJob[1]+')':'—')+'</td></tr>';
    });
    h+='</tbody></table></div>';

    // Slowest backups bar chart
    var bkpAvgList=bkpEntries.map(function(entry){var n=entry[0],d=entry[1];return{name:n,avg:d.durs.length?Math.round(d.durs.reduce(function(a,b){return a+b;},0)/d.durs.length):0,count:d.count};}).filter(function(x){return x.avg>0;}).sort(function(a,b){return b.avg-a.avg;}).slice(0,8);
    if(bkpAvgList.length){
      h+='<h4 style="margin:16px 0 8px;font-size:13px;color:var(--gray-700)">Backups mas lentos (promedio)</h4>';
      h+='<div class="dash-bar-chart">';
      var maxBkpAvg=bkpAvgList[0].avg;
      bkpAvgList.forEach(function(s){
        var p=Math.round(s.avg/maxBkpAvg*100);
        h+='<div class="dash-bar-row"><span class="dash-bar-label" title="'+escHtml(s.name)+'">'+escHtml(s.name)+'</span><div class="dash-bar-track"><div class="dash-bar-fill" style="width:'+p+'%;background:#dc2626"></div></div><span class="dash-bar-val">'+fmtSecs(s.avg)+'</span></div>';
      });
      h+='</div>';
    }
  }else{
    h+='<div class="dash-empty">No hay datos de backups para el periodo</div>';
  }
  h+='</div>';

  // BKP times table - every execution with start/end times
  h+='<div class="dash-section"><div class="dash-section-header"><h3>Tiempos de Backups (detallado) - '+rangeLabel+'</h3></div>';
  if(bkpLog.length){
    // Sort by date desc, then name
    bkpLog.sort(function(a,b){return b.date.localeCompare(a.date)||a.name.localeCompare(b.name);});
    h+='<div style="overflow-x:auto;max-height:500px;overflow-y:auto"><table class="dash-table"><thead style="position:sticky;top:0;z-index:1"><tr><th>Fecha</th><th>Backup</th><th class="num">Hora Inicio</th><th class="num">Hora Fin</th><th class="num">Duracion</th><th>Estado</th><th>JOB</th></tr></thead><tbody>';
    bkpLog.forEach(function(b){
      var stUp=(b.status||'').toUpperCase();
      var isFail=stUp.includes('FAIL')||stUp.includes('SUSP');
      var stCls=isFail?'fail-cell':(b.status?'ok-cell':'');
      var inProg=!b.endTime&&!b.status;
      h+='<tr><td style="white-space:nowrap">'+b.date+'</td><td><strong>'+escHtml(b.name)+'</strong></td><td class="num" style="white-space:nowrap;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px">'+(b.iniTime||'—')+'</td><td class="num" style="white-space:nowrap;font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px">'+(b.endTime||'—')+'</td><td class="num" style="font-family:\'SF Mono\',Monaco,Consolas,monospace;font-size:12px">'+(b.duration||'—')+'</td><td class="'+stCls+'">'+(inProg?'<span style="color:var(--sky-600);font-weight:600">EN EJEC.</span>':escHtml(b.status||'—'))+'</td><td style="font-size:11px;color:var(--gray-500)">'+escHtml(b.job||'—')+'</td></tr>';
    });
    h+='</tbody></table></div>';
  }else{
    h+='<div class="dash-empty">No hay datos de backups para el periodo</div>';
  }
  h+='</div>';

  body.innerHTML=h;
  }catch(err){
    console.error('Dashboard error:',err);
    var bd2=document.getElementById('dashContent');
    if(bd2)bd2.innerHTML='<div style="text-align:center;padding:40px;color:var(--gray-500)">Error al cargar el dashboard: '+escHtml(err.message)+'</div>';
  }
}


// ===== OPERATOR SCHEDULE =====
const SCHEDULE={
  MANANA:{
    weekday:'Sebastian Torrez',
    weekend:'Daniel Di Pino',
    backups:['Omar Baldomir','Anibal Rivero']
  },
  TARDE:{
    weekday:'Fulgencio Godoy',
    weekend:'Humberto Nu\u00f1ez',
    backups:['Anibal Rivero','Sebastian Torrez','Omar Baldomir']
  },
  NOCHE:{
    weekday:'Hugo Magari\u00f1os',
    friday:'Anibal Rivero / Sebastian Torrez',
    weekend:'Gustavo Castellani',
    backups:['Sebastian Torrez','Anibal Rivero','Omar Baldomir']
  }
};
const SHIFT_MAP={OPERAMAÑANA:'MANANA',OPERATARDE:'TARDE',OPERANOCHE:'NOCHE',OPERAADMIN:'ADMIN'};
const SHIFT_LABELS={MANANA:'Ma\u00f1ana',TARDE:'Tarde',NOCHE:'Noche',ADMIN:'Admin'};
const SHIFT_CSS={MANANA:'manana',TARDE:'tarde',NOCHE:'noche',ADMIN:'admin'};

function getCurrentOperator(){
  if(!currentUser||currentUser.role==='admin')return null;
  return currentUser.name||null;
}

function populateOperatorSelect(){
  const sel=document.getElementById('tlOperator');
  if(!sel)return;
  sel.innerHTML='<option value="">-- Operador --</option>';
  if(!currentUser)return;
  const sk=currentUser.shiftKey||'ADMIN';
  // For operators: only show the logged-in user
  if(sk!=='ADMIN'){
    const name=currentUser.displayName||currentUser.username||currentUser.name||'';
    if(name){
      sel.innerHTML='<option value="'+escHtml(name)+'" selected>'+escHtml(name)+'</option>';
    }
    return;
  }
  // For admin: show all operators from all shifts
  const names=new Set();
  const auto=getCurrentOperator();
  if(auto) names.add(auto);
  Object.values(SCHEDULE).forEach(sch=>{
    names.add(sch.weekday);
    names.add(sch.weekend);
    if(sch.friday)names.add(sch.friday);
    (sch.backups||[]).forEach(b=>names.add(b));
  });
  let html='';
  if(auto)html+='<option value="'+escHtml(auto)+'" selected>'+escHtml(auto)+' *</option>';
  const others=[...names].filter(n=>n!==auto).sort();
  if(others.length){
    html+='<option value="" disabled>──────────</option>';
    others.forEach(n=>html+='<option value="'+escHtml(n)+'">'+escHtml(n)+'</option>');
  }
  sel.innerHTML=html;
}

function escHtml(s){if(!s)return'';return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}

// ===== TIMELINE NOTES =====
function addTimelineNote(){
  const opSel=document.getElementById('tlOperator');
  const txtIn=document.getElementById('tlText');
  const op=opSel.value.trim();
  const txt=txtIn.value.trim();
  if(!op){toast('Seleccionar operador (campo obligatorio)');opSel.focus();return;}
  if(!txt){toast('Escribir una nota');txtIn.focus();return;}
  const day=getDay(currentDate);
  if(!day.timeline)day.timeline=[];
  const now=new Date();
  const ts=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0');
  day.timeline.push({
    id:uid(),
    operator:op,
    text:txt,
    time:ts,
    date:currentDate,
    shift:currentUser.shiftKey||'ADMIN'
  });
  saveStore();
  txtIn.value='';
  renderTimeline(day);
  toast('Nota agregada');
}
function deleteTimelineNote(id){
  var day=getDay(currentDate);
  var note=(day.timeline||[]).find(function(n){return n.id===id;});
  if(note&&!_canEdit(note.shift)){toast('No podes eliminar notas de otro turno');return;}
  _adminGate(function(){if(!confirm('Eliminar esta nota?'))return;_doDeleteTimelineNote(id);});
}
function _doDeleteTimelineNote(id){
  const day=getDay(currentDate);
  if(day.timeline)day.timeline=day.timeline.filter(n=>n.id!==id);
  saveStore();renderTimeline(day);toast('Nota eliminada');
}
function renderTimeline(day){
  const locked=isDayLocked(currentDate)&&!isAdmin();
  document.getElementById('tlAddBar').style.display='';
  const body=document.getElementById('timelineBody');
  const countEl=document.getElementById('tlCount');
  const notes=(day.timeline||[]);
  countEl.textContent=notes.length?'('+notes.length+')':'';
  if(!notes.length){
    body.innerHTML='<div class="tl-empty">Sin notas para este dia</div>';
    return;
  }
  // Show newest first
  const sorted=[...notes].reverse();
  let h='';
  sorted.forEach((n,i)=>{
    const isLast=(i===sorted.length-1);
    const sk=n.shift||'ADMIN';
    const css=SHIFT_CSS[sk]||'admin';
    const lbl=SHIFT_LABELS[sk]||sk;
    h+='<div class="tl-item">';
    h+='<div class="tl-dot-col"><div class="tl-dot shift-'+css+'"></div>';
    if(!isLast)h+='<div class="tl-line"></div>';
    h+='</div>';
    h+='<div class="tl-content">';
    h+='<div class="tl-meta">';
    h+='<span class="tl-operator">'+escHtml(n.operator)+'</span>';
    h+='<span class="tl-shift-tag '+css+'">'+lbl+'</span>';
    h+='<span class="tl-time">'+escHtml(n.date)+' '+escHtml(n.time)+'</span>';
    h+='</div>';
    h+='<div class="tl-text">'+escHtml(n.text)+'</div>';
    h+='</div>';
    const canDel=!locked&&_canEdit(sk);
    h+=(canDel?'<button class="btn-icon danger tl-del" title="Eliminar" onclick="deleteTimelineNote(\''+n.id+'\')"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg></button>':'');
    h+='</div>';
  });
  body.innerHTML=h;
}

// Enter key on note input
document.getElementById('tlText').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();addTimelineNote();}});

// Populate operator select after login
function refreshOperatorSelect(){populateOperatorSelect();}
// Override doLogin to also populate operator select

// ===== CIERRE DE TURNO =====
function openCierreModal(){
  if(!currentUser)return;
  const day=getDay(currentDate);
  const sk=currentUser.shiftKey||'ADMIN';
  const skLabel=SHIFT_LABELS[sk]||sk;
  const auto=getCurrentOperator()||currentUser.username;
  document.getElementById('modalTitle').textContent='PASE DE TURNO (OBLIGATORIO) - '+skLabel;
  var opField='';
  if(currentUser.role==='admin'){
    opField='<div class="form-group"><label>Operador</label><select id="cierreOp">'+buildOpOptions(auto)+'</select></div>';
  }else{
    opField='<div class="form-group"><label>Operador</label><input type="text" id="cierreOp" value="'+escHtml(auto)+'" readonly style="width:100%;font-size:13px;border:1px solid var(--gray-300);border-radius:6px;padding:8px;background:rgba(30,37,69,.6);color:var(--sky-600);font-weight:600"></div>';
  }
  document.getElementById('modalBody').innerHTML=
    opField+
    '<div class="form-group"><label>Novedades (obligatorio)</label><textarea id="cierreText" rows="4" placeholder="Detalle de novedades del turno, incidencias, tareas pendientes..." style="width:100%;font-size:13px;border:1px solid var(--gray-300);border-radius:6px;padding:8px;resize:vertical;min-height:80px"></textarea></div>'+
    '<div class="cierre-checks">'+
    '<label class="cierre-check"><input type="checkbox" id="cierrePollOk" checked> Pollings completados</label>'+
    '<label class="cierre-check"><input type="checkbox" id="cierreBkpOk" checked> Backups OK</label>'+
    '<label class="cierre-check"><input type="checkbox" id="cierreProcOk" checked> Procesos OK</label>'+
    '</div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cancelar</button><button class="btn btn-primary" onclick="saveCierre()">Confirmar Pase</button>';
  openModal();
}
function buildOpOptions(selected){
  let names=new Set();
  const sk=currentUser.shiftKey||'ADMIN';
  if(sk!=='ADMIN'&&SCHEDULE[sk]){
    const sch=SCHEDULE[sk];names.add(sch.weekday);names.add(sch.weekend);
    if(sch.friday)names.add(sch.friday);
    (sch.backups||[]).forEach(b=>names.add(b));
  }
  if(sk==='ADMIN'){Object.values(SCHEDULE).forEach(sch=>{names.add(sch.weekday);names.add(sch.weekend);if(sch.friday)names.add(sch.friday);(sch.backups||[]).forEach(b=>names.add(b));});}
  let h='';[...names].sort().forEach(n=>h+='<option value="'+escHtml(n)+'"'+(n===selected?' selected':'')+'>'+escHtml(n)+'</option>');
  return h;
}
function saveCierre(){
  const text=document.getElementById('cierreText').value.trim();
  if(!text){toast('Escribir novedades (campo obligatorio)');document.getElementById('cierreText').focus();return;}
  const op=document.getElementById('cierreOp').value;
  const sk=currentUser.shiftKey||'ADMIN';
  const now=new Date();
  const ts=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0');
  const day=getDay(currentDate);
  if(!day.handovers)day.handovers=[];
  const entry={
    id:uid(),
    operator:op,
    shift:sk,
    shiftLabel:SHIFT_LABELS[sk]||sk,
    timestamp:ts,
    text:text,
    pollOk:document.getElementById('cierrePollOk').checked,
    bkpOk:document.getElementById('cierreBkpOk').checked,
    procOk:document.getElementById('cierreProcOk').checked,
    readBy:{}
  };
  day.handovers.push(entry);
  // Audit log: register closure
  if(!day.audit)day.audit=[];
  day.audit.push({type:'cierre',user:currentUser.username,timestamp:ts,detail:'Pase de turno - '+entry.shiftLabel});
  // Create notification
  if(!day.notifications)day.notifications=[];
  day.notifications.push({
    id:uid(),
    type:'handover',
    title:'Pase de Turno - '+entry.shiftLabel,
    desc:text,
    operator:op,
    shift:sk,
    shiftLabel:entry.shiftLabel,
    pollOk:entry.pollOk,
    bkpOk:entry.bkpOk,
    procOk:entry.procOk,
    timestamp:ts,
    readBy:{}
  });
  saveStore();closeModal();
  renderNovedades(day);updateNotifBadge(day);renderNotifPanel(day);
  toast('Pase de turno registrado');
}

// ===== NOVEDADES DE TURNO SECTION =====
function toggleNovedades(){
  const body=document.getElementById('novedadesBody');
  const chev=document.getElementById('nvChevron');
  body.classList.toggle('open');
  chev.style.transform=body.classList.contains('open')?'rotate(180deg)':'';
}
function renderNovedades(day){
  const sec=document.getElementById('novedadesSection');
  const body=document.getElementById('novedadesBody');
  const badge=document.getElementById('nvBadge');
  const mySk=currentUser?currentUser.shiftKey:'';
  const isAdmin=currentUser&&currentUser.role==='admin';
  // Show ALL handovers so every shift can read what the previous shift left
  const hovers=(day.handovers||[]);
  if(!hovers.length){sec.style.display='none';return;}
  sec.style.display='';
  // Count unread (from other shifts, only relevant for display)
  const allHovers=day.handovers||[];
  const unread=allHovers.filter(h=>h.shift!==mySk&&!(h.readBy&&h.readBy[mySk])).length;
  if(unread>0){badge.style.display='';badge.textContent=unread;}else{badge.style.display='none';}
  let html='';
  const sorted=[...hovers].reverse();
  sorted.forEach(h=>{
    const css=SHIFT_CSS[h.shift]||'admin';
    const chk=(val,label)=>val?'<span class="chk-ok">&#10003; '+label+'</span>':'<span class="chk-fail">&#10007; '+label+'</span>';
    html+='<div class="nv-card">';
    html+='<div class="nv-card-head">';
    html+='<span class="nv-card-op">'+escHtml(h.operator)+'</span>';
    html+='<span class="nv-card-shift '+css+'">'+escHtml(h.shiftLabel||h.shift)+'</span>';
    html+='<span class="nv-card-time">'+escHtml(h.timestamp)+'</span>';
    html+='</div>';
    html+='<div class="nv-card-text">'+escHtml(h.text)+'</div>';
    html+='<div class="nv-card-checks">'+chk(h.pollOk,'Pollings')+chk(h.bkpOk,'Backups')+chk(h.procOk,'Procesos')+'</div>';
    html+='</div>';
  });
  body.innerHTML=html;
}

// ===== NOTIFICATION SYSTEM =====
function toggleNotifPanel(){
  const panel=document.getElementById('notifPanel');
  const isOpen=panel.classList.contains('show');
  if(isOpen){panel.classList.remove('show');}
  else{renderNotifPanel();panel.classList.add('show');}
}
function updateNotifBadge(day){
  const badge=document.getElementById('notifBadge');
  if(!day)day=getDay(currentDate);
  const notifs=day.notifications||[];
  const mySk=currentUser?currentUser.shiftKey:'';
  const unread=notifs.filter(n=>!(n.readBy&&n.readBy[mySk])&&n.shift!==mySk).length;
  if(unread>0){badge.textContent=unread>9?'9+':unread;badge.classList.add('show');badge.classList.remove('zero');}
  else{badge.classList.add('zero');}
}
function renderNotifPanel(day){
  if(!day)day=getDay(currentDate);
  const list=document.getElementById('notifList');
  const notifs=(day.notifications||[]).reverse();
  const mySk=currentUser?currentUser.shiftKey:'';
  if(!notifs.length){list.innerHTML='<div class="notif-empty">Sin notificaciones</div>';updateNotifBadge(day);return;}
  let html='';
  notifs.forEach(n=>{
    const isUnread=!(n.readBy&&n.readBy[mySk])&&n.shift!==mySk;
    const iconClass=n.type==='handover'?'handover':n.type==='alert'?'alert':'info';
    const iconSvg=n.type==='handover'?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>':n.type==='alert'?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>':'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
    html+='<div class="notif-item'+(isUnread?' unread':'')+'" onclick="readNotif(\''+n.id+'\')">';
    html+='<div class="notif-icon-wrap '+iconClass+'">'+iconSvg+'</div>';
    html+='<div class="notif-body">';
    html+='<div class="notif-title">'+escHtml(n.title)+'</div>';
    html+='<div class="notif-desc">'+escHtml(n.desc)+'</div>';
    html+='<div class="notif-time">'+escHtml(n.timestamp)+'</div>';
    html+='</div></div>';
  });
  list.innerHTML=html;
  updateNotifBadge(day);
}
function readNotif(nid){
  const day=getDay(currentDate);
  const notifs=day.notifications||[];
  const n=notifs.find(x=>x.id===nid);
  if(!n)return;
  // Close notif dropdown
  document.getElementById('notifPanel').classList.remove('show');
  // Use wider modal for handover notifications
  var modalEl=document.querySelector('#modalOverlay > .modal');
  if(n.type==='handover'){
    modalEl.setAttribute('data-notif-wide','1');
    modalEl.style.maxWidth='640px';
  }
  // Build modal content
  var iconClass=n.type==='handover'?'handover':n.type==='alert'?'alert':'info';
  var iconSvg=n.type==='handover'?'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>':n.type==='alert'?'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>':'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';
  var html='<div style="padding:4px 0">';
  // Header row: icon + title + timestamp
  html+='<div style="display:flex;align-items:center;gap:12px;margin-bottom:14px">';
  html+='<div class="notif-icon-wrap '+iconClass+'" style="width:44px;height:44px;font-size:18px;flex-shrink:0">'+iconSvg+'</div>';
  html+='<div style="flex:1;min-width:0">';
  html+='<div style="font-size:16px;font-weight:700;color:var(--gray-800);line-height:1.3">'+escHtml(n.title)+'</div>';
  html+='<div style="font-size:11px;color:var(--gray-400);margin-top:3px;font-family:\'SF Mono\',Monaco,Consolas,monospace">'+escHtml(n.timestamp)+'</div>';
  html+='</div></div>';
  // Extra info for handovers: operator, shift, checks
  if(n.type==='handover'){
    html+='<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:14px;padding:8px 12px;background:var(--gray-50);border-radius:8px;border:1px solid var(--gray-100)">';
    if(n.operator)html+='<span style="font-size:13px;font-weight:600;color:var(--gray-800)">'+escHtml(n.operator)+'</span>';
    if(n.shiftLabel)html+='<span class="nv-card-shift '+(SHIFT_CSS[n.shift]||'admin')+'">'+escHtml(n.shiftLabel)+'</span>';
    var chk=function(v,l){return v?'<span style="font-size:12px;color:var(--emerald-600);font-weight:600">&#10003; '+l+'</span>':'<span style="font-size:12px;color:var(--red-500);font-weight:600">&#10007; '+l+'</span>';};
    html+=chk(n.pollOk,'Pollings')+chk(n.bkpOk,'Backups')+chk(n.procOk,'Procesos');
    html+='</div>';
  }
  // Description (full text)
  html+='<div style="font-size:13px;color:var(--gray-700);line-height:1.7;white-space:pre-wrap;word-break:break-word;max-height:50vh;overflow-y:auto;padding:12px 14px;background:var(--gray-50);border-radius:8px;border:1px solid var(--gray-100)">'+escHtml(n.desc)+'</div>';
  html+='</div>';
  document.getElementById('modalTitle').textContent='';
  document.getElementById('modalBody').innerHTML=html;
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-primary" onclick="ackNotif(\''+n.id+'\')">OK</button>';
  openModal();
}
function ackNotif(nid){
  const day=getDay(currentDate);
  const notifs=day.notifications||[];
  const mySk=currentUser?currentUser.shiftKey:'';
  const n=notifs.find(x=>x.id===nid);
  if(n){if(!n.readBy)n.readBy={};n.readBy[mySk]=true;saveStore();}
  // Reset modal width
  var modalEl=document.querySelector('#modalOverlay > .modal');
  modalEl.removeAttribute('data-notif-wide');
  modalEl.style.maxWidth='';
  closeModal();
  renderNotifPanel(day);renderNovedades(day);
}
function markAllRead(){
  const day=getDay(currentDate);
  const notifs=day.notifications||[];
  const mySk=currentUser?currentUser.shiftKey:'';
  notifs.forEach(n=>{if(!n.readBy)n.readBy={};n.readBy[mySk]=true;});
  // Also mark handovers
  (day.handovers||[]).forEach(h=>{if(!h.readBy)h.readBy={};h.readBy[mySk]=true;});
  saveStore();renderNotifPanel(day);renderNovedades(day);toast('Notificaciones marcadas como leidas');
}
// ===== INTERNAL CHAT =====
var _chatMessages=[];
var _chatPollTimer=null;
var _chatLastId=null;
var _chatSha=null;
var _chatOpen=false;
var _chatSending=false;
var _chatActiveUser=null; // username de la conversacion activa
var _chatConvUnread={}; // {username: count}
var _chatSelectMode=false; // true = mostrando el select para nueva conversacion
var _CHAT_FILE='data/chat.json';
var _CHAT_POLL=8000;
var _CHAT_MAX=300;
var _chatLastSeenIds={}; // para detectar mensajes nuevos y sonar
var _chatClosedConvs={}; // conversaciones cerradas por el usuario {username: true}

function _chatPlayNotif(){
  try{
    var ctx=new (window.AudioContext||window.webkitAudioContext)();
    // Tono 1: ding agudo
    var o1=ctx.createOscillator();var g1=ctx.createGain();
    o1.type='sine';o1.frequency.setValueAtTime(880,ctx.currentTime);
    g1.gain.setValueAtTime(0.3,ctx.currentTime);
    g1.gain.exponentialRampToValueAtTime(0.01,ctx.currentTime+0.3);
    o1.connect(g1);g1.connect(ctx.destination);
    o1.start(ctx.currentTime);o1.stop(ctx.currentTime+0.3);
    // Tono 2: ding mas agudo (como notificacion de mensaje)
    var o2=ctx.createOscillator();var g2=ctx.createGain();
    o2.type='sine';o2.frequency.setValueAtTime(1174,ctx.currentTime+0.12);
    g2.gain.setValueAtTime(0.25,ctx.currentTime+0.12);
    g2.gain.exponentialRampToValueAtTime(0.01,ctx.currentTime+0.45);
    o2.connect(g2);g2.connect(ctx.destination);
    o2.start(ctx.currentTime+0.12);o2.stop(ctx.currentTime+0.45);
  }catch(e){}
}

function _chatSenderName(u){
  if(!u)return '???';
  var usr=USERS[u];
  return usr?(usr.name||u):u;
}
function _chatMyName(){
  if(!currentUser)return '';
  return currentUser.name||currentUser.username;
}
function _chatDecode(ghData){
  var b64=(ghData.content||'').replace(/\s/g,'');
  return JSON.parse(decodeURIComponent(escape(atob(b64))));
}
// Obtener los IDs de conversacion de un usuario (usuarios con los que ha hablado)
function _chatMyConversations(){
  var me=currentUser?currentUser.username:'';
  if(!me)return [];
  var convos={};
  _chatMessages.forEach(function(m){
    var other=null;
    if(m.from===me&&m.to&&m.to!==me)other=m.to;
    if(m.to===me&&m.from&&m.from!==me)other=m.from;
    if(other&&!_chatClosedConvs[other])convos[other]=true;
  });
  return Object.keys(convos);
}
// Filtrar mensajes para la conversacion activa
function _chatFilterMessages(user){
  var me=currentUser?currentUser.username:'';
  if(!me||!user)return [];
  return _chatMessages.filter(function(m){
    return (m.from===me&&m.to===user)||(m.from===user&&m.to===me);
  });
}
// Calcular total de mensajes no leidos (para badge FAB)
function _chatTotalUnread(){
  var total=0;
  Object.keys(_chatConvUnread).forEach(function(u){total+=_chatConvUnread[u]||0;});
  return total;
}
// Actualizar badge del FAB (closedExtra = mensajes no leidos de convs cerradas)
function _chatUpdateFabBadge(closedExtra){
  var fab=document.getElementById('chatFab');
  if(!fab)return;
  var total=_chatTotalUnread()+(closedExtra||0);
  if(total>0){
    fab.setAttribute('data-badge',total>99?'99+':total);
    fab.classList.add('has-unread');
  }else{
    fab.classList.remove('has-unread');
  }
}
function toggleChat(){
  var panel=document.getElementById('chatPanel');
  _chatOpen=!_chatOpen;
  if(_chatOpen){
    panel.classList.add('show');
    _chatSelectMode=false;
    // Si hay conversacion activa, limpiar su unread
    if(_chatActiveUser&&_chatConvUnread[_chatActiveUser]){
      _chatConvUnread[_chatActiveUser]=0;
    }
    _chatUpdateFabBadge();
    _renderConvTabs();
    _chatPoll();
    document.getElementById('chatInput').focus();
  }else{
    panel.classList.remove('show');
    _chatSelectMode=false;
  }
}
function startChatPoll(){
  return; // chat interno deshabilitado
  if(_chatPollTimer)return;
  _chatPoll();
  _chatPollTimer=setInterval(_chatPoll,_CHAT_POLL);
}
function stopChatPoll(){
  if(_chatPollTimer){clearInterval(_chatPollTimer);_chatPollTimer=null;}
}
function _chatPoll(){
  return; // chat interno deshabilitado
  if(!currentUser)return;
  ghApi(GH_API+'/'+_CHAT_FILE+'?ref='+GH_CONFIG.branch+'&_t='+Date.now(),{headers:GH_HEADERS,cache:'no-store'})
  .then(function(r){
    if(r.status===404){_chatSha=null;return null;}
    if(!r.ok)throw new Error(r.status);
    return r.json();
  })
  .then(function(ghData){
    if(!ghData)return;
    _chatSha=ghData.sha;
    var parsed=_chatDecode(ghData);
    var msgs=parsed.messages||[];
    if(msgs.length)_chatLastId=msgs[msgs.length-1].id;
    _chatMessages=msgs;
    // Calcular unread: solo mensajes NUEVOS (que no existian antes)
    var me=currentUser.username;
    var isFirstPoll=Object.keys(_chatLastSeenIds).length===0;
    _chatConvUnread={};
    var _chatClosedUnread=0;
    var newMsgCount=0;
    msgs.forEach(function(m){
      if(m.from!==me&&m.to===me&&!_chatLastSeenIds[m.id]){
        if(!isFirstPoll){
          newMsgCount++;
          if(_chatClosedConvs[m.from]){
            // Conv cerrada: no agregar a _chatConvUnread, contar aparte para badge
            _chatClosedUnread++;
          }else{
            _chatConvUnread[m.from]=(_chatConvUnread[m.from]||0)+1;
          }
        }
      }
    });
    // Actualizar IDs vistos
    _chatLastSeenIds={};
    msgs.forEach(function(m){_chatLastSeenIds[m.id]=true;});
    if(newMsgCount>0)_chatPlayNotif();
    _chatUpdateFabBadge(_chatClosedUnread);
    renderChatMessages();
    _renderConvTabs();
    _updateChatOnline(msgs);
  })
  .catch(function(e){console.warn('[chat] Poll error',e);});
}
function _getShiftOperators(){
  var shift=detectShiftKey();
  var dayType=getDayType();
  var primary=[];
  var backup=[];
  Object.keys(OPERATOR_SHIFTS).forEach(function(u){
    var asgn=OPERATOR_SHIFTS[u];
    for(var i=0;i<asgn.primary.length;i++){
      if(asgn.primary[i].shift===shift&&asgn.primary[i].day===dayType){
        primary.push(u);return;
      }
    }
    if(asgn.backup.indexOf(shift)>=0)backup.push(u);
  });
  return {primary:primary,backup:backup,shift:shift};
}
// Renderizar tabs de conversaciones
function _renderConvTabs(){
  var el=document.getElementById('chatConvTabs');
  if(!el)return;
  var convos=_chatMyConversations();
  var info=_getShiftOperators();
  var onShift=new Set(info.primary);
  var html='';
  convos.forEach(function(u){
    var usr=USERS[u];
    var isActive=(_chatActiveUser===u)&&!_chatSelectMode;
    var unread=_chatConvUnread[u]||0;
    var isOnShift=onShift.has(u);
    var name=usr?(usr.name||u):u;
    html+='<div class="chat-conv-tab'+(isActive?' active':'')+'" onclick="_chatSwitchConv(\''+u+'\')">';
    html+='<span class="tab-name">'+escHtml(name)+'</span>';
    if(isOnShift)html+='<span class="tab-shift">\u2705</span>';
    if(unread>0)html+='<span class="tab-badge visible">'+unread+'</span>';
    html+='<button class="tab-close" data-close-user="'+u+'" title="Cerrar conversaci\u00f3n">&times;</button>';
    html+='</div>';
  });
  // Boton + para nueva conversacion
  html+='<button class="chat-conv-tab-add" onclick="_chatShowNewConv()" title="Nueva conversaci\u00f3n">+</button>';
  el.innerHTML=html;
}
function _chatSwitchConv(u){
  _chatActiveUser=u;
  _chatSelectMode=false;
  // Limpiar unread de esta conversacion
  _chatConvUnread[u]=0;
  _chatUpdateFabBadge();
  _renderConvTabs();
  renderChatMessages();
  document.getElementById('chatInput').focus();
}
function _chatCloseConv(u){
  console.log('[chat] _chatCloseConv llamado para:',u,'_chatActiveUser era:',_chatActiveUser);
  _chatClosedConvs[u]=true;
  _chatConvUnread[u]=0;
  _chatUpdateFabBadge();
  if(_chatActiveUser===u){
    _chatActiveUser=null;
    var convos=_chatMyConversations();
    console.log('[chat] Convos restantes tras cerrar:',convos.join(','));
    for(var i=0;i<convos.length;i++){_chatActiveUser=convos[i];break;}
    if(!_chatActiveUser)_chatSelectMode=false;
  }
  console.log('[chat] _chatClosedConvs ahora:',JSON.stringify(_chatClosedConvs));
  _renderConvTabs();
  renderChatMessages();
}
function _chatShowNewConv(){
  _chatSelectMode=true;
  _renderConvTabs();
  _renderChatUsers();
  // Mostrar el select, ocultar mensajes
  var msgsEl=document.getElementById('chatMsgs');
  msgsEl.innerHTML='<div class="chat-empty">Seleccion\u00e1 un usuario para empezar a chatear</div>';
  var usersBar=document.getElementById('chatUsersBar');
  usersBar.style.display='flex';
  document.getElementById('chatInput').disabled=true;
}
function _renderChatUsers(){
  var el=document.getElementById('chatUsersBar');
  if(!el)return;
  var info=_getShiftOperators();
  var onShift=new Set(info.primary);
  var me=currentUser?currentUser.username:'';
  var admins=[],ops=[];
  Object.keys(USERS).forEach(function(u){
    if(u===me)return; // No mostrarse a si mismo
    var usr=USERS[u];
    if(usr.role==='admin'||usr.role==='readonly')admins.push(u);
    else ops.push(u);
  });
  var html='<label>Para:</label><select class="chat-user-select" id="chatUserSelect" onchange="_chatSelectUser(this.value)">';
  html+='<option value="">-- Seleccionar --</option>';
  if(admins.length){
    html+='<optgroup label="Admins">';
    admins.forEach(function(u){
      var usr=USERS[u];
      var isOnShift=onShift.has(u);
      var tag=isOnShift?' \u2705 ':'';
      html+='<option value="'+u+'" class="'+(isOnShift?'on-shift':'')+'">'+escHtml((usr.name||u)+tag)+'</option>';
    });
    html+='</optgroup>';
  }
  if(ops.length){
    html+='<optgroup label="Operadores">';
    ops.forEach(function(u){
      var usr=USERS[u];
      var isOnShift=onShift.has(u);
      var tag=isOnShift?' \u2705 ':'';
      html+='<option value="'+u+'" class="'+(isOnShift?'on-shift':'')+'">'+escHtml((usr.name||u)+tag)+'</option>';
    });
    html+='</optgroup>';
  }
  html+='</select>';
  var shiftLabel=info.shift==='MANANA'?'\ud83c\udf05 MA\u00d1ANA':info.shift==='TARDE'?'\u26c5 TARDE':'\ud83c\udf19 NOCHE';
  html+='<span class="chat-shift-tag active">'+shiftLabel+'</span>';
  el.innerHTML=html;
}
function _chatSelectUser(u){
  if(!u)return;
  _chatActiveUser=u;
  _chatSelectMode=false;
  delete _chatClosedConvs[u];
  _chatConvUnread[u]=0;
  _chatUpdateFabBadge();
  document.getElementById('chatUsersBar').style.display='none';
  document.getElementById('chatInput').disabled=false;
  _renderConvTabs();
  renderChatMessages();
  document.getElementById('chatInput').focus();
}
function _updateChatOnline(msgs){
  var now=Date.now();
  var recent={};
  var me=currentUser?currentUser.username:'';
  msgs.forEach(function(m){
    // Solo considerar usuarios que son parte de mis conversaciones
    if((m.from===me||m.to===me)&&now-new Date(m.ts).getTime()<120000)recent[m.from]=true;
  });
  if(me)recent[me]=true;
  var el=document.getElementById('chatOnline');
  if(el)el.textContent=Object.keys(recent).length+' en l\u00ednea';
}
function renderChatMessages(){
  var el=document.getElementById('chatMsgs');
  if(!_chatActiveUser||_chatSelectMode){
    if(!_chatSelectMode){
      el.innerHTML='<div class="chat-empty">Seleccion\u00e1 o inici\u00e1 una conversaci\u00f3n con el bot\u00f3n +</div>';
    }
    return;
  }
  var filtered=_chatFilterMessages(_chatActiveUser);
  if(!filtered.length){
    el.innerHTML='<div class="chat-empty">No hay mensajes a\u00fan con '+escHtml(_chatSenderName(_chatActiveUser))+'. Escribí algo para empezar.</div>';
    return;
  }
  var html='';
  var lastDate='';
  var myUser=currentUser?currentUser.username:'';
  var show=filtered.slice(-100);
  show.forEach(function(m){
    var msgDate=m.ts?m.ts.split(' ')[0]:'';
    if(msgDate&&msgDate!==lastDate){lastDate=msgDate;html+='<div class="chat-date-sep">'+msgDate+'</div>';}
    var isMine=m.from===myUser;
    html+='<div class="chat-msg '+(isMine?'mine':'theirs')+'">';
    if(!isMine)html+='<div class="chat-msg-sender">'+escHtml(_chatSenderName(m.from))+'</div>';
    html+='<div>'+escHtml(m.text)+'</div>';
    html+='<div class="chat-msg-time">'+(m.ts?m.ts.split(' ')[1].substring(0,5):'')+'</div>';
    html+='</div>';
  });
  el.innerHTML=html;
  el.scrollTop=el.scrollHeight;
  // Actualizar titulo del head con nombre del usuario activo
  var headTitle=document.getElementById('chatHeadTitle');
  if(headTitle)headTitle.textContent=_chatSenderName(_chatActiveUser);
}
function sendChat(){
  if(!currentUser||_chatSending||!_chatActiveUser||_chatSelectMode)return;
  var input=document.getElementById('chatInput');
  var text=input.value.trim();
  if(!text)return;
  _chatSending=true;
  input.value='';
  var now=new Date();
  var ts=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0')+' '+String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0')+':'+String(now.getSeconds()).padStart(2,'0');
  var msg={id:uid(),from:currentUser.username,to:_chatActiveUser,text:text,ts:ts};
  _chatMessages.push(msg);
  renderChatMessages();
  _chatPush(msg);
}
function _chatPush(msg){
  ghApi(GH_API+'/'+_CHAT_FILE+'?ref='+GH_CONFIG.branch+'&_t='+Date.now(),{headers:GH_HEADERS,cache:'no-store'})
  .then(function(r){
    if(r.status===404){
      _chatSha=null;
      var content=utf8ToBase64(JSON.stringify({messages:_chatMessages}));
      return {sha:null,content:content,fresh:true};
    }
    if(!r.ok)throw new Error('Fetch '+r.status);
    return r.json().then(function(ghData){
      var parsed=_chatDecode(ghData);
      var msgs=parsed.messages||[];
      _chatMessages.forEach(function(m){
        if(!msgs.find(function(x){return x.id===m.id;}))msgs.push(m);
      });
      if(msgs.length>_CHAT_MAX)msgs=msgs.slice(-_CHAT_MAX);
      _chatMessages=msgs;
      return {sha:ghData.sha,content:utf8ToBase64(JSON.stringify({messages:msgs})),fresh:false};
    });
  })
  .then(function(payload){
    return ghApi(GH_API+'/'+_CHAT_FILE,{
      method:'PUT',headers:GH_HEADERS,cache:'no-store',
      body:JSON.stringify({message:'chat: '+msg.from,content:payload.content,sha:payload.sha})
    }).then(function(r){
      if(r.status===409){
        return ghApi(GH_API+'/'+_CHAT_FILE+'?ref='+GH_CONFIG.branch+'&_t='+Date.now(),{headers:GH_HEADERS,cache:'no-store'})
        .then(function(r2){return r2.json();})
        .then(function(ghData){
          var parsed=_chatDecode(ghData);
          var msgs=parsed.messages||[];
          _chatMessages.forEach(function(m){
            if(!msgs.find(function(x){return x.id===m.id;}))msgs.push(m);
          });
          if(msgs.length>_CHAT_MAX)msgs=msgs.slice(-_CHAT_MAX);
          _chatMessages=msgs;
          var c=utf8ToBase64(JSON.stringify({messages:msgs}));
          return ghApi(GH_API+'/'+_CHAT_FILE,{
            method:'PUT',headers:GH_HEADERS,
            body:JSON.stringify({message:'chat: '+msg.from,content:c,sha:ghData.sha})
          }).then(function(r3){
            if(!r3.ok)throw new Error('Retry failed: '+r3.status);
            return r3.json();
          });
        });
      }
      if(!r.ok)throw new Error('Push failed: '+r.status);
      return r.json();
    });
  })
  .then(function(res){
    if(res&&res.content)_chatSha=res.content.sha;
    setTimeout(function(){_chatPoll();},1000);
  })
  .catch(function(e){
    console.warn('[chat] Push error',e);
    toast('Error al enviar mensaje');
  })
  .finally(function(){_chatSending=false;});
}

// ===== DOWNLOAD REPORTS =====
function triggerDownload(html,filename){
  const blob=new Blob([html],{type:'text/html;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;a.click();URL.revokeObjectURL(a.href);
  toast('Descargando '+filename);
}
function reportCSS(){
  return '<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;background:#f8fafc;color:#1f2937;line-height:1.5;padding:20px}h1{font-size:20px;font-weight:700;margin-bottom:4px;color:#111827}h2{font-size:15px;font-weight:600;margin:20px 0 10px;color:#374151;border-bottom:2px solid #e5e7eb;padding-bottom:6px}h3{font-size:13px;font-weight:600;margin:14px 0 8px;color:#4b5563}.subtitle{color:#6b7280;font-size:12px;margin-bottom:20px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:20px}@media(max-width:640px){.grid{grid-template-columns:repeat(2,1fr)}}.card{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px;text-align:center}.card .val{font-size:26px;font-weight:700;color:#111827}.card .lbl{font-size:11px;color:#6b7280;margin-top:2px}.ok{color:#6A0DAD}.fail{color:#dc2626}.warn{color:#d97706}.info{color:#00B894}table{width:100%;border-collapse:collapse;font-size:12px;margin-bottom:16px}th{background:#f9fafb;padding:8px 12px;text-align:left;font-weight:600;color:#4b5563;border-bottom:2px solid #e5e7eb;white-space:nowrap}td{padding:6px 12px;border-bottom:1px solid #f3f4f6;color:#374151}tr:hover td{background:#f9fafb}.num{text-align:right;font-family:SF Mono,Monaco,Consolas,monospace}.bar-wrap{display:flex;align-items:center;gap:6px}.bar-track{height:8px;background:#e5e7eb;border-radius:4px;flex:1;min-width:60px}.bar-fill{height:100%;border-radius:4px}.bar-fill.ok{background:#6A0DAD}.bar-fill.fail{background:#dc2626}.bar-fill.warn{background:#d97706}.bar-val{font-size:10px;font-family:monospace;min-width:50px;text-align:right;color:#6b7280}.hv-card{background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:14px;margin-bottom:12px}.hv-head{display:flex;align-items:center;gap:10px;margin-bottom:8px;flex-wrap:wrap}.hv-op{font-size:14px;font-weight:700;color:#111827}.hv-shift{font-size:10px;padding:2px 8px;border-radius:99px;font-weight:600}.hv-shift.manana{background:#dbeafe;color:#1d4ed8}.hv-shift.tarde{background:#fef3c7;color:#92400e}.hv-shift.noche{background:#ede9fe;color:#5b21b6}.hv-shift.admin{background:#ede5ff;color:#4A0A80}.hv-time{font-size:10px;color:#9ca3af;font-family:monospace}.hv-text{font-size:13px;color:#374151;line-height:1.6;white-space:pre-wrap;word-break:break-word}.hv-checks{margin-top:8px;font-size:11px;color:#6b7280;display:flex;gap:16px;flex-wrap:wrap}.hv-checks .chk-ok{color:#6A0DAD;font-weight:600}.hv-checks .chk-fail{color:#dc2626;font-weight:600}.footer{margin-top:30px;padding-top:12px;border-top:1px solid #e5e7eb;text-align:center;font-size:10px;color:#9ca3af}@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}.spin-icon{animation:spin 1s linear infinite;}</style>';
}
function reportHeader(title,subtitle){
  return '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>'+title+'</title>'+reportCSS()+'</head><body><h1>'+title+'</h1><div class="subtitle">'+subtitle+'</div>';
}

function downloadDayReport(){
  var dateStr=_dashCalSelected||currentDate;
  var day=store[dateStr]||{date:dateStr,dayType:'DIARIA',pollings:[],backups:[],processes:[],notes:'',timeline:[],handovers:[]};
  const now=new Date();
  let h=reportHeader('Bitacora NOC — '+fmt(dateStr),'Generado: '+_fmt24(new Date()));
  // Day info
  const dt=new Date(dateStr+'T12:00:00');
  const dayNames=['Domingo','Lunes','Martes','Miercoles','Jueves','Viernes','Sabado'];
  h+='<p style="font-size:13px;color:#6b7280;margin-bottom:16px">'+dayNames[dt.getDay()]+' '+fmt(dateStr)+' | Tipo: '+(day.dayType||'DIARIA')+'</p>';
  // Pollings
  h+='<h2>Pollings</h2>';
  if(day.pollings&&day.pollings.length){
    h+='<table><thead><tr><th>Servidor</th><th>Region</th><th>Fase</th><th>Hora</th><th>Duracion</th></tr></thead><tbody>';
    const servers=[...new Set(day.pollings.map(p=>p.server))];
    servers.forEach(srv=>{
      const beg=day.pollings.find(p=>p.server===srv&&p.phase==='BEGINNING');
      const end=day.pollings.find(p=>p.server===srv&&p.phase==='ENDING');
      const reg=beg?beg.region:(end?end.region:'');
      h+='<tr><td>'+escHtml(srv)+'</td><td>'+escHtml(reg)+'</td><td>'+(beg?'Inicio: '+escHtml(beg.time):'—')+'</td><td>'+(end?'Fin: '+escHtml(end.time):'—')+'</td><td>'+(beg&&beg.time&&end&&end.time?calcDur(beg.time,end.time):'—')+'</td></tr>';
    });
    h+='</tbody></table>';
  }else{h+='<p style="color:#6b7280">Sin pollings</p>';}
  // Backups
  h+='<h2>Backups</h2>';
  if(day.backups&&day.backups.length){
    h+='<table><thead><tr><th>Servidor</th><th>Fecha Inicio</th><th>Hora Inicio</th><th>Fecha Fin</th><th>Hora Fin</th><th>Duracion</th><th>Job</th><th>Estado</th></tr></thead><tbody>';
    day.backups.forEach(b=>{
      const stCls=(!b.status||b.status.toUpperCase()==='OK')?'ok':(b.status.toUpperCase().includes('FAIL')?'fail':'warn');
      h+='<tr><td>'+escHtml(b.name)+'</td><td>'+(b.iniDate||currentDate)+'</td><td>'+(b.iniTime||'—')+'</td><td>'+(b.endDate||currentDate)+'</td><td>'+(b.endTime||'—')+'</td><td>'+(b.duration||'—')+'</td><td>'+(b.job||'—')+'</td><td class="'+stCls+'">'+escHtml(b.status||'—')+'</td></tr>';
    });
    h+='</tbody></table>';
  }else{h+='<p style="color:#6b7280">Sin backups</p>';}
  // Processes
  h+='<h2>Procesos</h2>';
  if(day.processes&&day.processes.length){
    h+='<table><thead><tr><th>Proceso</th><th>Estado</th></tr></thead><tbody>';
    day.processes.forEach(p=>{
      const u=(p.status||'').toUpperCase();
      const cls=u==='OK'?'ok':(u==='ERROR'?'fail':'');
      h+='<tr><td>'+escHtml(p.name)+'</td><td class="'+cls+'">'+escHtml(p.status||'—')+'</td></tr>';
    });
    h+='</tbody></table>';
  }else{h+='<p style="color:#6b7280">Sin procesos</p>';}
  // Timeline
  if(day.timeline&&day.timeline.length){
    h+='<h2>Notas del Timeline</h2>';
    day.timeline.forEach(n=>{
      h+='<div class="hv-card"><div class="hv-head"><span class="hv-op">'+escHtml(n.operator||'')+'</span><span class="hv-time">'+escHtml(n.time||'')+'</span></div><div class="hv-text">'+escHtml(n.text)+'</div></div>';
    });
  }
  // Handovers
  if(day.handovers&&day.handovers.length){
    h+='<h2>Pase de Turno</h2>';
    day.handovers.forEach(c=>{
      const css=c.shift==='MANANA'?'manana':c.shift==='TARDE'?'tarde':c.shift==='NOCHE'?'noche':'admin';
      h+='<div class="hv-card"><div class="hv-head"><span class="hv-op">'+escHtml(c.operator)+'</span><span class="hv-shift '+css+'">'+escHtml(c.shiftLabel||c.shift)+'</span><span class="hv-time">'+escHtml(c.timestamp)+'</span></div><div class="hv-text">'+escHtml(c.text)+'</div>';
      h+='<div class="hv-checks"><span class="'+(c.pollOk?'chk-ok':'chk-fail')+'">'+(c.pollOk?'&#10003;':'&#10007;')+' Pollings</span><span class="'+(c.bkpOk?'chk-ok':'chk-fail')+'">'+(c.bkpOk?'&#10003;':'&#10007;')+' Backups</span><span class="'+(c.procOk?'chk-ok':'chk-fail')+'">'+(c.procOk?'&#10003;':'&#10007;')+' Procesos</span></div></div>';
    });
  }
  h+='<div class="footer">Bitacora NOC — bitacoranoc.com | Reporte diario '+dateStr+'</div></body></html>';
  triggerDownload(h,'bitacora_'+dateStr+'.html');
}

function downloadDashReport(){
  const period=document.getElementById('dashPeriod').value;
  const{from,to}=getDateRange();
  const days=getDaysInRange(from,to);
  const periodLabels={week:'Semanal',month:'Mensual',year:'Anual',all:'Historico'};
  let rangeLabel=periodLabels[period];
  if(from&&to)rangeLabel+=' ('+fmtDate(from)+' al '+fmtDate(to)+')';

  let totalPollings=0,completedPollings=0,totalBkps=0,failedBkps=0,okBkps=0;
  let totalProcs=0,okProcs=0,failProcs=0,ncProcs=0;
  let allDurations=[];let serverDurs={};let dailyStats=[];let bkpDurations=[];let procNames={};
  days.forEach(([dateStr,day])=>{
    let pBeg=0,pEnd=0;
    day.pollings.forEach(p=>{
      totalPollings++;if(p.phase==='BEGINNING')pBeg++;if(p.phase==='ENDING')pEnd++;
      if(p.phase==='ENDING'&&p.time){const beg=day.pollings.find(x=>x.server===p.server&&x.phase==='BEGINNING');if(beg&&beg.time){const d=calcDurSecs(beg.time,p.time);if(d!==null&&d>=0){allDurations.push(d);if(!serverDurs[p.server])serverDurs[p.server]=[];serverDurs[p.server].push(d);}}}
    });
    completedPollings+=Math.min(pBeg,pEnd);
    day.backups.forEach(b=>{totalBkps++;if(b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP')))failedBkps++;else okBkps++;if(b.duration){const parts=b.duration.split(':').map(Number);const secs=(parts[0]||0)*3600+(parts[1]||0)*60;if(secs>0)bkpDurations.push(secs);}});
    day.processes.forEach(p=>{totalProcs++;const u=(p.status||'').toUpperCase();if(u==='OK')okProcs++;else if(u==='ERROR')failProcs++;else ncProcs++;});
    dailyStats.push({date:dateStr,pollOk:Math.min(pBeg,pEnd),pollTotal:Math.max(pBeg,pEnd),bkpOk:day.backups.filter(b=>!(b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP')))).length,bkpFail:day.backups.filter(b=>b.status&&(b.status.toUpperCase().includes('FAIL')||b.status.toUpperCase().includes('SUSP'))).length,procOk:day.processes.filter(p=>{const u=(p.status||'').toUpperCase();return u==='OK';}).length,procTotal:day.processes.length});
  });
  const avgDur=allDurations.length?Math.round(allDurations.reduce((a,b)=>a+b,0)/allDurations.length):0;
  const avgBkpDur=bkpDurations.length?Math.round(bkpDurations.reduce((a,b)=>a+b,0)/bkpDurations.length):0;
  const pollPct=totalPollings>0?Math.round(completedPollings/(totalPollings/2)*100):0;
  const bkpPct=totalBkps>0?Math.round(okBkps/totalBkps*100):0;
  const procPct=totalProcs>0?Math.round(okProcs/totalProcs*100):0;
  const now=new Date();

  let h=reportHeader('Dashboard NOC - Reporte','Periodo: '+rangeLabel+' | Generado: '+_fmt24(new Date()));
  // Summary cards
  h+='<div class="grid">';
  h+='<div class="card"><div class="val info">'+days.length+'</div><div class="lbl">Dias con datos</div></div>';
  h+='<div class="card"><div class="val ok">'+pollPct+'%</div><div class="lbl">Pollings completados</div></div>';
  h+='<div class="card"><div class="val '+(bkpPct>=90?'ok':'warn')+'">'+bkpPct+'%</div><div class="lbl">Backups OK ('+okBkps+'/'+totalBkps+')</div></div>';
  h+='<div class="card"><div class="val '+(procPct>=90?'ok':'warn')+'">'+procPct+'%</div><div class="lbl">Procesos OK ('+okProcs+'/'+totalProcs+')</div></div>';
  h+='<div class="card"><div class="val info">'+fmtSecs(avgDur)+'</div><div class="lbl">Dur. promedio polling</div></div>';
  h+='<div class="card"><div class="val info">'+fmtSecs(avgBkpDur)+'</div><div class="lbl">Dur. promedio BKP</div></div>';
  h+='<div class="card"><div class="val warn">'+failedBkps+'</div><div class="lbl">Backups fallidos</div></div>';
  h+='<div class="card"><div class="val fail">'+failProcs+'</div><div class="lbl">Procesos con Error</div></div>';
  h+='</div>';
  // Daily table
  h+='<h2>Desglose por dia</h2>';
  if(dailyStats.length){
    h+='<table><thead><tr><th>Fecha</th><th class="num">Pollings OK</th><th class="num">Pollings Total</th><th class="num">BKP OK</th><th class="num">BKP Fail</th><th class="num">Proc OK</th><th class="num">Proc Total</th><th>Completitud</th></tr></thead><tbody>';
    dailyStats.forEach(d=>{
      const total=d.pollTotal+d.bkpOk+d.bkpFail+d.procTotal;const done=d.pollOk+d.bkpOk+d.procOk;
      const pct=total>0?Math.round(done/total*100):0;const cls=pct>=90?'ok':pct>=70?'warn':'fail';
      h+='<tr><td>'+d.date+'</td><td class="num '+(d.pollOk>=d.pollTotal?'ok':'')+'">'+d.pollOk+'</td><td class="num">'+d.pollTotal+'</td><td class="num ok">'+d.bkpOk+'</td><td class="num '+(d.bkpFail>0?'fail':'')+'">'+d.bkpFail+'</td><td class="num ok">'+d.procOk+'</td><td class="num">'+d.procTotal+'</td>';
      h+='<td><div class="bar-wrap"><div class="bar-track"><div class="bar-fill '+cls+'" style="width:'+pct+'%"></div></div><span class="bar-val">'+pct+'%</span></div></td></tr>';
    });
    h+='</tbody></table>';
  }
  // Server times
  const serverAvgs=Object.entries(serverDurs).map(([s,durs])=>({server:s,avg:Math.round(durs.reduce((a,b)=>a+b,0)/durs.length),count:durs.length,min:Math.min(...durs),max:Math.max(...durs)})).sort((a,b)=>b.avg-a.avg);
  if(serverAvgs.length){
    h+='<h2>Tiempos por servidor</h2><table><thead><tr><th>Servidor</th><th class="num">Promedio</th><th class="num">Minimo</th><th class="num">Maximo</th><th class="num">Registros</th></tr></thead><tbody>';
    serverAvgs.forEach(s=>{h+='<tr><td>'+s.server+'</td><td class="num">'+fmtSecs(s.avg)+'</td><td class="num">'+fmtSecs(s.min)+'</td><td class="num '+(s.max>7200?'fail':s.max>3600?'warn':'')+'">'+fmtSecs(s.max)+'</td><td class="num">'+s.count+'</td></tr>';});
    h+='</tbody></table>';
  }
  h+='<div class="footer">Bitacora NOC — bitacoranoc.com | Reporte generado el '+_fmt24(new Date())+'</div></body></html>';
  triggerDownload(h,'dashboard_noc_'+new Date().toISOString().split('T')[0]+'.html');
}

function downloadCierresReport(){
  const now=new Date();const allCierres=[];
  Object.entries(store).forEach(([dateStr,day])=>{
    if(day.handovers)day.handovers.forEach(h=>allCierres.push({...h,date:dateStr}));
  });
  allCierres.sort((a,b)=>b.timestamp.localeCompare(a.timestamp));
  let h=reportHeader('Pases de Turno — NOC','Todos los registros | Generado: '+_fmt24(new Date()));
  if(!allCierres.length){h+='<p style="color:#6b7280;padding:30px;text-align:center">No hay pases de turno registrados</p>';}
  else{
    h+='<p style="font-size:12px;color:#6b7280;margin-bottom:16px">Total: '+allCierres.length+' pase(s) de turno</p>';
    allCierres.forEach(c=>{
      const css=c.shift==='MANANA'?'manana':c.shift==='TARDE'?'tarde':c.shift==='NOCHE'?'noche':'admin';
      h+='<div class="hv-card">';
      h+='<div class="hv-head"><span class="hv-op">'+escHtml(c.operator)+'</span><span class="hv-shift '+css+'">'+escHtml(c.shiftLabel||c.shift)+'</span><span class="hv-time">'+escHtml(c.date)+' — '+escHtml(c.timestamp)+'</span></div>';
      h+='<div class="hv-text">'+escHtml(c.text)+'</div>';
      h+='<div class="hv-checks">';
      h+='<span class="'+(c.pollOk?'chk-ok':'chk-fail')+'">' + (c.pollOk?'&#10003;':'&#10007;')+' Pollings</span>';
      h+='<span class="'+(c.bkpOk?'chk-ok':'chk-fail')+'">' + (c.bkpOk?'&#10003;':'&#10007;')+' Backups</span>';
      h+='<span class="'+(c.procOk?'chk-ok':'chk-fail')+'">' + (c.procOk?'&#10003;':'&#10007;')+' Procesos</span>';
      h+='</div></div>';
    });
  }
  h+='<div class="footer">Bitacora NOC — bitacoranoc.com | Pases de turno al '+_fmt24(new Date())+'</div></body></html>';
  triggerDownload(h,'pases_turno_'+new Date().toISOString().split('T')[0]+'.html');
}

// Close notif panel on outside click
document.addEventListener('click',e=>{
  const wrap=document.getElementById('notifWrap');
  if(wrap&&!e.target.closest('#notifWrap')){
    document.getElementById('notifPanel').classList.remove('show');
  }
  // Close admin menu on outside click (overlay handles it, this is backup)
  if(!e.target.closest('#adminMenuWrap')&&!e.target.closest('.admin-menu')&&!e.target.closest('.admin-overlay')){
    closeAdminMenu();
  }
  // Close export dropdown on outside click
  var edd=document.getElementById('exportDropdown');
  if(edd&&!e.target.closest('#exportBtnWrap')){
    edd.classList.remove('show');
  }
});

// Show/hide cierre+notif buttons on login
function showTurnoButtons(){
  const show=!!currentUser&&!isReadOnly();
  document.getElementById('cierreBtn').style.display=show?'':'none';
  if(show&&currentUser){
    const sk=currentUser.shiftKey||'ADMIN';
    const lbl=SHIFT_LABELS[sk]||sk;
    const txt=document.getElementById('cierreBtnText');
    if(sk==='ADMIN'){
      txt.textContent='Pase de Turno';
    }else{
      txt.textContent='Pase de Turno '+lbl;
    }
  }
  document.getElementById('notifWrap').style.display=!!currentUser?'':'none';
}
// Post-login helpers (called after enterApp succeeds)
function forceSync(){
  setSyncStatus('saving');
  ghFetchAll().then(function(ghData){
    if(Object.keys(ghData).length>0){
      for(const[k,v]of Object.entries(ghData)){store[k]=v;}
      for(const[k,v]of Object.entries(INITIAL_DATA)){if(!store[k])store[k]=JSON.parse(JSON.stringify(v));}
      try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
    }
    setSyncStatus('ok');
    render();
    toast('Sincronizaci\u00f3n completada');
  }).catch(function(e){
    console.warn('Force sync failed',e);
    setSyncStatus('error','Error al sincronizar');
    toast('Error al sincronizar con GitHub');
  });
}
async function _postLogin(){
  showTurnoButtons();
  populateOperatorSelect();
  if(currentUser){
    console.log('[sync] _postLogin: sincronizando desde GitHub...');
    await syncFromGitHub();
    const day=getDay(currentDate);
    renderNovedades(day);updateNotifBadge(day);renderTimeline(day);
    console.log('[sync] _postLogin completado. Pollings en fecha actual:',day.pollings?day.pollings.length:0);
  }
}

// Alerta al cerrar navegador sin hacer Pase de Turno
window.addEventListener('beforeunload', function(e){
  if(!currentUser) return;
  if(currentUser.role!=='operator') return;
  var day=store[currentDate];
  var sk=currentUser.shiftKey||'';
  if(!sk) return;
  var hasCierre=day&&day.handovers&&day.handovers.some(function(h){return h.shift===sk;});
  if(!hasCierre){
    e.preventDefault();
    e.returnValue='';
  }
});

// Patch enterApp so post-login runs for ALL login paths
const __origEnterApp=enterApp;
enterApp=function(username,forceShift){
  __origEnterApp(username,forceShift);
  _postLogin();
};

// Patch doLogin (single-shift operators go straight to enterApp, already covered)
// The doLogin function is already overridden below (line ~2809) to use _getEffectivePass.

// Patch checkSession (session restore)
const __origCheckSession=checkSession;
checkSession=function(){
  __origCheckSession();
  // checkSession restores the session but does NOT call enterApp,
  // so _postLogin (which triggers syncFromGitHub) never runs.
  // We must call it explicitly to sync data from GitHub.
  if(currentUser){
    // Asegurar chat visible para todos los logueados (doble garantia)
    var fab=document.getElementById('chatFab');
    if(fab&&fab.style.display==='none')fab.style.display='flex';
    _postLogin();
  }
};

const __origRender=render;
render=function(){
  __origRender();
  if(currentUser){
    const day=getDay(currentDate);
    renderNovedades(day);updateNotifBadge(day);renderTimeline(day);
    populateOperatorSelect();
  }
};
const __origDoLogout=doLogout;
doLogout=function(){
  __origDoLogout();
  showTurnoButtons();
  document.getElementById('novedadesSection').style.display='none';
  document.getElementById('notifPanel').classList.remove('show');
};

// ===== AUDIT VIEW =====
function openAuditView(){
  // Collect all audit entries from all days
  var entries=[];
  Object.keys(store).sort().reverse().forEach(function(d){
    var day=store[d];
    if(day.audit){
      day.audit.forEach(function(a){
        entries.push(Object.assign({},a,{date:d}));
      });
    }
  });
  var overlay=document.getElementById('auditOverlay');
  var body=document.getElementById('auditBody');
  if(!entries.length){
    body.innerHTML='<div style="text-align:center;padding:40px 20px;color:var(--gray-400)"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin-bottom:12px;opacity:.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg><p style="font-size:14px">No hay registros de auditoria</p></div>';
  } else {
    var h='<table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr><th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--gray-200);font-size:11px;color:var(--gray-500);text-transform:uppercase">Fecha</th><th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--gray-200);font-size:11px;color:var(--gray-500);text-transform:uppercase">Hora</th><th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--gray-200);font-size:11px;color:var(--gray-500);text-transform:uppercase">Tipo</th><th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--gray-200);font-size:11px;color:var(--gray-500);text-transform:uppercase">Usuario</th><th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--gray-200);font-size:11px;color:var(--gray-500);text-transform:uppercase">Detalle / Motivo</th></tr></thead><tbody>';
    entries.forEach(function(e){
      var dt=e.timestamp.split(' ');
      var isReopen=e.type==='reapertura';
      var typeStyle=isReopen?'background:#fef2f2;color:#dc2626;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600':'background:#ecfdf5;color:#059669;padding:2px 8px;border-radius:99px;font-size:10px;font-weight:600';
      var typeLabel=isReopen?'REAPERTURA':'CIERRE';
      var detail=isReopen?(e.reason||'Sin motivo'):(e.detail||'');
      h+='<tr style="border-bottom:1px solid var(--gray-100)"><td style="padding:8px 10px;white-space:nowrap">'+dt[0]+'</td><td style="padding:8px 10px;white-space:nowrap;font-family:monospace;font-size:11px">'+dt[1]+'</td><td style="padding:8px 10px"><span style="'+typeStyle+'">'+typeLabel+'</span></td><td style="padding:8px 10px;font-weight:500">'+escHtml(e.user)+'</td><td style="padding:8px 10px;color:var(--gray-600);max-width:300px;word-break:break-word">'+escHtml(detail)+'</td></tr>';
    });
    h+='</tbody></table>';
    body.innerHTML=h;
  }
  overlay.classList.add('show');
}
function closeAuditView(){document.getElementById('auditOverlay').classList.remove('show');}

// ===== SELF PASSWORD CHANGE =====
function chgpwOpen(){
  document.getElementById('chgpwUser').value=document.getElementById('loginUser').value.trim().toUpperCase();
  document.getElementById('chgpwCurrent').value='';
  document.getElementById('chgpwNew').value='';
  document.getElementById('chgpwMsg').textContent='';
  document.getElementById('chgpwMsg').className='chgpw-msg';
  document.getElementById('chgpwApply').disabled=false;
  document.getElementById('chgpwOverlay').classList.add('show');
  document.getElementById('chgpwCurrent').focus();
}
function chgpwClose(){
  document.getElementById('chgpwOverlay').classList.remove('show');
  document.getElementById('loginError').textContent='';
}
async function selfChangePass(){
  var msgEl=document.getElementById('chgpwMsg');
  var btnEl=document.getElementById('chgpwApply');
  var username=document.getElementById('chgpwUser').value.trim().toUpperCase();
  var currentPass=document.getElementById('chgpwCurrent').value;
  var newPass=document.getElementById('chgpwNew').value;
  if(!username||!USERS[username]){
    msgEl.textContent='Usuario no v\u00e1lido';msgEl.className='chgpw-msg err';return;
  }

  if(!newPass){
    msgEl.textContent='Ingrese la nueva contrase\u00f1a';msgEl.className='chgpw-msg err';return;
  }
  var pwErr=_passPolicyError(newPass);
  if(pwErr){msgEl.textContent=pwErr;msgEl.className='chgpw-msg err';return;}
  btnEl.disabled=true;
  var okChg=false;
  try{okChg=await sbRpc('change_password',{p_user:username,p_old:currentPass,p_new:newPass});}
  catch(e){btnEl.disabled=false;msgEl.textContent=e.message||'Error de conexi\u00f3n';msgEl.className='chgpw-msg err';return;}
  if(!okChg){btnEl.disabled=false;msgEl.textContent='Contrase\u00f1a actual incorrecta';msgEl.className='chgpw-msg err';return;}
  var now=new Date();
  var todayStr=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
  if(!store[todayStr])getDay(todayStr);
  var day=store[todayStr];
  if(!day.audit)day.audit=[];
  var ts=_fmt24(new Date());
  day.audit.push({type:'password_change',user:username,timestamp:ts,detail:'Cambio de contrase\u00f1a propio (self-service)'});
  if(_sbTok()){try{await ghPushDay(todayStr,day);}catch(e){}}
  msgEl.textContent='Contrase\u00f1a cambiada con \u00e9xito';msgEl.className='chgpw-msg ok';
  setTimeout(function(){chgpwClose();},1800);
}


// ===== PASSWORD RESET (ADMIN) =====
function _getPasswordOverrides(){return _passOverrides||{};}
function _setPasswordOverrides(o){_passOverrides=o;}
var _passOverrides=null;
var _passFileSHA=null;

async function ghFetchPasswords(){}
async function ghPushPasswords(){}
function _applyPasswordOverrides(){
  // Passwords are now stored exclusively in passwords.json (GitHub)
  // _getEffectivePass reads directly from _passOverrides
}

// Las contrasenas se validan y guardan en el servidor (Supabase, bcrypt). El navegador nunca las ve.
function _passPolicyError(p){
  if(p.length<10)return 'M\u00ednimo 10 caracteres';
  if(!/[A-Za-z]/.test(p)||!/[0-9]/.test(p))return 'Debe tener letras y n\u00fameros';
  if(/^atos/i.test(p))return 'No uses contrase\u00f1as tipo Atos...';
  return '';
}
function _randomPass(){
  var cs='ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  var a=new Uint32Array(12);crypto.getRandomValues(a);
  var out='';for(var i=0;i<a.length;i++)out+=cs[a[i]%cs.length];
  if(!/[0-9]/.test(out)||!/[A-Za-z]/.test(out))return _randomPass();
  return out.slice(0,4)+'-'+out.slice(4,8)+'-'+out.slice(8);
}
function _getEffectivePass(username){return USERS[username]?'set':null;}

function openResetPassModal(){
  _adminGate(function(){
    var h='<div class=\"resetpass-list\">';
    var keys=Object.keys(USERS).sort();
    for(var i=0;i<keys.length;i++){
      var k=keys[i];
      var u=USERS[k];
      var isOp=u.role==='operator';
      var roleClass=isOp?'op':'adm';
      var roleLabel=isOp?'Operador':'Admin';
      var name=u.name||k;
      var currentPass=_getEffectivePass(k);
      var masked=currentPass?'\u2022\u2022\u2022\u2022\u2022\u2022':'---';
      h+='<div class=\"resetpass-row\" id=\"rprow_'+k+'\">'
        +'<div class=\"resetpass-info\">'
        +'<span class=\"resetpass-user\">'+k+'</span>'
        +'<span class=\"resetpass-name\">'+escHtml(name)+'</span>'
        +'<span class=\"resetpass-role '+roleClass+'\">'+roleLabel+'</span>'
        +'</div>'
        +'<div class=\"resetpass-actions\">'
        +'<span style=\"font-size:11px;color:var(--gray-400);margin-right:4px\">Actual: '+masked+'</span>'
        +'<input class=\"resetpass-input\" type=\"password\" id=\"rpinput_'+k+'\" placeholder=\"Nueva contraseña\" onkeydown=\"if(event.key===\'Enter\')resetPass(\''+k+'\')\">'
        +'<button class=\"resetpass-apply\" onclick=\"resetPass(\''+k+'\')\">Guardar</button>'
        +(currentPass&&!isOp?'':'<button class=\"resetpass-reset\" onclick=\"resetToDefault(\''+k+'\')\">Blanquear</button>')
        +'</div></div>';
    }
    h+='</div><div class=\"resetpass-hint\">Las contrase\u00f1as se guardan cifradas en el servidor.</div>';

    document.getElementById('modalTitle').textContent='Blanquear / Cambiar Contrase\u00f1as';
    document.getElementById('modalBody').innerHTML=h;
    document.getElementById('modalFooter').innerHTML='<button class=\"btn btn-outline\" onclick=\"closeModal()\">Cerrar</button>';
    openModal();
  });
}

async function resetPass(username){
  var input=document.getElementById('rpinput_'+username);
  if(!input)return;
  var newPass=input.value.trim();
  if(!newPass){
    toast('Ingrese una contrase\u00f1a','warn');
    return;
  }
  var pwErr=_passPolicyError(newPass);
  if(pwErr){
    toast(pwErr,'warn');
    return;
  }
  try{await sbRpc('admin_set_password',{p_token:_sbTok(),p_user:username,p_new:newPass});}
  catch(e){toast(e.message||'Error al guardar','warn');return;}
  toast('Contrase\u00f1a de '+username+' actualizada');
  openResetPassModal();
}

async function resetToDefault(username){
  var u=USERS[username];
  if(!u)return;
  var tempPass=_randomPass();
  try{await sbRpc('admin_set_password',{p_token:_sbTok(),p_user:username,p_new:tempPass});}
  catch(e){toast(e.message||'Error al blanquear','warn');return;}
  openResetPassModal();
  window.prompt('Contrase\u00f1a temporal de '+username+' (copiala y pasasela al operador):',tempPass);
}


// On load, fetch password overrides from GitHub, sync data, then render
(async function(){
  console.log('[init] Iniciando carga...');
  loadStoreLocal();
  // Sincroniza solo si hay una sesion abierta
  if(_sbTok()){
    try{
      setSyncStatus('saving');
      const ghData=await ghFetchAll();
      console.log('[init] ghFetchAll devolvió',Object.keys(ghData).length,'días');
      if(Object.keys(ghData).length>0){
        for(const[k,v]of Object.entries(ghData)){store[k]=v;}
        for(const[k,v]of Object.entries(INITIAL_DATA)){if(!store[k])store[k]=JSON.parse(JSON.stringify(v));}
        try{localStorage.setItem('bitacora_v2',JSON.stringify(store));}catch(e){}
      }
      setSyncStatus('ok');
    }catch(e){
      console.error('[init] Init sync failed',e);
      setSyncStatus('error','Error al sincronizar');
    }
  }
  checkSession();
  render();
  // SAFEGUARD: asegurar chat visible para cualquier usuario logueado
  if(currentUser){
    var _fab=document.getElementById('chatFab');
    if(_fab)_fab.style.display='flex';
    startChatPoll();
    console.log('[init] Chat habilitado para',currentUser.username);
  }
  // Event delegation para cierre de pestañas de chat (evita problemas con onclick inline)
  document.getElementById('chatConvTabs').addEventListener('click',function(e){
    var btn=e.target.closest('.tab-close');
    if(!btn)return;
    e.stopPropagation();
    e.preventDefault();
    var u=btn.getAttribute('data-close-user');
    if(u){
      console.log('[chat] Cerrando conversaci\u00f3n con:',u);
      _chatCloseConv(u);
    }
  });
  console.log('[init] Carga completada. Store tiene',Object.keys(store).length,'claves, currentDate=',currentDate,', pollings=',(store[currentDate]&&store[currentDate].pollings||[]).length);
})();


// ===== NOVEDADES SYSTEM =====
var _novData=[];
var _novSHA=null;
var _novFile='_novedades.json';

async function novLoad(){
  try{
    var resp=await ghApi(GH_API+'/'+_novFile+'?ref='+GH_CONFIG.branch+'&_t='+Date.now(),{headers:GH_HEADERS,cache:'no-store'});
    if(resp.status===404){_novData=[];_novSHA=null;return;}
    if(!resp.ok)throw new Error(resp.status);
    var data=await resp.json();
    _novSHA=data.sha;
    var b64=(data.content||'').replace(/\s/g,'');
    var fresh=JSON.parse(decodeURIComponent(escape(atob(b64))));
    var oldLen=_novData.length;
    _novData=fresh;
    // Si hay mas novedades que antes y estamos logueados, notificar
    if(currentUser && fresh.length>oldLen){
      var read=novGetRead();
      var newUnread=fresh.filter(function(n){return !read[n.id];});
      if(newUnread.length>0){
        novUpdateBadge();
        toast('Tenes '+newUnread.length+' novedad'+(newUnread.length>1?'es':'')+' nueva'+(newUnread.length>1?'s':''));
      }
    }
  }catch(e){console.warn('[novedades] Error cargando:',e);}
}

var _novPollTimer=null;
var _NOV_POLL_INTERVAL=10000;
function startNovPoll(){
  if(_novPollTimer)return;
  console.log('[novedades] Iniciando polling cada',_NOV_POLL_INTERVAL,'ms');
  _novPollTimer=setInterval(function(){
    if(!currentUser){stopNovPoll();return;}
    novLoad();
  },_NOV_POLL_INTERVAL);
}
function stopNovPoll(){
  if(_novPollTimer){clearInterval(_novPollTimer);_novPollTimer=null;}
  console.log('[novedades] Polling detenido');
}

async function novSave(){
  if(!isAdmin())return;
  var b64=utf8ToBase64(JSON.stringify(_novData,null,2));
  var body={message:'novedades: actualizar',content:b64,branch:GH_CONFIG.branch};
  if(_novSHA)body.sha=_novSHA;
  var resp=await ghApi(GH_API+'/'+_novFile,{method:'PUT',headers:GH_HEADERS,body:JSON.stringify(body)});
  if(!resp.ok)throw new Error('Guardar novedades: '+resp.status);
  var data=await resp.json();
  _novSHA=data.content.sha;
  console.log('[novedades] Guardado OK');
}

function novGetRead(){
  try{var r=localStorage.getItem('bitacora_nov_read');return r?JSON.parse(r):{};}catch(e){return {};}
}
function novSetRead(obj){
  try{localStorage.setItem('bitacora_nov_read',JSON.stringify(obj));}catch(e){}
}

function novGetUnreadCount(){
  var read=novGetRead();
  return _novData.filter(function(n){return !read[n.id];}).length;
}

function novUpdateBadge(){
  var badge=document.getElementById('novBadge');
  if(!badge)return;
  var count=novGetUnreadCount();
  if(count>0){badge.textContent=count>9?'9+':count;badge.classList.add('show');}
  else{badge.classList.remove('show');}
}

function toggleNovPanel(){
  var panel=document.getElementById('novPanel');
  if(panel.classList.contains('show')){panel.classList.remove('show');}
  else{novRenderList();panel.classList.add('show');}
}

function novRenderList(){
  var list=document.getElementById('novList');
  if(!_novData.length){list.innerHTML='<div class="nov-empty">Sin novedades</div>';novUpdateBadge();return;}
  var read=novGetRead();
  var html='';
  var items=[].concat(_novData).reverse();
  items.forEach(function(n){
    var isUnread=!read[n.id];
    html+='<div class="nov-item'+(isUnread?' unread':'')+'" onclick="openNovDetail(\''+n.id+'\')">';
    html+='<div class="nov-item-head"><span>'+escHtml(n.date)+'</span></div>';
    html+='<div class="nov-item-text">'+escHtml(n.text)+'</div>';
    html+='</div>';
  });
  list.innerHTML=html;
  novUpdateBadge();
}

function markNovRead(){
  var read=novGetRead();
  _novData.forEach(function(n){read[n.id]=true;});
  novSetRead(read);
  novRenderList();
  toast('Novedades marcadas como leidas');
}

async function novShowPopup(){
  await novLoad();
  var unread=_novData.filter(function(n){return !novGetRead()[n.id];});
  if(!unread.length)return;
  var body=document.getElementById('novPopupBody');
  var countEl=document.getElementById('novPopupCount');
  countEl.textContent=unread.length;
  var html='';
  unread.reverse().forEach(function(n){
    html+='<div class="nov-popup-item">';
    html+='<div class="nov-popup-item-time">'+escHtml(n.date)+'</div>';
    html+='<div class="nov-popup-item-text">'+escHtml(n.text)+'</div>';
    html+='</div>';
  });
  body.innerHTML=html;
  document.getElementById('novPopupOverlay').classList.add('show');
}

function closeNovPopup(){
  document.getElementById('novPopupOverlay').classList.remove('show');
  var read=novGetRead();
  _novData.forEach(function(n){read[n.id]=true;});
  novSetRead(read);
  novUpdateBadge();
  novRenderList();
}

var _novDetailId=null;
function openNovDetail(nid){
  document.getElementById('novPanel').classList.remove('show');
  _novDetailId=nid;
  var n=_novData.find(function(x){return x.id===nid;});
  if(!n)return;
  var read=novGetRead();
  read[n.id]=true;
  novSetRead(read);
  novUpdateBadge();
  var body=document.getElementById('novDetailBody');
  var html='<div class="nov-detail-time">'+escHtml(n.date)+'</div>';
  html+='<div class="nov-detail-text">'+escHtml(n.text)+'</div>';
  body.innerHTML=html;
  document.getElementById('novDetailOverlay').classList.add('show');
}

function closeNovDetail(){
  document.getElementById('novDetailOverlay').classList.remove('show');
  _novDetailId=null;
  novRenderList();
}

function openNovAdminModal(){
  document.getElementById('modalTitle').textContent='Centro de Novedades';
  var html='<div style="margin-bottom:16px">';
  html+='<label style="font-size:13px;font-weight:600;color:var(--gray-700);display:block;margin-bottom:6px">Nueva novedad</label>';
  html+='<textarea class="nov-admin-input" id="novNewText" placeholder="Escribi la novedad aqui..."></textarea>';
  html+='<div class="nov-admin-actions"><span style="font-size:11px;color:var(--gray-400)">Se publica inmediatamente</span>';
  html+='<button class="btn btn-primary" style="font-size:13px;padding:8px 20px" onclick="novPublish()">Publicar</button>';
  html+='</div></div>';
  html+='<hr style="border:none;border-top:1px solid var(--gray-200);margin:16px 0">';
  html+='<div style="font-size:13px;font-weight:600;color:var(--gray-700);margin-bottom:10px">Novedades activas ('+_novData.length+')</div>';
  if(_novData.length){
    var items=[].concat(_novData).reverse();
    items.forEach(function(n){
      html+='<div style="padding:12px;background:var(--gray-50);border-radius:8px;border:1px solid var(--gray-100);margin-bottom:8px">';
      html+='<div style="display:flex;justify-content:space-between;align-items:start;gap:8px">';
      html+='<div style="flex:1;min-width:0">';
      html+='<div style="font-size:11px;color:var(--gray-400);font-family:\'SF Mono\',Monaco,Consolas,monospace;margin-bottom:4px">'+escHtml(n.date)+'</div>';
      html+='<div style="font-size:13px;color:var(--gray-700);line-height:1.5;white-space:pre-wrap;word-break:break-word">'+escHtml(n.text)+'</div>';
      html+='</div>';
      html+='<button class="nov-admin-del" onclick="novDelete(\''+n.id+'\')">Eliminar</button>';
      html+='</div></div>';
    });
  }else{
    html+='<div style="font-size:13px;color:var(--gray-400);text-align:center;padding:20px">Sin novedades publicadas</div>';
  }
  document.getElementById('modalBody').innerHTML=html;
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>';
  openModal();
}

async function novPublish(){
  var ta=document.getElementById('novNewText');
  var text=ta.value.trim();
  if(!text){toast('Escribi algo antes de publicar');return;}
  _novData.push({id:Date.now().toString(36)+Math.random().toString(36).substr(2,5),text:text,date:_fmt24(new Date()),author:currentUser.username,});
  try{
    await novSave();
    ta.value='';
    openNovAdminModal();
    novUpdateBadge();
    toast('Novedad publicada');
  }catch(e){
    console.error('[novedades] Error publicando:',e);
    toast('Error al publicar');
  }
}

async function novDelete(nid){
  if(!confirm('Eliminar esta novedad?'))return;
  _novData=_novData.filter(function(n){return n.id!==nid;});
  try{
    await novSave();
    openNovAdminModal();
    novUpdateBadge();
    toast('Novedad eliminada');
  }catch(e){
    console.error('[novedades] Error eliminando:',e);
    toast('Error al eliminar');
  }
}
