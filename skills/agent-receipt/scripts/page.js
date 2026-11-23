// The review page: one HTML document with inline script and style, no framework, no network. The plan travels as JSON in a data block
// (with < escaped) and the page builds its DOM with textContent only, so plan text can never run as markup.

export function renderPage({ plan, meta, nonce }) {
  const data = JSON.stringify({ plan, meta }).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Plan review</title>
<style nonce="${nonce}">
:root{--bg:#f6f5f2;--card:#fff;--ink:#1d1d1b;--mute:#6b6a64;--line:#dedcd5;--accent:#2f5d50;--ok:#2f6f4f;--warn:#9a6a12;--bad:#a63a32;--mark:#fff1b8}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--card:#1f1f1c;--ink:#ecebe6;--mute:#9a988f;--line:#34332e;--accent:#7fb7a4;--ok:#6fbf8f;--warn:#d9a441;--bad:#e0766d;--mark:#4a4220}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,Segoe UI,sans-serif}
header{padding:14px 20px;border-bottom:1px solid var(--line);background:var(--card);display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}
header h1{font-size:15px;margin:0}header span{color:var(--mute);font-size:13px}
main{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:20px;max-width:1180px;margin:20px auto;padding:0 20px}
@media (max-width:860px){main{grid-template-columns:1fr}}
#plan{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 24px 20px}
#plan h1,#plan h2,#plan h3,#plan h4{line-height:1.25;margin:1.2em 0 .4em}#plan h1{font-size:22px}#plan h2{font-size:18px}#plan h3{font-size:16px}
#plan p,#plan li,#plan blockquote{margin:.4em 0}#plan code{background:var(--bg);padding:1px 5px;border-radius:4px;font:13px ui-monospace,Consolas,monospace}
#plan pre{background:var(--bg);padding:10px 12px;border-radius:8px;overflow:auto}#plan pre code{padding:0;background:none}
#plan blockquote{border-left:3px solid var(--line);padding-left:12px;color:var(--mute)}#plan hr{border:0;border-top:1px solid var(--line)}
mark{background:var(--mark);color:inherit;border-radius:3px}
aside{display:flex;flex-direction:column;gap:12px;position:sticky;top:12px;align-self:start}
.box{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px}
.box h2{font-size:13px;margin:0 0 8px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
textarea{width:100%;min-height:70px;resize:vertical;font:inherit;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px}
button{font:inherit;border-radius:8px;border:1px solid var(--line);background:var(--card);color:var(--ink);padding:8px 12px;cursor:pointer}
button:focus-visible,textarea:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.row{display:flex;gap:8px;flex-wrap:wrap}.ok{background:var(--ok);color:#fff;border-color:var(--ok)}.warn{background:var(--warn);color:#fff;border-color:var(--warn)}.bad{background:var(--bad);color:#fff;border-color:var(--bad)}
.ann{border-left:3px solid var(--accent);padding:4px 0 4px 10px;margin:8px 0;font-size:14px}.ann .quote{color:var(--mute)}.ann button{padding:2px 8px;font-size:12px;margin-top:4px}
#pop{position:absolute;display:none;z-index:5}#popform{display:none;width:300px}.hint{color:var(--mute);font-size:13px;margin:8px 0 0}#err{color:var(--bad);font-size:13px}.mt{margin-top:6px}#note{color:var(--mute);font-size:13px}#done{display:none;text-align:center;padding:40px 20px}
</style></head><body>
<header><h1>Plan review</h1><span id="meta"></span></header>
<main id="main"><section id="plan" aria-label="The plan"></section>
<aside><div class="box"><h2>Comments on the plan</h2><div id="anns"><p id="note">Select text in the plan and press Comment.</p></div></div>
<div class="box"><h2>General comment</h2><textarea id="general" aria-label="General comment"></textarea></div>
<div class="box"><h2>Your decision</h2><div class="row"><button class="ok" id="approve">Approve</button><button class="warn" id="changes">Request changes</button><button class="bad" id="deny">Deny</button></div>
<p id="hint" class="hint">Comments reach the agent on Request changes and Deny. On Approve they are kept in the receipt only.</p><p id="err" role="alert"></p></div></aside></main>
<div id="done" role="status"></div>
<div id="pop"><button id="popbtn" type="button">Comment</button><div id="popform" class="box"><textarea id="popta" aria-label="Your comment on the selected text"></textarea><div class="row mt"><button id="popadd" class="ok" type="button">Add comment</button><button id="popcancel" type="button">Cancel</button></div></div></div>
<script type="application/json" id="data" nonce="${nonce}">${data}</script>
<script nonce="${nonce}">
(function(){
var D=JSON.parse(document.getElementById('data').textContent),TOKEN=new URLSearchParams(location.search).get('t')||'';
var planEl=document.getElementById('plan'),anns=[],pending=null;
document.getElementById('meta').textContent=[D.meta.project,D.meta.session&&('session '+D.meta.session),'plan '+D.meta.hash].filter(Boolean).join(' · ');
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e}
function inline(parent,s){var re=/(\`[^\`]+\`|\\*\\*[^*]+\\*\\*|\\*[^*\\s][^*]*\\*)/g,last=0,m;while((m=re.exec(s))){if(m.index>last)parent.appendChild(document.createTextNode(s.slice(last,m.index)));var t=m[0];
 if(t[0]==='\`')parent.appendChild(el('code',null,t.slice(1,-1)));else if(t.slice(0,2)==='**')parent.appendChild(el('strong',null,t.slice(2,-2)));else parent.appendChild(el('em',null,t.slice(1,-1)));last=m.index+t.length}
 if(last<s.length)parent.appendChild(document.createTextNode(s.slice(last)))}
function render(md){var lines=md.replace(/\\r\\n/g,'\\n').split('\\n'),i=0,block=0;
 function add(node){node.setAttribute('data-b',String(block++));planEl.appendChild(node)}
 while(i<lines.length){var l=lines[i],m;
  if(/^\`\`\`/.test(l)){var code=[];i++;while(i<lines.length&&!/^\`\`\`/.test(lines[i]))code.push(lines[i++]);i++;var pre=el('pre'),c=el('code',null,code.join('\\n'));pre.appendChild(c);add(pre);continue}
  if((m=/^(#{1,4})\\s+(.*)$/.exec(l))){var h=el('h'+m[1].length);inline(h,m[2]);add(h);i++;continue}
  if(/^\\s*([-*_])\\1\\1+\\s*$/.test(l)){add(el('hr'));i++;continue}
  if(/^\\s*>/.test(l)){var q=[];while(i<lines.length&&/^\\s*>/.test(lines[i]))q.push(lines[i++].replace(/^\\s*>\\s?/,''));var bq=el('blockquote');inline(bq,q.join(' '));add(bq);continue}
  if(/^\\s*([-*]|\\d+[.)])\\s+/.test(l)){var ord=/^\\s*\\d/.test(l),ul=el(ord?'ol':'ul');while(i<lines.length&&/^\\s*([-*]|\\d+[.)])\\s+/.test(lines[i])){var li=el('li'),ind=/^(\\s*)/.exec(lines[i])[1].length;if(ind>0)li.style.marginLeft=(ind*8)+'px';inline(li,lines[i].replace(/^\\s*([-*]|\\d+[.)])\\s+/,''));ul.appendChild(li);i++}add(ul);continue}
  if(!l.trim()){i++;continue}
  var para=[];while(i<lines.length&&lines[i].trim()&&!/^(\`\`\`|#{1,4}\\s|\\s*>|\\s*([-*]|\\d+[.)])\\s+)/.test(lines[i]))para.push(lines[i++]);var p=el('p');inline(p,para.join(' '));add(p)}}
render(D.plan);
function blockOf(n){while(n&&n!==planEl){if(n.nodeType===1&&n.getAttribute('data-b')!==null)return Number(n.getAttribute('data-b'));n=n.parentNode}return -1}
var pop=document.getElementById('pop'),popbtn=document.getElementById('popbtn'),popform=document.getElementById('popform'),popta=document.getElementById('popta');
function hidePop(){pop.style.display='none';popform.style.display='none';popbtn.style.display='inline-block';popta.value=''}
document.addEventListener('mouseup',function(ev){if(pop.contains(ev.target))return;var s=window.getSelection();if(!s||s.isCollapsed||!planEl.contains(s.anchorNode)){hidePop();return}
 var q=s.toString().trim();if(!q){hidePop();return}pending={quote:q.slice(0,400),block:blockOf(s.anchorNode)};var r=s.getRangeAt(0).getBoundingClientRect();pop.style.left=(window.scrollX+r.left)+'px';pop.style.top=(window.scrollY+r.bottom+6)+'px';pop.style.display='block';popform.style.display='none';popbtn.style.display='inline-block'});
popbtn.addEventListener('click',function(){popbtn.style.display='none';popform.style.display='block';popta.focus()});
document.getElementById('popadd').addEventListener('click',function(){var c=popta.value.trim();if(c&&pending){anns.push({quote:pending.quote,block:pending.block,comment:c.slice(0,2000)});drawAnns()}hidePop();window.getSelection().removeAllRanges()});
document.getElementById('popcancel').addEventListener('click',function(){hidePop();window.getSelection().removeAllRanges()});
function drawAnns(){var box=document.getElementById('anns');box.textContent='';if(!anns.length){box.appendChild(el('p','',''));var n=el('p',null,'Select text in the plan and press Comment.');n.id='note';box.appendChild(n);return}
 anns.forEach(function(a,k){var d=el('div','ann');d.appendChild(el('div','quote','\\u201c'+a.quote.slice(0,140)+(a.quote.length>140?'\\u2026':'')+'\\u201d'));d.appendChild(el('span',null,a.comment));var b=el('button',null,'Remove');b.addEventListener('click',function(){anns.splice(k,1);drawAnns()});d.appendChild(b);box.appendChild(d)})}
function send(verdict){var err=document.getElementById('err');err.textContent='';var general=document.getElementById('general').value.trim();
 if(verdict!=='approve'&&!anns.length&&!general){err.textContent='Add at least one comment first, so the agent knows what to change.';return}
 ['approve','changes','deny'].forEach(function(id){document.getElementById(id).disabled=true});
 fetch('/api/decision',{method:'POST',headers:{'content-type':'application/json','x-agent-receipt-token':TOKEN},body:JSON.stringify({verdict:verdict,annotations:anns,general:general})})
 .then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j}})}).then(function(x){if(!x.ok)throw new Error(x.j&&x.j.error||'failed');
  document.getElementById('main').style.display='none';var d=document.getElementById('done');d.style.display='block';d.textContent='';d.appendChild(el('h2',null,'Decision recorded: '+x.j.verdict));d.appendChild(el('p',null,'Receipt '+x.j.receipt+'. You can close this tab.'))})
 .catch(function(e){err.textContent='Could not send: '+e.message;['approve','changes','deny'].forEach(function(id){document.getElementById(id).disabled=false})})}
document.getElementById('approve').addEventListener('click',function(){send('approve')});
document.getElementById('changes').addEventListener('click',function(){send('request_changes')});
document.getElementById('deny').addEventListener('click',function(){send('deny')});
})();
</script></body></html>`;
}
