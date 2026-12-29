// O Mercado Pago manda o dono de volta para cá depois que ele autoriza.
import { admin, rpc, urlSite } from "../_compartilhado/comum.ts";
import { conectar } from "../_compartilhado/mercadopago.ts";

const voltar = (mp: string) => new Response(null, { status: 302, headers: { Location: `${urlSite()}?mp=${mp}`, "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams, code = q.get("code"), estado = q.get("state");
  if (!code || !estado || !/^[0-9a-f-]{36}$/i.test(estado)) return voltar("cancelado");
  try {
    const db = admin(), e = await rpc(db, "srv_mp_usar_estado", { p_estado: estado });
    if (!e) return voltar("expirado");
    await conectar(db, e.empresa_id, code, e.verifier);
    return voltar("ok");
  } catch (e) {
    console.error("mp-retorno", (e as Error).message);
    return voltar("erro");
  }
});
