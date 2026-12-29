// Lê a página pública da NFC-e (o cupom com QR code) e devolve os itens.
// Cada estado tem o seu site; este leitor entende o modelo de página usado pela maioria.

const LIMITE = 3 * 1024 * 1024;
const erro = nota => Object.assign(new Error(nota), {nota});

// Só endereços do governo: o painel nunca abre outro site nem outro computador da casa.
export function permitido(u) {
  return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && !u.port && /\.gov\.br$/i.test(u.hostname);
}

const ENT = {nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ccedil: 'ç', Ccedil: 'Ç', atilde: 'ã', Atilde: 'Ã', otilde: 'õ', Otilde: 'Õ',
  aacute: 'á', Aacute: 'Á', eacute: 'é', Eacute: 'É', iacute: 'í', Iacute: 'Í', oacute: 'ó', Oacute: 'Ó', uacute: 'ú', Uacute: 'Ú', acirc: 'â', Acirc: 'Â', ecirc: 'ê', Ecirc: 'Ê', ocirc: 'ô', Ocirc: 'Ô', agrave: 'à', Agrave: 'À'};
const texto = h => String(h || '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')
  .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (t, e) => {
    if (e[0] !== '#') return ENT[e] ?? t;
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : t;
  }).replace(/\s+/g, ' ').trim();
const numero = s => {
  let t = String(s).replace(/[^\d,.-]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return Number(t) || 0;
};
const depois = s => s.slice(s.indexOf(':') + 1).trim(); // tira o rótulo ("Qtde.:", "UN:")
const dentro = (h, classe) => {
  const m = h.match(new RegExp(`<(\\w+)[^>]*class\\s*=\\s*["'][^"']*(?<![\\w-])${classe}(?![\\w-])[^"']*["'][^>]*>([\\s\\S]*?)</\\1>`, 'i'));
  return m ? texto(m[2]) : '';
};
const rotulo = (h, nome) => {
  const m = h.match(new RegExp(`${nome}[^<]*</label>\\s*<span[^>]*>([\\s\\S]*?)</span>`, 'i'));
  return m ? numero(texto(m[1])) : 0;
};

export function chaveDe(...textos) {
  for (const t of textos) {
    const m = String(t || '').match(/(?<!\d)\d{44}(?!\d)/) || String(t || '').match(/(?<!\d)(?:\d{4}[ .]){10}\d{4}(?!\d)/);
    if (m) return m[0].replace(/\D/g, '');
  }
  return '';
}

export function interpreta(html) {
  const itens = [];
  for (const linha of html.match(/<tr\b[\s\S]*?<\/tr>/gi) || []) {
    const nome = dentro(linha, 'txtTit') || dentro(linha, 'txtTit2');
    const qtd = numero(depois(dentro(linha, 'Rqtd')));
    if (!nome || !qtd) continue;
    const un = depois(dentro(linha, 'RUN')).toUpperCase();
    const unit = numero(depois(dentro(linha, 'RvlUnit')));
    const total = numero(dentro(linha, 'valor')) || Math.round(qtd * unit * 100) / 100;
    itens.push({nome: nome.slice(0, 120), qtd, un: un.slice(0, 8), unit, total});
  }
  const tudo = texto(html), d = tudo.match(/Emiss[ãa]o\s*:\s*(\d\d)\/(\d\d)\/(\d{4})/i);
  return {
    loja: dentro(html, 'txtTopo').slice(0, 120),
    data: d ? `${d[3]}-${d[2]}-${d[1]}` : '',
    total: rotulo(html, 'Valor a pagar') || rotulo(html, 'Valor total'),
    chave: chaveDe(dentro(html, 'chave')),
    itens: itens.slice(0, 200)
  };
}

async function abre(url, pega) {
  let u = url;
  const cookies = new Map();
  for (let i = 0; i < 6; i++) {
    if (!permitido(u)) throw erro('endereco');
    const r = await pega(u, {redirect: 'manual', signal: AbortSignal.timeout(20000), headers: {
      'User-Agent': 'Mozilla/5.0 (compatible; PainelRosaChocke)', Accept: 'text/html', 'Accept-Language': 'pt-BR',
      ...(cookies.size ? {Cookie: [...cookies].map(c => c.join('=')).join('; ')} : {})}});
    for (const c of r.headers.getSetCookie?.() || []) {
      const [par] = c.split(';'), p = par.indexOf('=');
      if (p > 0) cookies.set(par.slice(0, p).trim(), par.slice(p + 1).trim());
    }
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u); continue; }
    if (!r.ok) throw erro('pagina');
    const partes = []; let t = 0;
    for await (const p of r.body) { t += p.length; if (t > LIMITE) throw erro('pagina'); partes.push(p); }
    const bruto = Buffer.concat(partes);
    const cs = (r.headers.get('content-type') || '').match(/charset=([\w-]+)/i)?.[1] || bruto.subarray(0, 2048).toString('latin1').match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8';
    let dec; try { dec = new TextDecoder(cs); } catch { dec = new TextDecoder(); }
    return {u, html: dec.decode(bruto)};
  }
  throw erro('pagina');
}

export async function leNota(endereco, pega = fetch) {
  let url; try { url = new URL(String(endereco).trim()); } catch { throw erro('endereco'); }
  if (!permitido(url)) throw erro('endereco');
  try {
    let {u, html} = await abre(url, pega), nota = interpreta(html);
    if (!nota.itens.length) { // alguns estados mostram a nota dentro de um quadro (iframe)
      // só quadros do governo: páginas também trazem quadros de propaganda e estatística
      let quadro;
      for (const [, src] of html.matchAll(/<iframe[^>]+src\s*=\s*["']([^"']+)["']/gi)) {
        try { const q = new URL(src.replace(/&amp;/g, '&'), u); if (permitido(q)) { quadro = q; break; } } catch {}
      }
      if (quadro) ({u, html} = await abre(quadro, pega), nota = interpreta(html));
    }
    if (!nota.itens.length) throw erro(/captcha|n[ãa]o sou um rob/i.test(html) ? 'robo' : 'sem_itens');
    nota.chave = chaveDe(decodeURIComponent(url.search.replace(/%(?![0-9a-f]{2})/gi, '%25'))) || nota.chave;
    return nota;
  } catch (e) {
    throw e.nota ? e : erro('pagina');
  }
}
