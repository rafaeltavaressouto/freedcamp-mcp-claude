@echo off
cd /d "%~dp0"
title Instalar conector Freedcamp para o Claude
echo.
echo ===== 1 de 5: conferindo o Node.js =====
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js NAO esta instalado.
  echo Instale a versao LTS em https://nodejs.org , feche esta janela e abra este arquivo de novo.
  pause
  exit /b 1
)
node --version
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJ=%%v
if %NODEMAJ% LSS 22 (
  echo Seu Node.js e mais antigo que a versao 22.
  echo Instale a versao LTS em https://nodejs.org , feche esta janela e abra este arquivo de novo.
  pause
  exit /b 1
)
echo Node.js OK.
echo.
echo ===== 2 de 5: instalando e testando =====
call npm ci
if errorlevel 1 goto erro
call npm test
if errorlevel 1 goto erro
echo.
echo ===== 3 de 5: login na Cloudflare =====
echo Ao continuar, o navegador vai abrir. Entre (ou crie a conta gratis) e clique em "Allow".
pause
call npx wrangler login
if errorlevel 1 goto erro
echo.
echo ===== 4 de 5: segredos (VOCE cola os valores) =====
echo Se perguntar se quer criar um Worker novo, responda Y.
echo Ao colar, o texto pode nao aparecer na tela. E normal. Cole e aperte Enter.
echo.
echo [1 de 2] Cole a API KEY do Freedcamp:
call npx wrangler secret put FREEDCAMP_API_KEY
if errorlevel 1 goto erro
echo.
echo [2 de 2] Cole o API SECRET do Freedcamp:
call npx wrangler secret put FREEDCAMP_API_SECRET
if errorlevel 1 goto erro
echo.
echo Gerando um token aleatorio para proteger o endereco do conector...
for /f %%t in ('node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"') do set MCPTOKEN=%%t
echo %MCPTOKEN%| call npx wrangler secret put MCP_TOKEN
if errorlevel 1 goto erro
echo.
echo ===== 5 de 5: publicando =====
echo Se pedir para escolher um subdominio workers.dev, digite um nome simples (ex: seu nome).
call npm run deploy
if errorlevel 1 goto erro
echo.
echo ============================================================
echo PRONTO! O endereco do conector e:
echo   https://freedcamp-mcp.SEU-SUBDOMINIO.workers.dev/mcp/%MCPTOKEN%
echo (troque SEU-SUBDOMINIO pelo que aparece no endereco acima)
echo.
echo No Claude: Configuracoes, Conectores, Adicionar conector personalizado.
echo ESSE ENDERECO FUNCIONA COMO SENHA. Guarde em local seguro e nao compartilhe.
echo ============================================================
pause
exit /b 0
:erro
echo.
echo DEU ERRO. Veja a secao "Problemas comuns" do README.md.
pause
exit /b 1
