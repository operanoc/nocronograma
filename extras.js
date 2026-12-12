// Activa la barra lateral fija cuando el usuario logueado tiene menu de admin
(function(){
  function syncSidenav(){
    var w=document.getElementById('adminMenuWrap');
    var on=!!(typeof currentUser!=='undefined'&&currentUser)&&w&&w.style.display!=='none';
    document.documentElement.classList.toggle('sidenav',!!on);
  }
  var mo=new MutationObserver(syncSidenav);
  ['adminMenuWrap','loginOverlay'].forEach(function(id){var el=document.getElementById(id);if(el)mo.observe(el,{attributes:true,attributeFilter:['style','class']});});
  syncSidenav();
})();


// ===== MEJORAS: estado del turno, alertas, pase de turno, PDF, búsqueda en historial, respaldo =====
(function(){
var ALERT_POLL_MIN=90; // minutos de polling iniciado sin fin para alertar

function _todayKey(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function _minsSince(hhmm){if(!hhmm)return 0;var p=hhmm.split(':');var d=new Date();var t=new Date();t.setHours(+p[0],+p[1],0,0);var m=(d-t)/60000;if(m<0)m+=1440;return Math.round(m);}
function _prevSameType(dateKey,dayType){
  var keys=Object.keys(store).filter(function(k){return /^\d{4}-\d{2}-\d{2}$/.test(k)&&k<dateKey&&store[k]&&!store[k]._stub&&(store[k].dayType||'DIARIA')===dayType&&((store[k].pollings||[]).length||(store[k].processes||[]).length);}).sort();
  return keys.length?store[keys[keys.length-1]]:null;
}

// Calcula pendientes y alertas de un día (opcionalmente de un turno)
window.computeShiftStatus=function(dateKey,shiftKey){
  var day=store[dateKey]||{pollings:[],backups:[],processes:[]};
  var res={enCurso:[],sinAc:[],faltan:[],bkpErr:[],bkpAbiertos:[],procErr:[],procFaltan:[],alertas:[]};
  var byS={};(day.pollings||[]).forEach(function(p){(byS[p.server]=byS[p.server]||[]).push(p);});
  Object.keys(byS).forEach(function(s){
    var e=byS[s],beg=e.find(function(x){return x.phase==='BEGINNING';}),end=e.find(function(x){return x.phase==='ENDING';});
    var sh=beg?beg.shift:(end?end.shift:null);
    if(shiftKey&&shiftKey!=='ADMIN'&&sh&&sh!==shiftKey)return;
    if((beg&&beg.note==='SIN AC')||(end&&end.note==='SIN AC'))res.sinAc.push(s);
    else if(beg&&beg.time&&!(end&&end.time)){
      res.enCurso.push({server:s,time:beg.time});
      if(dateKey===_todayKey()&&_minsSince(beg.time)>=ALERT_POLL_MIN)res.alertas.push({key:'poll:'+dateKey+':'+s,txt:'Polling '+s+' iniciado a las '+beg.time+' sin fin ('+_minsSince(beg.time)+' min)'});
    }
  });
  var prev=_prevSameType(dateKey,day.dayType||'DIARIA');
  if(prev){
    var hoy=new Set(Object.keys(byS));
    var esperados=[...new Set((prev.pollings||[]).map(function(p){return p.server;}))];
    res.faltan=esperados.filter(function(s){return !hoy.has(s);});
    var procHoy=new Set((day.processes||[]).map(function(p){return p.name;}));
    res.procFaltan=[...new Set((prev.processes||[]).map(function(p){return p.name;}))].filter(function(n){return !procHoy.has(n);});
  }
  (day.backups||[]).forEach(function(b){
    var st=(b.status||'').toUpperCase();
    if(st&&st!=='OK'){res.bkpErr.push(b.name+' ('+b.status+')');res.alertas.push({key:'bkp:'+dateKey+':'+b.name+':'+st,txt:'Backup '+b.name+': '+b.status});}
    else if(b.iniTime&&!b.endTime)res.bkpAbiertos.push(b.name);
  });
  (day.processes||[]).forEach(function(p){
    var st=(p.status||'').toUpperCase();
    if(st==='ERROR'){res.procErr.push(p.name);res.alertas.push({key:'proc:'+dateKey+':'+p.name,txt:'Proceso '+p.name+' en ERROR'});}
  });
  res.total=res.enCurso.length+res.sinAc.length+res.faltan.length+res.bkpErr.length+res.bkpAbiertos.length+res.procErr.length+res.procFaltan.length;
  return res;
};

function _chips(list,cls){return list.map(function(x){return '<span class="ss-chip '+(cls||'')+'">'+escHtml(typeof x==='string'?x:(x.server+' · desde '+x.time))+'</span>';}).join('');}
function _row(label,list,cls){return list.length?'<div class="ss-row"><span class="ss-label">'+label+' <b>'+list.length+'</b></span><div class="ss-chips">'+_chips(list,cls)+'</div></div>':'';}

window.renderShiftStatus=function(){
  var host=document.getElementById('shiftStatus');
  if(!host){var anchor=document.querySelector('main .stats');if(!anchor)return;host=document.createElement('div');host.id='shiftStatus';anchor.parentNode.insertBefore(host,anchor);}
  if(!currentUser){host.innerHTML='';return;}
  var sk=currentUser.shiftKey||'ADMIN';
  var st=computeShiftStatus(currentDate,sk);
  var titulo=(sk==='ADMIN'?'Estado del día':'Estado del turno '+(SHIFT_LABELS[sk]||sk));
  var ok=st.total===0;
  var body=ok?'<div class="ss-ok">Sin pendientes</div>':
    _row('Pollings en curso',st.enCurso,'warn')+_row('Pollings SIN AC',st.sinAc,'err')+_row('Pollings sin cargar (vs. día anterior)',st.faltan,'')+
    _row('Backups con error',st.bkpErr,'err')+_row('Backups sin fin',st.bkpAbiertos,'warn')+_row('Procesos en ERROR',st.procErr,'err')+_row('Procesos sin cargar',st.procFaltan,'');
  host.className='card ss-card'+(st.alertas.length?' ss-alert':'');
  host.innerHTML='<div class="card-header"><h2>'+titulo+'</h2><span class="badge '+(ok?'badge-emerald':(st.alertas.length?'badge-rose':'badge-amber'))+'">'+(ok?'OK':st.total+' pendiente'+(st.total>1?'s':''))+'</span></div><div class="ss-body">'+body+'</div>';
};

// Alertas dentro de la app (toast + contador en la pestaña del navegador)
var _baseTitle=document.title,_alertTimer=null;
function _checkAlerts(){
  if(!currentUser){document.title=_baseTitle;return;}
  var st=computeShiftStatus(_todayKey(),currentUser.shiftKey||'ADMIN');
  document.title=(st.alertas.length?'('+st.alertas.length+') ':'')+_baseTitle;
  var seen={};try{seen=JSON.parse(sessionStorage.getItem('bitacora_alerts')||'{}');}catch(e){}
  st.alertas.forEach(function(a){if(!seen[a.key]){seen[a.key]=1;toast('⚠ '+a.txt,'warn');}});
  try{sessionStorage.setItem('bitacora_alerts',JSON.stringify(seen));}catch(e){}
}
function _startAlerts(){if(_alertTimer)return;_checkAlerts();_alertTimer=setInterval(function(){_checkAlerts();if(currentDate===_todayKey())renderShiftStatus();},60000);}

var _origRender=window.render;
window.render=function(){var r=_origRender.apply(this,arguments);try{renderShiftStatus();}catch(e){console.warn('[estado]',e);}return r;};
var _origEnter=window.enterApp;
window.enterApp=function(){var r=_origEnter.apply(this,arguments);_startAlerts();return r;};
if(typeof currentUser!=='undefined'&&currentUser)_startAlerts();

// Pase de turno con resumen de pendientes
var _origCierre=window.openCierreModal;
window.openCierreModal=function(){
  _origCierre.apply(this,arguments);
  var st=computeShiftStatus(currentDate,currentUser.shiftKey||'ADMIN');
  var b=document.getElementById('modalBody');if(!b)return;
  var pollPend=st.enCurso.length+st.sinAc.length+st.faltan.length,bkpPend=st.bkpErr.length+st.bkpAbiertos.length,procPend=st.procErr.length+st.procFaltan.length;
  var box=document.createElement('div');box.className='ss-cierre '+(st.total?'pend':'ok');
  box.innerHTML=st.total?('<b>Pendientes detectados ('+st.total+')</b>'+_row('Pollings en curso',st.enCurso,'warn')+_row('SIN AC',st.sinAc,'err')+_row('Pollings sin cargar',st.faltan,'')+_row('Backups con error',st.bkpErr,'err')+_row('Backups sin fin',st.bkpAbiertos,'warn')+_row('Procesos en ERROR',st.procErr,'err')+_row('Procesos sin cargar',st.procFaltan,'')+
    '<label class="cierre-check" style="margin-top:8px"><input type="checkbox" id="cierrePendOk"> Revisé los pendientes y los dejo informados en las novedades</label>'):'<b>✓ Sin pendientes detectados</b>';
  b.insertBefore(box,b.firstChild);
  var pc=document.getElementById('cierrePollOk'),bc=document.getElementById('cierreBkpOk'),rc=document.getElementById('cierreProcOk');
  if(pc)pc.checked=!pollPend;if(bc)bc.checked=!bkpPend;if(rc)rc.checked=!procPend;
  window._cierrePend=st;
};
var _origSaveCierre=window.saveCierre;
window.saveCierre=function(){
  var st=window._cierrePend;
  if(st&&st.total){
    var chk=document.getElementById('cierrePendOk');
    if(chk&&!chk.checked){toast('Marcá que revisaste los pendientes antes de confirmar','warn');return;}
    var ta=document.getElementById('cierreText');
    if(ta&&ta.value.trim()&&ta.value.indexOf('[Pendientes al cierre]')<0){
      var l=[];
      if(st.enCurso.length)l.push('Pollings en curso: '+st.enCurso.map(function(x){return x.server;}).join(', '));
      if(st.sinAc.length)l.push('SIN AC: '+st.sinAc.join(', '));
      if(st.faltan.length)l.push('Pollings sin cargar: '+st.faltan.join(', '));
      if(st.bkpErr.length)l.push('Backups con error: '+st.bkpErr.join(', '));
      if(st.bkpAbiertos.length)l.push('Backups sin fin: '+st.bkpAbiertos.join(', '));
      if(st.procErr.length)l.push('Procesos en ERROR: '+st.procErr.join(', '));
      if(st.procFaltan.length)l.push('Procesos sin cargar: '+st.procFaltan.join(', '));
      ta.value=ta.value.trim()+'\n\n[Pendientes al cierre]\n- '+l.join('\n- ');
    }
  }
  return _origSaveCierre.apply(this,arguments);
};

// PDF: abre el reporte en una ventana nueva y lanza "Guardar como PDF"
window.printReport=function(fn){
  var orig=window.triggerDownload;
  window.triggerDownload=function(html){
    var w=window.open('','_blank');
    if(!w){toast('Habilitá las ventanas emergentes para generar el PDF','warn');return;}
    w.document.open();w.document.write(html.replace('</head>','<style>@page{size:A4;margin:12mm}body{padding:0}</style></head>'));w.document.close();
    setTimeout(function(){w.focus();w.print();},400);
  };
  try{fn();}finally{window.triggerDownload=orig;}
};

// Búsqueda en todo el historial
window.openHistorySearch=function(){
  document.getElementById('modalTitle').textContent='Buscar en todo el historial';
  document.getElementById('modalBody').innerHTML='<input type="text" id="hsQ" placeholder="Servidor, proceso, backup, texto de nota o pase..." style="width:100%" oninput="runHistorySearch()"><div id="hsRes" class="hs-res"><div class="hs-empty">Escribí al menos 2 letras</div></div>';
  document.getElementById('modalFooter').innerHTML='<button class="btn btn-outline" onclick="closeModal()">Cerrar</button>';
  openModal();setTimeout(function(){var q=document.getElementById('hsQ');if(q)q.focus();},50);
};
window.runHistorySearch=function(){
  var q=(document.getElementById('hsQ').value||'').trim().toLowerCase(),out=document.getElementById('hsRes');
  if(q.length<2){out.innerHTML='<div class="hs-empty">Escribí al menos 2 letras</div>';return;}
  var hits=[];
  Object.keys(store).filter(function(k){return /^\d{4}-\d{2}-\d{2}$/.test(k)&&store[k]&&!store[k]._stub;}).sort().reverse().forEach(function(k){
    var d=store[k],add=function(tipo,txt){if(String(txt||'').toLowerCase().indexOf(q)>=0)hits.push({date:k,tipo:tipo,txt:String(txt)});};
    var seen={};(d.pollings||[]).forEach(function(p){if(!seen[p.server]){seen[p.server]=1;var b=(d.pollings||[]).find(function(x){return x.server===p.server&&x.phase==='BEGINNING';}),e=(d.pollings||[]).find(function(x){return x.server===p.server&&x.phase==='ENDING';});if(p.server.toLowerCase().indexOf(q)>=0)hits.push({date:k,tipo:'Polling',txt:p.server+'  ·  '+(b?b.time:'—')+' → '+(e?e.time:'—')+((b&&b.note)||(e&&e.note)?'  ·  '+((b&&b.note)||(e&&e.note)):'')});}});
    (d.backups||[]).forEach(function(b){if((b.name+' '+(b.job||'')+' '+(b.status||'')).toLowerCase().indexOf(q)>=0)hits.push({date:k,tipo:'Backup',txt:b.name+'  ·  '+(b.status||'')+(b.job?'  ·  JOB '+b.job:'')});});
    (d.processes||[]).forEach(function(p){if((p.name+' '+(p.status||'')).toLowerCase().indexOf(q)>=0)hits.push({date:k,tipo:'Proceso',txt:p.name+'  ·  '+(p.status||'')});});
    (d.timeline||[]).forEach(function(t){add('Nota '+(t.time||''),(t.operator?t.operator+': ':'')+t.text);});
    (d.handovers||[]).forEach(function(h){add('Pase '+(h.shiftLabel||''),(h.operator?h.operator+': ':'')+h.text);});
    if(d.notes)add('Notas',d.notes);
  });
  if(!hits.length){out.innerHTML='<div class="hs-empty">Sin resultados</div>';return;}
  out.innerHTML='<div class="hs-count">'+hits.length+' resultado'+(hits.length>1?'s':'')+(hits.length>200?' (mostrando 200)':'')+'</div>'+hits.slice(0,200).map(function(h){
    return '<div class="hs-item" onclick="goHistoryDate(\''+h.date+'\')"><span class="hs-date">'+fmt(h.date)+'</span><span class="badge badge-gray">'+escHtml(h.tipo)+'</span><span class="hs-txt">'+escHtml(h.txt.length>160?h.txt.slice(0,160)+'…':h.txt)+'</span></div>';
  }).join('');
};
window.goHistoryDate=function(d){closeModal();currentDate=d;if(typeof ghFetchDay==='function'&&(!store[d]||store[d]._stub)){ghFetchDay(d).then(function(x){if(x)store[d]=x;render();});}else render();};

// Respaldo: descarga todo lo guardado en el servidor (solo admin)
window.downloadBackup=async function(){
  try{
    var data=await sbRpc('backup_export',{p_token:_sbTok()});
    var blob=new Blob([JSON.stringify(data,null,1)],{type:'application/json'});
    var a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='bitacora-respaldo-'+_todayKey()+'.json';a.click();URL.revokeObjectURL(a.href);
    toast('Respaldo descargado ('+((data&&data.files)||[]).length+' archivos)');
  }catch(e){toast('No se pudo descargar el respaldo: '+(e.message||e),'warn');}
};

// Botones nuevos
(function(){
  var qb=document.querySelector('.quick-bar');
  if(qb&&!document.getElementById('btnHistSearch')){
    qb.insertAdjacentHTML('beforeend','<div class="sep"></div><button class="btn btn-outline btn-sm" id="btnHistSearch" onclick="openHistorySearch()">Buscar en historial</button><button class="btn btn-outline btn-sm" onclick="printReport(downloadDayReport)">PDF del día</button>');
  }
  var em=document.getElementById('exportDropdown')||[...document.querySelectorAll('button')].map(function(b){return b.parentElement;}).find(function(p){return p&&p.innerHTML.indexOf('downloadDayReport();closeExportMenu()')>=0;});
  if(em&&em.innerHTML.indexOf('printReport')<0){
    em.insertAdjacentHTML('beforeend','<button onclick="printReport(downloadDashReport);closeExportMenu()">Reporte del periodo (PDF)</button><button onclick="printReport(downloadCierresReport);closeExportMenu()">Pases de Turno (PDF)</button><button onclick="printReport(downloadDayReport);closeExportMenu()">Dia seleccionado (PDF)</button>');
  }
  var am=document.getElementById('adminMenu');
  if(am&&!document.getElementById('menuBackup')){
    am.insertAdjacentHTML('beforeend','<button class="menu-item" id="menuBackup" onclick="downloadBackup();closeAdminMenu()"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Descargar respaldo</button>');
  }
})();
})();

// ===== ACCESO LIBRE (sin login) =====
// Entra directo con el usuario que devuelve login_libre() en Supabase.
(function(){
  async function autoEntrar(){
    if(typeof currentUser!=='undefined'&&currentUser)return;
    try{
      var res=await sbRpc('login_libre',{});
      if(!res||!res.token||!USERS[res.username])throw new Error('Sin sesion');
      sessionStorage.setItem('bitacora_sess',res.token);
      if(res.role){USERS[res.username].role=res.role;sessionStorage.setItem('bitacora_role',res.role);}
      _sbExpiredShown=false;
      enterApp(res.username);
    }catch(e){
      console.error('[acceso libre]',e);
      document.getElementById('loginOverlay').classList.remove('hide');
      document.getElementById('loginError').textContent='No se pudo conectar con el servidor. Recarga la pagina.';
    }
  }
  window.autoEntrar=autoEntrar;
  autoEntrar();
})();
