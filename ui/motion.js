// Small, interruptible motion layer. UI actions commit immediately; motion never
// delays the engine or locks a control. Only opacity/transform run continuously.
(() => {
  'use strict';
  const media=matchMedia('(prefers-reduced-motion: reduce)');
  // The same curves and durations as the --ease-* / --t-* tokens in style.css: one motion language.
  const ease='cubic-bezier(.16,1,.3,1)', easeInOut='cubic-bezier(.4,0,.2,1)';
  const T={instant:90,fast:140,base:220,slow:340,long:520};
  const running=new Map();
  function cancel(el){running.get(el)?.cancel();running.delete(el);}
  function animate(el,frames,options={}){
    if(!el || (media.matches && !options.force) || typeof el.animate!=='function')return null;
    cancel(el);
    const a=el.animate(frames,{duration:T.base,easing:ease,...options});running.set(el,a);
    a.finished.then(()=>{if(running.get(el)===a)running.delete(el);},()=>{});
    return a;
  }
  function enter(el,delay=0){
    if(el?.getBoundingClientRect().height)animate(el,[{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],{duration:T.base,delay});
  }
  const layoutSelector='.stage,.pick,.results,.result,.result-actions,.go > *, .inspector > *, .delivery > *, .lane,.model-row,.sheet-foot,.mash-slot,.mash-result,.mash-controls,.mash-summary,.mash-go,.mash-stale';
  const pending=new Map();let frame=0;
  function capture(root){
    const map=new Map();root.querySelectorAll(layoutSelector).forEach(el=>{
      if(running.has(el))return;
      const r=el.getBoundingClientRect();if(r.width && r.height)map.set(el,r);
    });return map;
  }
  function layout(change,root=document.querySelector('main:not([hidden])')){
    if(media.matches || !root){change();return;}
    if(!pending.has(root))pending.set(root,capture(root));
    change();
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;const batches=[...pending];pending.clear();
      batches.forEach(([root,before])=>{
      root.querySelectorAll(layoutSelector).forEach(el=>{
        const r=el.getBoundingClientRect();if(!r.width || !r.height)return;
        const old=before.get(el);if(!old){enter(el);return;}
        const x=old.left-r.left,y=old.top-r.top;
        const size=el.matches('.stage')?` scale(${old.width/r.width},${old.height/r.height})`:'';
        if(Math.abs(x)+Math.abs(y)>.5 || (size && Math.abs(old.height-r.height)>.5)){
          const original=el.style.transformOrigin;el.style.transformOrigin='top left';
          const a=animate(el,[{transform:`translate(${x}px,${y}px)${size}`},{transform:'none'}],{duration:T.slow});
          if(a)a.finished.then(()=>el.style.transformOrigin=original,()=>el.style.transformOrigin=original);
        }
      });
      });
    });
  }
  let modeCleanup=()=>{};
  function mode(from,to,change){
    modeCleanup();
    // Preferred: a View Transition. It crossfades a rendered image of the old view with the live new
    // one, so frosted-glass panels stay frosted throughout. (Fading the views' own opacity would cut
    // the panels off from the backdrop they blur, and they'd flash clear glass until the fade ended.)
    if(from!==to && from && to && typeof document.startViewTransition==='function'){
      try{document.startViewTransition(()=>change());return;}catch{/* fall through */}
    }
    // Without View Transitions: switch instantly rather than flash unfrosted panels.
    if(from && to && from!==to){change();return;}
    // A plain opacity crossfade runs even with reduced motion: a fade has no movement to avoid.
    if(from===to || !from || !to || !from.animate){change();return;}
    // Pin the outgoing real view so its canvases remain crisp during the overlap.
    const r=from.getBoundingClientRect(), saved=from.getAttribute('style'), wasInert=from.inert;
    const order=['simple','studio','mashup'], dir=Math.sign(order.indexOf(to.id)-order.indexOf(from.id)) || 1;
    const display=getComputedStyle(from).display;
    from.style.setProperty('display',display,'important');
    Object.assign(from.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:'0',zIndex:'3',pointerEvents:'none'});
    from.inert=true;
    let done=false;
    const clean=()=>{
      if(done)return;done=true;cancel(from);cancel(to);
      if(saved===null)from.removeAttribute('style');else from.setAttribute('style',saved);
      from.inert=wasInert;modeCleanup=()=>{};
    };
    modeCleanup=clean;change();
    // True crossfade: both views overlap for the whole fade, with the same duration and curve.
    const fade={duration:T.slow,easing:easeInOut,force:true};
    const out=animate(from,[{opacity:1},{opacity:0}],fade);
    animate(to,[{opacity:0},{opacity:1}],fade);
    if(out)out.finished.then(()=>{ // Leave the incoming animation running to its natural end.
      if(done)return;done=true;running.delete(from);
      if(saved===null)from.removeAttribute('style');else from.setAttribute('style',saved);
      from.inert=wasInert;modeCleanup=()=>{cancel(to);};
    },()=>{});else clean();
  }
  const visibility=new WeakMap();
  function show(el,on){
    const previous=visibility.get(el);if(previous?.on===on)return;
    if(!previous && el.hidden===!on)return;
    previous?.animation?.cancel();
    const state={on,animation:null};visibility.set(el,state);
    if(on){el.hidden=false;el.inert=false;el.removeAttribute('aria-hidden');}
    else {el.inert=true;el.setAttribute('aria-hidden','true');}
    const sheet=el.querySelector('.sheet');
    const frames=el.classList.contains('toast')?
      [{opacity:0,transform:'translate(-50%, 8px)'},{opacity:1,transform:'translate(-50%, 0)'}]:
      [{opacity:0,transform:sheet?'none':'translateY(4px)'},{opacity:1,transform:'none'}];
    const finish=()=>{if(visibility.get(el)===state){el.hidden=!on;if(!on){el.inert=false;el.removeAttribute('aria-hidden');}}};
    state.animation=animate(el,on?frames:[...frames].reverse(),{duration:on?T.base:T.fast});
    if(sheet)animate(sheet,on?[{opacity:0,transform:'translateY(12px) scale(.985)'},{opacity:1,transform:'none'}]:[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(6px) scale(.992)'}],{duration:on?T.slow:T.fast});
    if(state.animation)state.animation.finished.then(finish,()=>{});else finish();
  }
  function popup(el,on){
    return animate(el,on?[{opacity:0,transform:'translateY(-3px) scale(.98)'},{opacity:1,transform:'none'}]:[{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-2px) scale(.985)'}],{duration:on?T.base:T.fast});
  }
  window.ContourMotion={ease,easeInOut,T,animate,enter,layout,mode,show,popup,cancel,active:()=>running.size,reduced:()=>media.matches};
  // One moving glass surface under each segmented control.
  document.querySelectorAll('.mode:not(.rubber),.seg:not(.rubber)').forEach(group=>{
    const indicator=document.createElement('i');indicator.className='selection-glass';indicator.setAttribute('aria-hidden','true');group.append(indicator);
    let ready=false;
    const sync=()=>{
      const b=group.querySelector('[aria-checked=true]');if(!b)return;
      indicator.style.width=b.offsetWidth+'px';indicator.style.height=b.offsetHeight+'px';indicator.style.transform=`translate(${b.offsetLeft}px,${b.offsetTop}px)`;
      if(!ready){indicator.style.transition='none';requestAnimationFrame(()=>{indicator.style.transition='';ready=true;});}
    };
    new MutationObserver(sync).observe(group,{subtree:true,attributes:true,attributeFilter:['aria-checked']});
    if(typeof ResizeObserver!=='undefined')new ResizeObserver(sync).observe(group);
    requestAnimationFrame(sync);
  });
  // Text changes ease into place; exclude clocks and continuously updated meters.
  const labels='#status,#now-name,#now-meta,#zoom-label,.hint,.select-trigger span';
  const textCache=new WeakMap(),lastChange=new WeakMap();
  document.querySelectorAll(labels).forEach(el=>textCache.set(el,el.textContent));
  const observer=new MutationObserver(records=>{
    const changed=new Set();
    for(const record of records){const node=record.target.nodeType===3?record.target.parentElement:record.target;const el=node?.closest?.(labels);if(el)changed.add(el);}
    changed.forEach(el=>{
      const text=el.textContent;if(textCache.get(el)===text)return;textCache.set(el,text);
      const now=performance.now();if(now-(lastChange.get(el)||-Infinity)<180)return;lastChange.set(el,now);
      if(el.getBoundingClientRect().width)animate(el,[{opacity:.4,translate:'0 2px'},{opacity:1,translate:'0 0'}],{duration:T.fast});
    });
  });document.querySelectorAll(labels).forEach(el=>observer.observe(el,{subtree:true,characterData:true,childList:true}));
  // Disabled/pressed states ease via CSS; a tiny release response is shared by
  // mouse, touch, and keyboard clicks without a large decorative ripple.
  document.addEventListener('click',e=>{
    const button=e.target.closest('button');if(!button || button.disabled || button.closest('.mode,.seg') || button.classList.contains('select-trigger'))return;
    if(button.getBoundingClientRect().width)animate(button,[{scale:'.98'},{scale:'1'}],{duration:T.fast});
  });
  // Anything that appears by losing its `hidden` attribute arrives the same way everywhere, without
  // each screen having to ask: a short rise, with a fade where that is safe. (A frosted panel can't be
  // faded — its blur would cut out until the fade ended — so those rise only.) Views switched by
  // mode(), elements show() already animates, canvases and bulk redraws are left alone.
  const frosted=el=>{
    const has=n=>{const c=getComputedStyle(n);return (c.backdropFilter && c.backdropFilter!=='none') || (c.webkitBackdropFilter && c.webkitBackdropFilter!=='none');};
    if(has(el))return true;
    const kids=el.querySelectorAll('*');for(let i=0;i<kids.length && i<40;i++)if(has(kids[i]))return true;
    return false;
  };
  new MutationObserver(records=>{
    if(media.matches)return;
    const shown=new Set();
    for(const r of records){const el=r.target;if(!el.hidden && r.oldValue!==null && el.nodeType===1)shown.add(el);}
    if(!shown.size || shown.size>12)return;
    shown.forEach(el=>{
      if(running.has(el) || visibility.has(el) || el.matches('main,canvas,dialog,body,html,option,[data-no-enter]') || el.closest('[hidden]'))return;
      for(const other of shown)if(other!==el && other.contains(el))return; // the outermost element carries the motion
      const r=el.getBoundingClientRect();if(!r.width || !r.height)return;
      const rise=Math.min(6,Math.max(2,r.height/8));
      animate(el,frosted(el)?[{transform:`translateY(${rise}px)`},{transform:'none'}]:[{opacity:0,transform:`translateY(${rise}px)`},{opacity:1,transform:'none'}],{duration:T.base});
    });
  }).observe(document.documentElement,{subtree:true,attributes:true,attributeFilter:['hidden'],attributeOldValue:true});
  media.addEventListener('change',()=>{if(media.matches){modeCleanup();running.forEach(a=>a.finish());}});
})();
