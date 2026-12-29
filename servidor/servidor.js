// Servidor do Painel Rosa Chocke. Sem dependências: só Node 20 ou mais novo.
// Guarda tudo em DADOS/dados.json, com uma cópia por dia em DADOS/copias.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {leNota} from './nota.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const DADOS = process.env.DADOS || path.join(AQUI, 'dados');
const PORTA = Number(process.env.PORTA || 3000);
const SENHA = process.env.PAINEL_SENHA || ''; // opcional: use se o painel não ficar atrás do login do Umbrel
const ARQ = path.join(DADOS, 'dados.json');
const COPIAS = path.join(DADOS, 'copias');
const LIMITE = 256 * 1024;
// Fotos ficam em arquivos separados, para o dados.json continuar leve. Nunca são apagadas nem
// trocadas: assim "Desfazer" e as cópias diárias continuam achando a foto.
const FOTOS = path.join(DADOS, 'fotos');
const LIMITE_FOTO = 2 * 1024 * 1024;
const CAMINHO = /^(?:(?:materiais|pecas|estoque|gastos|vendas)\/[A-Za-z0-9_-]{1,80}|config\/loja)$/;
const TIPOS = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json'};

fs.mkdirSync(COPIAS, {recursive: true});
fs.mkdirSync(FOTOS, {recursive: true});
const docs = new Map();
if (fs.existsSync(ARQ)) {
  // Arquivo estragado derruba o servidor de propósito, para nunca gravar por cima dele.
  const lido = JSON.parse(fs.readFileSync(ARQ, 'utf8'));
  for (const [k, d] of Object.entries(lido.docs)) {
    if (!CAMINHO.test(k)) throw new Error('Caminho desconhecido em dados.json: ' + k);
    docs.set(k, d);
  }
}
const inicio = crypto.randomBytes(4).toString('hex');
let n = 0;
const versao = () => `${inicio}-${n}`;

function grava(novo) {
  const hoje = new Date().toISOString().slice(0, 10), copia = path.join(COPIAS, `dados-${hoje}.json`);
  if (fs.existsSync(ARQ) && !fs.existsSync(copia)) {
    fs.copyFileSync(ARQ, copia);
    for (const f of fs.readdirSync(COPIAS).filter(f => /^dados-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -60)) fs.unlinkSync(path.join(COPIAS, f));
  }
  const tmp = ARQ + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, JSON.stringify({formato: 1, docs: Object.fromEntries(novo)}, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, ARQ); // troca de uma vez: queda de energia não deixa arquivo pela metade
}
function muda(caminho, d) {
  const novo = new Map(docs);
  d === undefined ? novo.delete(caminho) : novo.set(caminho, d);
  grava(novo); // só muda a memória se o disco aceitou
  d === undefined ? docs.delete(caminho) : docs.set(caminho, d);
  n++;
}
const json = (res, st, o) => { res.writeHead(st, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}); res.end(JSON.stringify(o)); };
const hash = s => crypto.createHash('sha256').update(s).digest();
function entrou(req) {
  if (!SENHA) return true;
  const dado = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
  return crypto.timingSafeEqual(hash(dado.slice(dado.indexOf(':') + 1)), hash(SENHA));
}
async function bytes(req, limite) {
  const p = []; let t = 0;
  for await (const c of req) { t += c.length; if (t > limite) throw Object.assign(new Error('grande'), {st: 413}); p.push(c); }
  return Buffer.concat(p);
}
function gravaFoto(arq, b) {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) throw Object.assign(new Error('não é jpeg'), {st: 400});
  if (fs.existsSync(arq)) throw Object.assign(new Error('já existe'), {st: 409});
  const tmp = arq + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, b); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, arq);
}
async function corpo(req) {
  const b = await bytes(req, LIMITE);
  let o; try { o = JSON.parse(b.toString('utf8')); } catch { throw Object.assign(new Error('json'), {st: 400}); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw Object.assign(new Error('objeto'), {st: 400});
  return o;
}
const servidor = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const u = new URL(req.url, 'http://x'), rota = u.pathname;
    if (rota === '/saude') return json(res, 200, {ok: true});
    if (!entrou(req)) { res.writeHead(401, {'WWW-Authenticate': 'Basic realm="Painel Rosa Chocke", charset="UTF-8"'}); return res.end('Senha necessária'); }
    if (rota === '/api/dados' && req.method === 'GET') {
      if (u.searchParams.get('desde') === versao()) { res.writeHead(204); return res.end(); }
      return json(res, 200, {versao: versao(), docs: Object.fromEntries(docs)});
    }
    if (rota === '/api/nota') { // busca os itens na página da Fazenda; não grava nada
      if (req.method !== 'POST') return json(res, 405, {code: 'invalid_argument'});
      if (req.headers['x-painel'] !== '1') return json(res, 400, {code: 'invalid_argument'});
      const {url} = await corpo(req);
      try { return json(res, 200, await leNota(url)); }
      catch (e) { return json(res, 422, {code: e.nota || 'pagina'}); }
    }
    if (rota.startsWith('/api/doc/')) {
      const c = rota.slice(9);
      if (!['PUT', 'DELETE'].includes(req.method)) return json(res, 405, {code: 'invalid_argument'});
      // Outro site não consegue mandar este cabeçalho sem autorização: barra gravações vindas de fora.
      if (req.headers['x-painel'] !== '1' || !CAMINHO.test(c)) return json(res, 400, {code: 'invalid_argument'});
      muda(c, req.method === 'PUT' ? await corpo(req) : undefined);
      return json(res, 200, {versao: versao()});
    }
    if (rota.startsWith('/api/foto/')) {
      const id = rota.slice(10), arq = path.join(FOTOS, id + '.jpg');
      if (!/^[a-z0-9]{8,40}$/.test(id)) return json(res, 400, {code: 'invalid_argument'});
      if (req.method === 'PUT') {
        if (req.headers['x-painel'] !== '1') return json(res, 400, {code: 'invalid_argument'});
        gravaFoto(arq, await bytes(req, LIMITE_FOTO));
        return json(res, 200, {id});
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, {code: 'invalid_argument'});
      if (!fs.existsSync(arq)) { res.writeHead(404); return res.end('Não encontrado'); }
      res.writeHead(200, {'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable'});
      return req.method === 'HEAD' ? res.end() : fs.createReadStream(arq).pipe(res);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, {code: 'invalid_argument'});
    const nome = rota === '/' ? 'index.html' : rota.slice(1), arq = path.join(AQUI, 'public', nome);
    if (!/^[a-z0-9.-]+$/i.test(nome) || !TIPOS[path.extname(nome)] || !fs.existsSync(arq)) { res.writeHead(404); return res.end('Não encontrado'); }
    res.writeHead(200, {'Content-Type': TIPOS[path.extname(nome)], 'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'self'"});
    req.method === 'HEAD' ? res.end() : fs.createReadStream(arq).pipe(res);
  } catch (e) {
    if (!e.st) console.error(e);
    if (e.st === 413) res.setHeader('Connection', 'close'); // o resto do envio não foi lido
    if (!res.headersSent) json(res, e.st || 500, {code: e.st ? 'invalid_argument' : e.code === 'ENOSPC' ? 'quota_exceeded' : 'unavailable'});
  }
});
servidor.listen(PORTA, () => console.log(`Painel Rosa Chocke na porta ${PORTA}, dados em ${DADOS}`));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { servidor.close(() => process.exit(0)); servidor.closeIdleConnections(); setTimeout(() => process.exit(0), 3000).unref(); });
