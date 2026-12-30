// Mensalidade no cartão, sem sair do app. Os campos do cartão são do Mercado Pago:
// aqui chega só um código de uso único, nunca o número.
import { admin, cors, json, rpc, usuario } from "../_compartilhado/comum.ts";
import { confirmar, conferirCartao, conta, pagarCartao } from "../_compartilhado/mercadopago.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { cobranca_id, acao, dados } = await req.json(), db = admin(), u = await usuario(req, db);
    const k = await rpc(db, "srv_cobranca", { p_user: u.id, p_cobranca: cobranca_id });
    if (!k) throw new Error("Mensalidade não encontrada");
    if (k.status === "paga") return json({ pago: true });
    if (k.status === "dispensada") throw new Error("Esta mensalidade foi dispensada");
    const c = await conta(db, k.empresa_id, null, acao === "preparar");
    if (!c) throw new Error("A empresa ainda não conectou o Mercado Pago");
    const s = await conferirCartao(db, c, k);
    if (s === "pago") return json({ pago: true });
    if (s === "analise") return json({ analise: true });
    // Um Pix desta mensalidade pode ter acabado de cair: confere antes de cobrar o cartão.
    if (k.mp_ordem && await confirmar(db, c, k.mp_ordem).catch(() => false)) return json({ pago: true });

    if (acao === "preparar") {
      if (!c.publica) throw new Error("Falta liberar o cartão: a empresa precisa desconectar e conectar o Mercado Pago de novo");
      return json({ chave: c.publica, valor: k.valor_centavos, email: u.email });
    }
    if (acao !== "pagar") return json({ pago: false });
    if (!/^[\w-]{10,100}$/.test(dados?.token ?? "") || !/^[a-z_]{2,30}$/.test(dados?.bandeira ?? "")) throw new Error("Confira os dados do cartão");
    const doc = dados.documento, documento = /^(CPF|CNPJ)$/.test(doc?.type ?? "") && /^[0-9A-Z]{11,14}$/.test(doc?.number ?? "") ? { type: doc.type, number: doc.number } : undefined;
    const p = await pagarCartao(c.token, { cobranca: k.id, centavos: k.valor_centavos, email: u.email, token: dados.token, bandeira: dados.bandeira, documento });
    if (p.situacao === "pago" && await confirmar(db, c, p.id)) return json({ pago: true });
    // Em análise: guarda o pagamento para conferir depois e não deixar pagar duas vezes.
    await rpc(db, "srv_cobranca_pix", { p_cobranca: k.id, p_ordem: p.id, p_codigo: null, p_expira: null, p_valor: k.valor_centavos });
    return json({ analise: true });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});
