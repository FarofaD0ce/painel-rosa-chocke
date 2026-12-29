/* Ponte entre o painel e o servidor.
   O painel foi feito para o Claude e pede dois recursos por window.claude.use():
   "db" (documentos com atualização ao vivo) e "downloads" (salvar arquivo).
   Aqui os dois são atendidos pelo servidor.js e pelo navegador, com a mesma interface. */
{
const docs=new Map(),ouvintes=new Set(),PAUSA=4000;
let versao='',pronto=false,buscando=null,mudou=0;
const congela=o=>{if(o&&typeof o==='object'&&!Object.isFrozen(o)){Object.freeze(o);Object.values(o).forEach(congela)}return o};
const meta=()=>({fromCache:!pronto,hasPendingWrites:false});
const foto=(id,d)=>({id,exists:!!d,data:()=>d,metadata:meta()});
const avisa=()=>{if(pronto)for(const f of [...ouvintes])f()};
const retrato=l=>JSON.stringify(l.sort((a,b)=>a[0]<b[0]?-1:1));
const erro=(code,message)=>Object.assign(new Error(message||code),{code});
/* avisa a tela quando o servidor não responde ('offline') ou o login do Umbrel venceu ('sessao') */
let estado='',falhas=0;
const conexao=novo=>{if(novo!==estado){estado=novo;dispatchEvent(new CustomEvent('painel-conexao',{detail:novo}))}};
async function pede(metodo,url,corpo){
  let r;try{r=await fetch(url,{method:metodo,cache:'no-store',redirect:'manual',headers:{'X-Painel':'1',...(corpo?{'Content-Type':'application/json'}:{})},body:corpo&&JSON.stringify(corpo),signal:AbortSignal.timeout?.(15000)})}catch(e){throw erro('unavailable',e.message)}
  /* o servidor do painel nunca redireciona: se redirecionou, é o Umbrel pedindo login de novo */
  if(r.type==='opaqueredirect'||r.status===401||r.status===403)throw erro('sessao');
  if(r.status===204)return null;
  const j=(r.headers.get('content-type')||'').includes('json')?await r.json():null;
  if(!r.ok||!j)throw erro(j?.code||'unavailable');
  return j}
/* busca tudo de novo quando algo mudou em outro aparelho */
function atualiza(){return buscando??=(async()=>{const antes=mudou;try{const j=await pede('GET','api/dados?desde='+encodeURIComponent(versao));
  falhas=0;conexao('');
  if(j&&antes===mudou){const igual=pronto&&retrato(Object.entries(j.docs))===retrato([...docs]);versao=j.versao;if(!igual){docs.clear();for(const[k,d]of Object.entries(j.docs))docs.set(k,congela(d));pronto=true;avisa()}}}
  catch(e){if(e.code==='sessao')conexao('sessao');else if(++falhas>1)conexao('offline')}finally{buscando=null}})()}
const doc=caminho=>{const id=caminho.split('/').pop();return{id,path:caminho,
  async get(){await atualiza();return foto(id,docs.get(caminho))},
  async set(d){const o=congela(JSON.parse(JSON.stringify(d)));mudou++;try{await pede('PUT','api/doc/'+caminho,o)}finally{mudou++}docs.set(caminho,o);avisa()},
  async delete(){mudou++;try{await pede('DELETE','api/doc/'+caminho)}finally{mudou++}docs.delete(caminho);avisa()},
  onSnapshot(f){const g=()=>f(foto(id,docs.get(caminho)));ouvintes.add(g);if(pronto)queueMicrotask(g);return()=>ouvintes.delete(g)}}};
const collection=nome=>({doc:id=>doc(nome+'/'+id),
  onSnapshot(f){const g=()=>{const l=[...docs].filter(([k])=>k.startsWith(nome+'/')).sort((a,b)=>a[0]<b[0]?-1:1).map(([k,d])=>foto(k.slice(nome.length+1),d));f({docs:l,size:l.length,empty:!l.length,metadata:meta()})};ouvintes.add(g);if(pronto)queueMicrotask(g);return()=>ouvintes.delete(g)}});
const db={doc,collection};
const downloads={async save({filename,data}){const u=URL.createObjectURL(data instanceof Blob?data:new Blob([data])),a=document.createElement('a');a.href=u;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);return{status:'saved'}}};
const fotos={async envia(id,blob){
  let r;try{r=await fetch('api/foto/'+id,{method:'PUT',redirect:'manual',headers:{'X-Painel':'1','Content-Type':'image/jpeg'},body:blob,signal:AbortSignal.timeout?.(60000)})}catch(e){throw erro('unavailable',e.message)}
  if(r.type==='opaqueredirect'||r.status===401||r.status===403)throw erro('sessao');
  if(!r.ok)throw erro((await r.json().catch(()=>null))?.code||'unavailable')}};
/* pede ao servidor os itens de uma nota fiscal; o servidor pode demorar para falar com a Fazenda */
const notas={async le(url){
  let r;try{r=await fetch('api/nota',{method:'POST',redirect:'manual',headers:{'X-Painel':'1','Content-Type':'application/json'},body:JSON.stringify({url}),signal:AbortSignal.timeout?.(75000)})}catch(e){throw erro('pagina',e.message)}
  if(r.type==='opaqueredirect'||r.status===401||r.status===403)throw erro('sessao');
  const j=await r.json().catch(()=>null);
  if(!r.ok||!j)throw erro(j?.code||'pagina');
  return j}};
window.claude={use:async nome=>({db,downloads,fotos,notas})[nome]??null};
atualiza();
setInterval(()=>{if(!document.hidden)atualiza()},PAUSA);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)atualiza()});
}
