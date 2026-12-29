// O Mercado Pago avisa aqui quando um pagamento muda. O aviso só serve de sinal:
// a baixa acontece depois de consultar o pagamento com a chave da própria empresa.
import { admin } from "../_compartilhado/comum.ts";
import { assinaturaValida, confirmar, conta } from "../_compartilhado/mercadopago.ts";

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams;
  let b: { type?: string; topic?: string; user_id?: string | number; data?: { id?: string | number } } = {};
  try { b = await req.json(); } catch { /* aviso sem corpo */ }
  const tipo = b.type ?? b.topic ?? q.get("type") ?? q.get("topic") ?? "", id = String(q.get("data.id") ?? b.data?.id ?? "");
  const vendedor = b.user_id != null ? String(b.user_id) : "";
  if (!id || !vendedor || !/^(orders?|payment)$/.test(tipo)) return new Response("ignorado");
  try {
    if (!(await assinaturaValida(req, id))) return new Response("assinatura inválida", { status: 401 });
    const db = admin(), c = await conta(db, null, vendedor);
    if (!c) return new Response("conta não encontrada");
    await confirmar(db, c, tipo === "payment" ? `pay_${id}` : id);
    return new Response("ok");
  } catch (e) {
    console.error("mp-webhook", (e as Error).message);
    return new Response("erro", { status: 500 }); // o Mercado Pago tenta de novo depois
  }
});
