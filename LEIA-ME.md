# Ronda Certa: etapa 1

O que já funciona: cadastro por convite com aprovação, setores, motoristas, rota com GPS,
aceite manual, pausas, registro sem internet, painel ao vivo e registros.

Ainda não tem: pânico, mensalidades, rota econômica e app Android instalado.
**O GPS só marca as casas com a tela do celular ligada e o app aberto.**

## Colocar no ar

1. **Supabase:** crie um projeto novo. Em SQL Editor, cole o arquivo `supabase/001_inicio.sql` e clique em Run, uma vez só.
2. **GitHub:** crie um repositório e envie todo o conteúdo desta pasta. No plano grátis, o GitHub Pages pede repositório público.
3. **Chaves:** no Supabase, copie a URL do projeto e a chave *publishable* (ou *anon*) e coloque em `docs/config.js`.
   Essa chave pode ficar pública. A *secret* e a *service_role* nunca podem.
4. **Site:** no GitHub, em Settings > Pages, escolha a branch `main` e a pasta `/docs`.
5. **Login:** no Supabase, em Authentication > URL Configuration, coloque o endereço do site em Site URL e em Redirect URLs.
6. Abra o site, crie sua conta e o nome da empresa. Depois convide motoristas e clientes.

O envio de e-mail padrão do Supabase é limitado e serve só para testes. Antes de vender, configure um serviço de e-mail próprio (SMTP).

## Testes (para quem programa)

`cd testes && npm install && node banco.test.mjs`
`python3 app_test.py` (precisa do Playwright)
