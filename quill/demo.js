(function(){
var SENTENCE="Let's move the review to Thursday afternoon, and I'll send the notes before then.";
var WORDS=SENTENCE.split(" ");
var stage=document.getElementById("stage"),field=document.getElementById("typed"),caret=document.getElementById("caret"),
bubble=document.getElementById("bubble"),ticker=document.getElementById("ticker"),pen=document.getElementById("pen"),key=document.getElementById("key");
var reduce=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
var SPEED=60,GAP=11,HOLD=5400; // px/s, px, ms of talking
function place(){
 var s=stage.getBoundingClientRect(),c=caret.getBoundingClientRect();
 var w=bubble.offsetWidth,x=c.left-s.left-10,y=c.bottom-s.top+10;
 x=Math.max(8,Math.min(x,s.width-w-8));
 bubble.style.left=x+"px";bubble.style.top=y+"px";
}
function still(){
 key.classList.add("down");
 place();bubble.classList.add("on");bubble.style.transition="none";bubble.style.setProperty("--g",.6);
 var shown=["move","the","review","to","Thursday"];
 for(var i=shown.length-1;i>=0;i--){var s=document.createElement("span");s.textContent=shown[i];ticker.appendChild(s);}
 // lay out words right-to-left from the right edge
 var spans=ticker.querySelectorAll("span"),pos=ticker.clientWidth*0.78;
 for(var j=0;j<spans.length;j++){pos-=spans[j].offsetWidth;spans[j].style.transform="translateX("+pos+"px)";pos-=GAP;}
 pen.firstElementChild.style.transform="translateX(14px) rotate(-4deg)";
}
if(reduce){still();window.addEventListener("resize",place);return;}

var raf,running=false,t0=0,phase="idle",phaseT=0,items=[],nextWord=0,lastSpawnEdge=0,talkStart=0;
function sleep(ms){return new Promise(function(r){setTimeout(r,ms)})}
function reset(){
 ticker.innerHTML="";items=[];nextWord=0;field.textContent="";
}
function spawn(now){
 if(nextWord>=WORDS.length)return;
 var W=ticker.clientWidth;
 // spawn when the newest word has fully entered (plus a gap); an occasional pause
 var last=items[items.length-1];
 if(last && last.x+last.w+last.gap>W)return;
 var s=document.createElement("span");s.textContent=WORDS[nextWord].replace(/[,.]$/,"");
 ticker.appendChild(s);
 var gap=GAP+((nextWord===6||nextWord===9)?26:0);
 items.push({el:s,x:W,w:s.offsetWidth,gap:gap});nextWord++;
}
var lastT=0;
function frame(now){
 if(!running)return;
 var dt=Math.min(.05,(now-lastT)/1000);lastT=now;
 var el=(now-talkStart)/1000;
 if(phase==="talk"){spawn(now);}
 for(var i=items.length-1;i>=0;i--){var it=items[i];it.x-=SPEED*dt;it.el.style.transform="translateX("+it.x+"px)";if(it.x+it.w<-4){it.el.remove();items.splice(i,1);}}
 // feather: slow back-and-forth along the baseline
 var p=(Math.sin(el*1.9)+1)/2,wob=Math.sin(el*5.1)*1.2;
 pen.firstElementChild.style.transform="translateX("+(p*16).toFixed(2)+"px) translateY("+(wob*.5).toFixed(2)+"px) rotate("+(-6+p*5).toFixed(2)+"deg)";
 // glow: a voice-like envelope
 var g=.45+.25*Math.sin(el*3.1)+.18*Math.sin(el*7.3+1)+.12*Math.sin(el*12.7+2);
 g=Math.max(.08,Math.min(1,g*(phase==="talk"?1:.5)));
 bubble.style.setProperty("--g",g.toFixed(3));
 raf=requestAnimationFrame(frame);
}
async function cycle(){
 running=true;
 while(true){
  reset();key.classList.remove("down");bubble.className="bubble";
  caret.style.display="inline-block";
  await sleep(1400);place();
  key.classList.add("down");await sleep(450);
  place();phase="talk";talkStart=performance.now();lastT=talkStart;
  bubble.className="bubble on";
  cancelAnimationFrame(raf);raf=requestAnimationFrame(frame);
  await sleep(HOLD+(WORDS.length>0?0:0));
  // release: capsule fades over 1.4s, words arrive ~0.1s after
  key.classList.remove("down");phase="out";
  bubble.className="bubble off";
  await sleep(100);
  field.textContent=SENTENCE;
  await sleep(1400);
  cancelAnimationFrame(raf);
  await sleep(3600);
  field.style.transition="opacity .6s";field.style.opacity=0;await sleep(650);
  field.style.opacity=1;field.style.transition="";
 }
}
window.addEventListener("resize",place);
// pause when off-screen or tab hidden
var started=false;
function start(){if(!started){started=true;cycle();}}
if("IntersectionObserver" in window){new IntersectionObserver(function(e){if(e[0].isIntersecting)start();}).observe(stage);}else start();
window.__quillDemo={freeze:function(ms){}};
})();
