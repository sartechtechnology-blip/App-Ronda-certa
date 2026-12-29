// O dono toca em "Conectar Mercado Pago": devolve o link de autorização.
import { admin, cors, json, rpc, usuario } from "../_compartilhado/comum.ts";
import { gerarPkce, urlAutorizacao } from "../_compartilhado/mercadopago.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const db = admin(), u = await usuario(req, db), estado = crypto.randomUUID(), { verifier, challenge } = await gerarPkce();
    await rpc(db, "srv_mp_estado", { p_user: u.id, p_estado: estado, p_verifier: verifier });
    return json({ url: urlAutorizacao(estado, challenge) });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});
