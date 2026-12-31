
function showWebUpdate(){
 if(document.getElementById('webUpdate'))return;
 const notice=wsEl(document.body,'div');
 notice.id='webUpdate';
 notice.setAttribute('role','status');
 notice.style.cssText=`
  position:fixed;left:50%;transform:translateX(-50%);z-index:2147483000;
  bottom:calc(max(5rem,var(--mz-composer-height,0px) + .55rem) + env(safe-area-inset-bottom));
  display:flex;align-items:center;gap:.65rem;width:max-content;max-width:calc(100vw - 1.5rem);
  box-sizing:border-box;padding:.5rem .75rem .5rem 1rem;border:1px solid var(--toast-line);
  border-radius:1rem;background:var(--toast-bg);color:var(--toast-fg);
  box-shadow:0 6px 24px #0003;font:14px/1.45 var(--font-body)`;
 if(location.hostname==='preview.slothtale.com'){
  notice.style.bottom='auto';
  notice.style.top='calc(4rem + env(safe-area-inset-top))';
 }
 const copy=wsEl(notice,'div',t('新版本已就绪，刷新即可'));
 const english=wsEl(copy,'div','A new version is ready — refresh');
 english.lang='en';english.hidden=slothLanguage==='en';
 english.style.fontSize='12px';
 const refresh=wsButton(notice,t('刷新'),()=>location.reload());
 refresh.setAttribute('aria-label',t('刷新 / Refresh'));
 refresh.style.cssText='flex:none;padding:.55rem .85rem;background:var(--accent);color:var(--on-accent);border:0;border-radius:.65rem;font-weight:600';
 const dismiss=wsButton(notice,'×',()=>notice.remove());
 dismiss.setAttribute('aria-label',t('稍后 / Later'));
 dismiss.style.cssText='flex:none;background:none;color:inherit;border:0;padding:.35rem;font-size:1.35rem';
}
if(['slothtale.com','preview.slothtale.com'].includes(location.hostname)&&'serviceWorker' in navigator){
 navigator.serviceWorker.addEventListener('message',event=>{
  if(event.data==='slothtale-update-ready')showWebUpdate();
 });
 navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'})
  .then(()=>navigator.serviceWorker.ready)
  .then(registration=>registration.active.postMessage('slothtale-check-version'))
  .catch(()=>{}); // Registration is optional when storage or the network is unavailable.
}

