// Leitura da NFC-e. A página aqui é inventada, no modelo usado pela maioria dos estados.
import test from 'node:test';import assert from 'node:assert/strict';
import {interpreta, leNota, permitido, chaveDe} from '../servidor/nota.js';

const CHAVE = '35261200000000000000650010000000011000000010';
const item = (nome, qtd, un, unit, total) => `<tr id="Item + 1"><td valign="top"><span class="txtTit">${nome}</span><span class="RCod">
  (Código: 1 )</span><br/><span class="Rqtd"><strong>Qtde.:</strong>${qtd}</span><span class="RUN"><strong>UN: </strong>${un}</span><span class="RvlUnit"><strong>Vl. Unit.:</strong>&nbsp;${unit}</span></td>
  <td align="right" valign="top" class="txtTit noWrap">Vl. Total<br/><span class="valor">${total}</span></td></tr>`;
const PAGINA = `<html><head><script>var x='<tr></tr>'</script></head><body><div id="u20" class="txtTopo">LOJA DE TECIDOS EXEMPLO LTDA</div>
<table id="tabResult">${item('TECIDO SUPLEX PRETO', '2,5', 'MT', '40,00', '100,00')}${item('ARGOLA DOURADA &amp; CIA', '100', 'UN', '0,30', '30,00')}${item('LINHA 120', '1', 'UN', '1.012,50', '1.012,50')}</table>
<div id="totalNota"><div id="linhaTotal"><label>Qtd. total de itens:</label><span class="totalNumb">3</span></div>
<div id="linhaTotal"><label>Valor total R$:</label><span class="totalNumb">1.142,50</span></div><div id="linhaTotal"><label>Descontos R$:</label><span class="totalNumb">42,50</span></div>
<div id="linhaTotal" class="linhaShade"><label>Valor a pagar R$:</label><span class="totalNumb txtMax">1.100,00</span></div></div>
<div id="infos"><ul><li><strong> Número: </strong>1<strong> Emiss&atilde;o: </strong>05/12/2026 14:20:00</li></ul><span class="chave">3526 1200 0000 0000 0000 6500 1000 0000 0110 0000 0010</span></div></body></html>`;
const resposta = (corpo, extra = {}) => new Response(corpo, {status: 200, headers: {'content-type': 'text/html; charset=utf-8', ...extra}});

test('lê loja, data, total, chave e itens', () => {
  const n = interpreta(PAGINA);
  assert.equal(n.loja, 'LOJA DE TECIDOS EXEMPLO LTDA');
  assert.deepEqual([n.data, n.total, n.chave], ['2026-12-05', 1100, CHAVE]);
  assert.deepEqual(n.itens, [
    {nome: 'TECIDO SUPLEX PRETO', qtd: 2.5, un: 'MT', unit: 40, total: 100},
    {nome: 'ARGOLA DOURADA & CIA', qtd: 100, un: 'UN', unit: .3, total: 30},
    {nome: 'LINHA 120', qtd: 1, un: 'UN', unit: 1012.5, total: 1012.5}]);
  assert.equal(chaveDe(`https://x.gov.br/q?p=${CHAVE}|2|1`), CHAVE);
});

test('só abre endereços do governo', async () => {
  for (const u of ['http://192.168.0.1/', 'http://localhost/x', 'https://gov.br.golpe.com/', 'https://falsogov.br/', 'ftp://a.sp.gov.br/', 'https://a.sp.gov.br:8080/', 'https://u:s@a.sp.gov.br/', 'file:///etc/passwd'])
    assert.equal(permitido(new URL(u)), false, u);
  let chamadas = 0;
  const desvia = async () => { chamadas++; return new Response(null, {status: 302, headers: {location: 'http://192.168.0.1/admin'}}); };
  await assert.rejects(leNota('https://nfce.sp.gov.br/q?p=1', desvia), {nota: 'endereco'});
  assert.equal(chamadas, 1);
  await assert.rejects(leNota('qualquer coisa', desvia), {nota: 'endereco'});
});

test('segue desvio e quadro dentro da página, e avisa quando não consegue', async () => {
  const pedidos = [];
  const site = async (u, o) => {
    pedidos.push([u.pathname, o.headers.Cookie || '']);
    if (u.pathname === '/q') return new Response(null, {status: 302, headers: {location: '/quadro', 'set-cookie': 'sessao=1; Path=/'}});
    if (u.pathname === '/quadro') return resposta('<iframe src="https://dfe.rs.gov.br/nota?a=1&amp;b=2"></iframe>');
    return resposta(PAGINA);
  };
  const n = await leNota(`https://nfce.sp.gov.br/q?p=${CHAVE}|2|1`, site);
  assert.equal(n.itens.length, 3);
  assert.equal(n.chave, CHAVE);
  assert.deepEqual(pedidos, [['/q', ''], ['/quadro', 'sessao=1'], ['/nota', '']]);
  await assert.rejects(leNota('https://a.sp.gov.br/', async () => resposta('<div class="g-recaptcha"></div>')), {nota: 'robo'});
  await assert.rejects(leNota('https://a.sp.gov.br/', async () => resposta('<p>nada</p>')), {nota: 'sem_itens'});
  await assert.rejects(leNota('https://a.sp.gov.br/', async () => resposta('<iframe src="https://www.googletagmanager.com/ns.html"></iframe>')), {nota: 'sem_itens'});
  await assert.rejects(leNota('https://a.sp.gov.br/', async () => { throw new Error('certificado'); }), {nota: 'pagina'});
  await assert.rejects(leNota('https://a.sp.gov.br/', async () => new Response('', {status: 500})), {nota: 'pagina'});
});

test('entende acentos em páginas antigas (latin1)', async () => {
  const corpo = Buffer.from(PAGINA.replace('EXEMPLO', 'CONFECÇÕES'), 'latin1');
  const n = await leNota('https://a.sp.gov.br/', async () => resposta(corpo, {'content-type': 'text/html; charset=iso-8859-1'}));
  assert.equal(n.loja, 'LOJA DE TECIDOS CONFECÇÕES LTDA');
});
