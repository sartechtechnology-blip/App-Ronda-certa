// Resumo das empresas para o painel "Outros apps" do Caixa Fácil.
// Só com a chave combinada, e sem nenhum dado de morador. A única ação é suspender ou reativar uma empresa.
import { admin, env, rpc } from "../_compartilhado/comum.ts";

const resumo = async (t: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)));
async function chaveCerta(recebida: string) {
  const [a, b] = await Promise.all([resumo(recebida), resumo(env("CAIXA_FACIL_CHAVE"))]);
  return a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;
}
const responder = (c: unknown, status = 200) => new Response(JSON.stringify(c), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  try {
    if (env("CAIXA_FACIL_CHAVE").length < 32) return responder({ erro: "CAIXA_FACIL_CHAVE precisa ter 32 caracteres ou mais" }, 500);
    if (!(await chaveCerta(req.headers.get("x-chave") ?? ""))) return responder({ erro: "Chave inválida" }, 401);
    if (req.method === "POST") {
      const { id, suspensa } = await req.json();
      if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id ?? "") || typeof suspensa !== "boolean") return responder({ erro: "Pedido inválido" }, 400);
      if (!(await rpc(admin(), "srv_empresa_situacao", { p_id: id, p_suspensa: suspensa }))) return responder({ erro: "Empresa não encontrada" }, 404);
    }
    return responder({ app: "Ronda Certa", empresas: await rpc(admin(), "srv_resumo_empresas") });
  } catch (e) {
    return responder({ erro: (e as Error).message }, 500);
  }
});
