# Publica o emulador no servidor. Pede a senha do SSH e a do sudo.
# uso: powershell -ExecutionPolicy Bypass -File publicar.ps1 [-Servidor usuario@endereco]
# O endereco vem do parametro ou da primeira linha de servidor.txt (arquivo local, fora do git).
param([string]$Servidor)
$ErrorActionPreference = 'Stop'
$arquivo = Join-Path $PSScriptRoot 'servidor.txt'
if (-not $Servidor -and (Test-Path $arquivo)) { $Servidor = (Get-Content $arquivo -TotalCount 1).Trim() }
if (-not $Servidor) { throw 'Informe o servidor: -Servidor usuario@endereco, ou crie servidor.txt.' }
if (-not (Test-Path (Join-Path $PSScriptRoot 'bios\SMS_us_1.3.sms'))) { throw 'Falta a BIOS em bios\SMS_us_1.3.sms.' }
$pacote = Join-Path $env:TEMP 'master_system.tar.gz'
& "$env:SystemRoot\System32\tar.exe" -czf $pacote -C $PSScriptRoot web bios deploy
if ($LASTEXITCODE) { throw 'Falha ao montar o pacote.' }

Write-Host '1/2 Enviando (senha do SSH)...'
scp $pacote "$PSScriptRoot\deploy\instalar.sh" "${Servidor}:"
if ($LASTEXITCODE) { throw 'Falha no envio.' }

Write-Host '2/2 Instalando (senha do SSH e depois a do sudo)...'
ssh -t $Servidor 'sudo bash ./instalar.sh ./master_system.tar.gz; r=$?; rm -f ./instalar.sh ./master_system.tar.gz; exit $r'
if ($LASTEXITCODE) { throw 'A instalacao nao terminou. Veja a mensagem acima.' }
Remove-Item $pacote
Write-Host "Pronto: https://$($Servidor.Split('@')[-1]):8092"
