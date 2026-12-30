// Notificações no celular. SOS: para o dono e os outros motoristas. Ocorrência: só para o morador da casa.
import webpush from "npm:web-push@3.6.7";
import { admin, cors, json, rpc, urlSite, usuario } from "../_compartilhado/comum.ts";

type Chaves = { publicKey: string; privateKey: string };
type Aparelho = { endereco: string; p256dh: string; auth: string };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { acao, alerta_id, ocorrencia_id } = await req.json(), db = admin(), u = await usuario(req, db);
    // As chaves das notificações são criadas uma vez só e ficam no banco, fora do alcance do app.
    const chaves = (await rpc(db, "srv_push_chaves", { p_novas: null }) ?? await rpc(db, "srv_push_chaves", { p_novas: webpush.generateVAPIDKeys() })) as Chaves;
    if (acao === "chave") return json({ chave: chaves.publicKey });

    const oc = acao === "ocorrencia";
    const a = oc ? await rpc(db, "srv_ocorrencia_avisar", { p_user: u.id, p_id: ocorrencia_id }) : await rpc(db, "srv_sos_avisar", { p_user: u.id, p_alerta: alerta_id });
    if (!a) return json({ enviados: 0 }); // já avisado, ou não é deste motorista
    const corpo = JSON.stringify({ titulo: a.titulo, corpo: a.corpo, id: oc ? ocorrencia_id : alerta_id, tipo: oc ? "casa" : "sos" });
    const vapidDetails = { subject: urlSite(), ...chaves };
    const r = await Promise.allSettled((a.aparelhos as Aparelho[]).map(async (p) => {
      try {
        await webpush.sendNotification({ endpoint: p.endereco, keys: { p256dh: p.p256dh, auth: p.auth } }, corpo, { vapidDetails, TTL: 3600, urgency: "high", timeout: 10_000 });
      } catch (e) {
        const s = (e as { statusCode?: number }).statusCode;
        if (s === 404 || s === 410) await rpc(db, "srv_aparelho_morto", { p_endereco: p.endereco }); // o celular desinstalou ou bloqueou
        else console.error("aviso", s, (e as Error).message);
        throw e;
      }
    }));
    return json({ enviados: r.filter((x) => x.status === "fulfilled").length });
  } catch (e) {
    return json({ erro: (e as Error).message }, 400);
  }
});
