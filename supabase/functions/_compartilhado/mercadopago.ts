// Conversa com a API do Mercado Pago (mesmo modelo do Caixa Fácil).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { env, rpc, urlFuncoes } from "./comum.ts";

const API = Deno.env.get("MP_API") ?? "https://api.mercadopago.com"; // MP_API só é usado nos testes
const DIA = 24 * 3600_000;
export const VALIDADE = DIA; // o código Pix vale 24 horas
export const urlRetorno = () => `${urlFuncoes()}/mp-retorno`;

const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export async function gerarPkce() {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  return { verifier, challenge: base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))) };
}
export function urlAutorizacao(estado: string, challenge: string) {
  return `https://auth.mercadopago.com/authorization?${new URLSearchParams({
    response_type: "code", client_id: env("MP_CLIENT_ID"), platform_id: "mp", state: estado,
    redirect_uri: urlRetorno(), code_challenge: challenge, code_challenge_method: "S256",
  })}`;
}

interface Tokens { access_token: string; refresh_token?: string; expires_in?: number; user_id?: number; public_key?: string }
async function token(corpo: Record<string, string>): Promise<Tokens> {
  const r = await fetch(`${API}/oauth/token`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: env("MP_CLIENT_ID"), client_secret: env("MP_CLIENT_SECRET"), ...corpo }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error(`Mercado Pago recusou a autorização: ${d.message ?? r.status}`);
  return d;
}
const venceEm = (t: Tokens) => t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null;

export async function conectar(db: SupabaseClient, empresa: string, code: string, verifier: string) {
  const t = await token({ grant_type: "authorization_code", code, redirect_uri: urlRetorno(), code_verifier: verifier });
  if (!t.user_id) throw new Error("O Mercado Pago não informou a conta conectada");
  await rpc(db, "srv_mp_salvar", { p_empresa: empresa, p_mp_user: String(t.user_id), p_access: t.access_token, p_refresh: t.refresh_token ?? null, p_expira: venceEm(t) });
  await guardarPublica(db, empresa, t);
}
async function guardarPublica(db: SupabaseClient, empresa: string, t: Tokens) {
  if (t.public_key) await rpc(db, "srv_mp_publica", { p_empresa: empresa, p_chave: t.public_key }).catch((e) => console.error("chave pública", e.message));
}

/** Chave da empresa, renovada se estiver perto de vencer. */
export async function conta(db: SupabaseClient, empresa: string | null, mpUser: string | null, comPublica = false): Promise<{ token: string; mpUser: string; publica?: string } | null> {
  const c = await rpc(db, "srv_mp_conta", { p_empresa: empresa, p_mp_user: mpUser });
  if (!c) return null;
  // Quem conectou antes do cartão existir ainda não tem a chave pública: ela vem na renovação.
  const vencendo = c.expira_em && new Date(c.expira_em).getTime() - Date.now() < 3 * DIA;
  if (c.refresh_token && (vencendo || (comPublica && !c.chave_publica))) {
    const t = await token({ grant_type: "refresh_token", refresh_token: c.refresh_token });
    await rpc(db, "srv_mp_salvar", { p_empresa: c.empresa_id, p_mp_user: c.mp_user_id, p_access: t.access_token, p_refresh: t.refresh_token ?? null, p_expira: venceEm(t) });
    await guardarPublica(db, c.empresa_id, t);
    return { token: t.access_token, mpUser: c.mp_user_id, publica: t.public_key ?? c.chave_publica };
  }
  return { token: c.access_token, mpUser: c.mp_user_id, publica: c.chave_publica };
}

// deno-lint-ignore no-explicit-any
function motivo(d: any, status: number): string {
  const p: string[] = [];
  for (const e of d?.errors ?? []) p.push(...[e?.message, ...(Array.isArray(e?.details) ? e.details.map(String) : [])].filter(Boolean));
  for (const c of d?.cause ?? []) if (c?.description) p.push(c.description);
  for (const x of d?.data?.transactions?.payments ?? []) if (x?.status_detail) p.push(x.status_detail);
  const t = [...new Set(p)].join(". ") || d?.message || String(status);
  return /pix.*key|key.*pix|qr.?render/i.test(t) ? "a conta Mercado Pago da empresa precisa ter uma chave Pix cadastrada" : t;
}

export interface Pix { id: string; codigo: string }
/** Pix pela API de Orders. Se ela falhar, usa a API de Payments, que ainda aceita Pix. */
export async function criarPix(chave: string, p: { cobranca: string; centavos: number; email: string; titulo: string }): Promise<Pix> {
  const valor = (p.centavos / 100).toFixed(2), h = { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${chave}` };
  const vez = `${p.cobranca}-${p.centavos}-${Math.floor(Date.now() / 3600_000)}`;
  const r = await fetch(`${API}/v1/orders`, {
    method: "POST", headers: { ...h, "X-Idempotency-Key": `${vez}-o` },
    body: JSON.stringify({
      type: "online", processing_mode: "automatic", total_amount: valor, external_reference: p.cobranca, payer: { email: p.email },
      transactions: { payments: [{ amount: valor, payment_method: { id: "pix", type: "bank_transfer" }, expiration_time: "PT24H" }] },
    }),
  });
  const d = await r.json().catch(() => ({})), codigo = d.transactions?.payments?.[0]?.payment_method?.qr_code;
  if (r.ok && d.id && codigo) return { id: String(d.id), codigo };
  console.error("orders pix", r.status, JSON.stringify(d));
  const br = new Date(Date.now() + VALIDADE - 3 * 3600_000).toISOString().replace("Z", "-03:00");
  const r2 = await fetch(`${API}/v1/payments`, {
    method: "POST", headers: { ...h, "X-Idempotency-Key": `${vez}-p` },
    body: JSON.stringify({
      transaction_amount: p.centavos / 100, description: p.titulo, payment_method_id: "pix", payer: { email: p.email },
      external_reference: p.cobranca, notification_url: `${urlFuncoes()}/mp-webhook`, date_of_expiration: br,
    }),
  });
  const d2 = await r2.json().catch(() => ({})), codigo2 = d2.point_of_interaction?.transaction_data?.qr_code;
  if (r2.ok && d2.id && codigo2) return { id: `pay_${d2.id}`, codigo: codigo2 };
  console.error("payments pix", r2.status, JSON.stringify(d2));
  throw new Error(`O Mercado Pago não gerou o Pix: ${motivo(d2, r2.status)}`);
}

/** Pergunta ao Mercado Pago se foi pago. O aviso sozinho nunca dá baixa. */
export async function consultar(chave: string, id: string): Promise<{ pago: boolean; referencia: string; centavos: number; andamento: boolean }> {
  const pay = id.startsWith("pay_"), num = pay ? id.slice(4) : id;
  const r = await fetch(`${API}/v1/${pay ? "payments" : "orders"}/${encodeURIComponent(num)}`, { headers: { Authorization: `Bearer ${chave}`, Accept: "application/json" } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Pagamento não encontrado no Mercado Pago: ${d.message ?? r.status}`);
  return { pago: pay ? d.status === "approved" : d.status === "processed", referencia: String(d.external_reference ?? ""), centavos: Math.round(Number(pay ? d.transaction_amount : d.total_amount) * 100), andamento: /^(processing|action_required|in_process|pending)$/.test(String(d.status)) };
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function confirmar(db: SupabaseClient, c: { token: string; mpUser: string }, id: string): Promise<boolean> {
  const o = await consultar(c.token, id);
  if (!o.pago || !UUID.test(o.referencia) || !(o.centavos > 0)) return false;
  return await rpc(db, "srv_cobranca_paga", { p_mp_user: c.mpUser, p_cobranca: o.referencia, p_ordem: id, p_valor: o.centavos });
}

export interface DadosCartao { token: string; bandeira: string; documento?: { type: string; number: string } }
/** Cobra o cartão. Recebe só um código de uso único: o número foi digitado nos campos do próprio Mercado Pago. */
export async function pagarCartao(chave: string, p: { cobranca: string; centavos: number; email: string } & DadosCartao): Promise<{ id: string; situacao: "pago" | "analise" }> {
  const valor = (p.centavos / 100).toFixed(2);
  const corpo = JSON.stringify({
    type: "online", processing_mode: "automatic", total_amount: valor, external_reference: p.cobranca,
    payer: { email: p.email, ...(p.documento ? { identification: p.documento } : {}) },
    transactions: { payments: [{ amount: valor, payment_method: { id: p.bandeira, type: "credit_card", token: p.token, installments: 1 } }] },
  });
  // Mesma chave de repetição: se a primeira resposta se perder, a segunda traz o mesmo pagamento, sem cobrar de novo.
  for (let vez = 0; vez < 2; vez++) {
    let r: Response;
    try {
      r = await fetch(`${API}/v1/orders`, {
        method: "POST", body: corpo, signal: AbortSignal.timeout(40_000),
        headers: { "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${chave}`, "X-Idempotency-Key": `card-${p.cobranca}-${p.token}`.slice(0, 120) },
      });
    } catch { continue; }
    if (r.status >= 500) continue;
    const d = await r.json().catch(() => ({})), o = d.id ? d : d.data ?? {};
    if (r.ok && o.id && o.status === "processed") return { id: String(o.id), situacao: "pago" };
    if (r.ok && o.id && /^(processing|action_required)$/.test(o.status)) return { id: String(o.id), situacao: "analise" };
    const t = JSON.stringify([o.transactions?.payments?.map((x: { status_detail?: string }) => x.status_detail), d.errors, o.status_detail]);
    console.error("cartao", r.status, t);
    throw new Error(
      /insufficient/i.test(t) ? "O cartão não tem limite suficiente. Tente outro cartão ou pague por Pix."
      : /bad_filled|security_code|card_number|expiration/i.test(t) ? "O cartão foi recusado. Confira número, validade e código de segurança."
      : /call_for_authorize/i.test(t) ? "O banco pediu sua autorização. Fale com o banco do cartão e tente de novo."
      : /high_risk|fraud/i.test(t) ? "O Mercado Pago recusou o cartão por segurança. Tente outro cartão ou pague por Pix."
      : "O pagamento não foi aprovado. Tente outro cartão ou pague por Pix.");
  }
  throw new Error("O Mercado Pago não respondeu. Espere um minuto e confira se o pagamento aparece antes de tentar de novo.");
}

/** Cartão que ficou em análise: já resolveu? */
export async function conferirCartao(db: SupabaseClient, c: { token: string; mpUser: string }, k: { mp_ordem: string | null; mp_codigo: string | null }): Promise<"pago" | "analise" | "nada"> {
  if (!k.mp_ordem || k.mp_codigo) return "nada";
  const o = await consultar(c.token, k.mp_ordem);
  if (o.pago) return await confirmar(db, c, k.mp_ordem) ? "pago" : "nada";
  return o.andamento ? "analise" : "nada";
}

/** Assinatura x-signature do aviso. */
export async function assinaturaValida(req: Request, id: string): Promise<boolean> {
  const segredo = Deno.env.get("MP_WEBHOOK_SECRET")?.trim(), sig = req.headers.get("x-signature") ?? "";
  // Sem segredo ou sem assinatura, vale a consulta à API feita em seguida: é ela que decide a baixa. Assinatura errada é recusada.
  if (!segredo || !sig) return true;
  const p = Object.fromEntries(sig.split(",").map((x) => x.trim().split("=", 2)));
  if (!p.ts || !p.v1) return false;
  const rid = req.headers.get("x-request-id"), texto = `${id ? `id:${id.toLowerCase()};` : ""}${rid ? `request-id:${rid};` : ""}ts:${p.ts};`;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texto)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return mac === p.v1;
}
