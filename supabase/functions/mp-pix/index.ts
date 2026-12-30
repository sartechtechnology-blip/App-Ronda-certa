// Gera o Pix de uma mensalidade na conta Mercado Pago da empresa.
// Chamada de novo pelo app a cada poucos segundos, também confere se já foi pago.
import { admin, cors, json, rpc, usuario } from "../_compartilhado/comum.ts";
import { conferirCartao, confirmar, conta, criarPix, VALIDADE } from "../_compartilhado/mercadopago.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { cobranca_id } = await req.json(), db = admin(), u = await usuario(req, db);
    const k = await rpc(db, "srv_cobranca", { p_user: u.id, p_cobranca: cobranca_id });
    if (!k) throw new Error("Mensalidade não encontrada");
    if (k.status === "paga") return json({ pago: true });
    if (k.status === "dispensada") throw new Error("Esta mensalidade foi dispensada");
    const c = await conta(db, k.empresa_id, null);
    if (!c) throw new Error("A empresa ainda não conectou o Mercado Pago");
    if (k.mp_ordem) {
      if (await confirmar(db, c, k.mp_ordem).catch((e) => { console.error("conferir", e.message); return false; })) return json({ pago: true });
      if (await conferirCartao(db, c, k) === "analise") return json({ analise: true });
      if (k.mp_codigo && k.mp_valor === k.valor_centavos && new Date(k.mp_expira_em).getTime() > Date.now() + 60_000) return json({ codigo: k.mp_codigo, valor: k.mp_valor });
    }
    const pix = await criarPix(c.token, { cobranca: k.id, centavos: k.valor_centavos, email: u.email, titulo: `Mensalidade ${k.empresa}` });
    await rpc(db, "srv_cobranca_pix", { p_cobranca: k.id, p_ordem: pix.id, p_codigo: pix.codigo, p_expira: new Date(Date.now() + VALIDADE).toISOString(), p_valor: k.valor_centavos });
    return json({ codigo: pix.codigo, valor: k.valor_centavos });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});
