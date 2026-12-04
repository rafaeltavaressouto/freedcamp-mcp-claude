@echo off
cd /d "%~dp0"
title Atualizar conector Freedcamp (nova versao)
echo.
echo ===== 1/2: testando a nova versao =====
call npm test
if errorlevel 1 goto erro
echo.
echo ===== 2/2: publicando na Cloudflare =====
echo Os segredos (API key, secret e token) continuam os mesmos. Nada para digitar.
echo Se o navegador abrir pedindo login da Cloudflare, entre e clique em "Allow".
call npm run deploy
if errorlevel 1 goto erro
echo.
echo PRONTO! O endereco do conector nao muda. Avise o Claude para conferir.
pause
exit /b 0
:erro
echo.
echo DEU ERRO. Tire um print desta janela e mande para o Claude.
pause
exit /b 1
