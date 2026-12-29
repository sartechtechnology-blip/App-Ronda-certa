import subprocess,time,os
from playwright.sync_api import sync_playwright
here=os.path.dirname(os.path.abspath(__file__));srv=subprocess.Popen(['node','servidor.mjs'],cwd=here,stdout=subprocess.PIPE,text=True);srv.stdout.readline()
U='http://localhost:8099/';C=[-23.55,-46.63]
def ctx(b,lat=C[0],lng=C[1]):
    c=b.new_context(viewport={'width':390,'height':800},locale='pt-BR',timezone_id='America/Sao_Paulo',geolocation={'latitude':lat,'longitude':lng,'accuracy':8},permissions=['geolocation'])
    c.set_default_timeout(8000); p=c.new_page(); p.route('**/tile.openstreetmap.org/**',lambda r:r.abort()); p.on('pageerror',lambda e:erros.append(str(e))); return c,p
erros=[]
def conta(p,mail,novo=True):
    p.fill('[name=email]',mail);p.fill('[name=senha]','teste-1234');p.click('#login .ouro')
def ok(t):print('ok',t,flush=True)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch()
    dc,d=ctx(b);d.goto(U);d.click('text=Criar conta');conta(d,'dono@x.com');d.fill('[name=nome]','Ronda Teste');d.click('text=Criar empresa');d.wait_for_selector('text=Comece por aqui');ok('dono cria empresa')
    d.click('nav >> text=Ajustes');d.click('[data-a=convidar]');lm=d.inner_text('.link');d.click('text=Fechar')
    d.click('nav >> text=Clientes');d.click('[data-a=convidar]');lc=d.inner_text('.link')
    mc,m=ctx(b);m.goto(lm);conta(m,'mot@x.com');m.fill('[name=nome]','Carlos Mota');m.fill('[name=tel]','119');m.click('text=Enviar cadastro');m.wait_for_selector('text=precisa aprovar');ok('motorista pede acesso')
    rc,r=ctx(b);r.goto(lc);conta(r,'mor@x.com');r.fill('[name=nome]','Marina Alves');r.fill('[name=tel]','118');r.fill('[name=end]','Rua A, 10');r.click('text=Usar minha localização');r.wait_for_timeout(500);r.click('text=Enviar cadastro');r.wait_for_selector('text=precisa aprovar');ok('morador se cadastra')
    d.reload();d.click('nav >> text=Ajustes');d.click('text=Aprovar');d.wait_for_selector('text=Bloquear');d.click('[data-a=setor][data-id]');d.fill('#fset [name=nome]','Jardim Norte');d.select_option('#fset select',label='Carlos Mota');d.click('#fset .ouro');d.wait_for_selector('text=Jardim Norte')
    d.click('nav >> text=Clientes');d.click('text=Marina Alves');d.select_option('#fcli select',label='Jardim Norte');d.click('#fcli .ouro');d.wait_for_selector('text=Cliente aprovado')
    d.click('text=Cadastrar casa');d.fill('#fcli [name=nome]','João Prado');d.fill('#fcli [name=end]','Rua A, 90');d.select_option('#fcli select',label='Jardim Norte');dc.set_geolocation({'latitude':C[0]+.003,'longitude':C[1],'accuracy':8});d.click('text=Usar minha localização');d.wait_for_timeout(500);d.click('#fcli .ouro');d.wait_for_selector('text=2 casas ativas');ok('dono aprova, cria setor e cadastra casa')
    mc.set_geolocation({'latitude':C[0]+.01,'longitude':C[1],'accuracy':8});m.click('text=Verificar de novo');m.click('text=Iniciar rota');m.wait_for_selector('text=0 de 2 casas');m.wait_for_selector('text=GPS ativo')
    mc.set_geolocation({'latitude':C[0]+.0001,'longitude':C[1],'accuracy':8});m.wait_for_selector('text=1 de 2 casas');ok('GPS marca a casa sozinho')
    m.click('text=Pausar rota');m.click('text=Jantar');m.wait_for_selector('text=Pausa: Jantar');d.click('nav >> text=Ao vivo');d.wait_for_selector('text=Jantar, 0 min');m.click('text=Retomar rota');ok('pausa aparece para o dono')
    m.wait_for_timeout(800);mc.set_offline(True);m.click('text=Confirmar ronda manual');m.click('#folha >> text=Rua A, 90');m.wait_for_selector('text=2 de 2 casas');m.wait_for_selector('text=1 registro guardado');ok('sem internet, guarda no celular')
    m.reload();m.wait_for_selector('text=2 de 2 casas');m.wait_for_selector('text=1 registro guardado');ok('abre sem internet e não perde nada')
    d.click('nav >> text=Registros');d.wait_for_selector('text=Rua A, 10');assert d.locator('text=Rua A, 90').count()==0
    mc.set_offline(False);m.wait_for_selector('text=guardado',state='detached',timeout=20000);d.click('nav >> text=Registros');d.wait_for_selector('text=Rua A, 90');ok('internet volta e o registro chega')
    m.click('text=Encerrar rota');m.click('#folha >> text=Encerrar rota');m.wait_for_selector('text=Iniciar rota');m.wait_for_timeout(500)
    r.click('text=Verificar de novo');r.wait_for_selector('text=Última ronda');assert r.locator('text=Rua A, 90').count()==0 and r.locator('.et:text("GPS")').count()==1;ok('morador vê a ronda da casa dele')
    m.click('text=Sair');m.wait_for_selector('#login');conta(m,'mot@x.com');m.wait_for_selector('text=Iniciar rota');ok('sair e entrar de novo')
    d.click('nav >> text=Ajustes');d.click('text=Bloquear');d.click('text=Confirmar');d.wait_for_selector('text=Liberar');m.reload();m.wait_for_selector('text=Acesso desativado');ok('motorista bloqueado')
    print('erros na página:',erros);b.close()
finally:srv.kill()
