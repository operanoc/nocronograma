// Tema NOC 2026: arma la columna lateral (Notas del turno + Novedades) a la derecha.
// Solo mueve nodos existentes: los ids no cambian, así que app.js y extras.js siguen funcionando igual.
(function(){
  var main=document.querySelector('main');
  if(!main||main.classList.contains('noc-layout'))return;
  var side=document.createElement('aside');
  side.className='noc-side';
  side.setAttribute('aria-label','Notas y novedades del turno');
  var col=document.createElement('div');
  col.className='noc-main';
  ['.timeline-card','#novedadesSection'].forEach(function(sel){
    var el=main.querySelector(sel);
    if(el)side.appendChild(el);
  });
  while(main.firstChild)col.appendChild(main.firstChild);
  main.appendChild(col);
  main.appendChild(side);
  main.classList.add('noc-layout');
})();
