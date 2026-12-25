// Sathish's admin page for AI twin requests, kept as a string so the Worker builds to one file.
export default String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>AI twin requests</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--ink:#16131c;--soft:#666;--line:#ddd;--ok:#0a7d4f;--no:#a33}
@media(prefers-color-scheme:dark){:root{--bg:#14111a;--ink:#f2eef7;--soft:#a39cae;--line:#333}}
body{margin:0;font:16px system-ui,sans-serif;background:var(--bg);color:var(--ink)}
main{max-width:560px;margin:0 auto;padding:18px}
h1{font-size:22px;margin:4px 0 14px}
.card{border:1px solid var(--line);border-radius:14px;padding:14px;margin:0 0 12px}
.top{display:flex;justify-content:space-between;gap:8px;align-items:baseline}
.st{font-size:13px;padding:3px 10px;border-radius:99px;border:1px solid var(--line)}
.st.pending{border-color:#c90}.st.approved{border-color:var(--ok)}.st.called{opacity:.7}.st.declined{border-color:var(--no)}
.meta{color:var(--soft);font-size:14px;margin:6px 0 10px}
.row{display:flex;gap:8px;flex-wrap:wrap}
button,a.btn{font:inherit;min-height:42px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:none;color:inherit;text-decoration:none;display:inline-flex;align-items:center;cursor:pointer}
.ok{background:var(--ok);color:#fff;border-color:var(--ok)}
input{font:inherit;width:100%;box-sizing:border-box;min-height:44px;padding:0 12px;border-radius:10px;border:1px solid var(--line);background:none;color:inherit;margin:0 0 10px}
#msg{color:var(--soft)}
</style>
</head>
<body>
<main>
<h1>AI twin requests</h1>
<div id="login" hidden>
  <p>Enter your admin key. It stays on this phone only.</p>
  <input id="key" type="password" autocomplete="current-password">
  <button class="ok" id="save">Open</button>
</div>
<div id="app" hidden>
  <div class="row" style="margin-bottom:12px"><button id="reload">Refresh</button><button id="forget">Forget key on this phone</button></div>
  <div id="list"></div>
</div>
<p id="msg"></p>
</main>
<script>
const $=id=>document.getElementById(id),msg=t=>{$('msg').textContent=t||''};
let key=localStorage.getItem('twinAdminKey')||'';
const api=(path,body)=>fetch(path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
const when=t=>t?new Date(t).toLocaleString():'';
function card(l){
  const c=document.createElement('div');c.className='card';
  const top=document.createElement('div');top.className='top';
  const who=document.createElement('b');who.textContent=(l.name||'No name')+(l.company?' · '+l.company:'');
  const st=document.createElement('span');st.className='st '+l.status;st.textContent=l.status;
  top.append(who,st);
  const meta=document.createElement('div');meta.className='meta';
  meta.textContent=l.phone+' · asked '+when(l.at)+(l.calledAt?' · called '+when(l.calledAt):'');
  const row=document.createElement('div');row.className='row';
  const wa=document.createElement('a');wa.className='btn';wa.target='_blank';wa.rel='noopener';wa.textContent='WhatsApp';
  wa.href='https://wa.me/'+l.phone.replace(/\D/g,'')+'?text='+encodeURIComponent('Hi, this is Sathish. Thanks for asking to talk to my AI twin on my portfolio site. Could you confirm this is you?');
  row.append(wa);
  if(l.status==='pending'||l.status==='declined'){const b=document.createElement('button');b.className='ok';b.textContent='Approve one call';b.onclick=()=>decide(l.id,true);row.append(b)}
  if(l.status==='pending'||l.status==='approved'){const b=document.createElement('button');b.textContent='Decline';b.onclick=()=>decide(l.id,false);row.append(b)}
  c.append(top,meta,row);return c;
}
async function load(){
  msg('Loading...');
  const r=await api('/twin/admin/list');
  if(r.status===401){localStorage.removeItem('twinAdminKey');key='';show();msg('That key did not work.');return}
  const b=await r.json();const list=$('list');list.replaceChildren(...(b.leads||[]).map(card));
  msg((b.leads||[]).length?'':'No requests yet.');
}
async function decide(id,approve){msg('Saving...');await api('/twin/admin/decide',{id,approve});load()}
function show(){$('login').hidden=!!key;$('app').hidden=!key;if(key)load()}
$('save').onclick=()=>{key=$('key').value.trim();if(key){localStorage.setItem('twinAdminKey',key);show()}};
$('reload').onclick=load;
$('forget').onclick=()=>{localStorage.removeItem('twinAdminKey');key='';show()};
setInterval(()=>{if(key&&!document.hidden)load()},30000);
show();
</script>
</body>
</html>
`;
