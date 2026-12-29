// Código usado por todas as funções do servidor.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
export const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });

export function env(nome: string): string {
  const v = Deno.env.get(nome)?.trim();
  if (!v) throw new Error(`Falta configurar ${nome} nos segredos das Edge Functions do Supabase`);
  return v;
}

/** Acesso total: existe só aqui no servidor. */
export function admin(): SupabaseClient {
  const chave = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SB_SECRET_KEY");
  if (!chave) throw new Error("Chave de serviço do Supabase indisponível");
  return createClient(env("SUPABASE_URL"), chave, { auth: { persistSession: false, autoRefreshToken: false } });
}

// deno-lint-ignore no-explicit-any
export async function rpc(db: SupabaseClient, nome: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await db.rpc(nome, args);
  if (error) throw new Error(error.message);
  return data;
}

/** Quem chamou, pelo login do app. */
export async function usuario(req: Request, db: SupabaseClient): Promise<{ id: string; email: string }> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) throw new Error("Entre na sua conta primeiro");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("Sua sessão terminou. Entre de novo.");
  return { id: data.user.id, email: data.user.email ?? "" };
}

export const urlFuncoes = () => `${env("SUPABASE_URL")}/functions/v1`;
export const urlSite = () => Deno.env.get("SITE_URL")?.trim() || "https://sartechtechnology-blip.github.io/App-Ronda-certa/";
