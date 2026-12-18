# Núcleo para RetroArch (libretro)

Versão em C do emulador da pasta `web`. Executa a BIOS e inicia o jogo logo após a abertura.
Aceita ROMs de Master System (`.sms`, `.bin`) e de SG-1000 (`.sg`).

## Arquivos prontos

| Sistema | Pasta |
|---|---|
| Windows 64 bits | `dist/windows-x64` |
| Raspberry Pi 4/5 e outros ARM 64 bits | `dist/linux-arm64` |
| Linux 64 bits | `dist/linux-x64` |

## Instalar no RetroArch do Windows

1. `smsbios_libretro.dll` vai para a pasta `cores`.
2. `smsbios_libretro.info` vai para a pasta `info`.
3. `SMS_us_1.3.sms` vai para a pasta `system`.
4. Abra o RetroArch, **Carregar núcleo → Master System BIOS**, e depois a ROM.

Sem a BIOS, o jogo abre sem a abertura e um aviso aparece na tela.

## Controles

Direcional, **B** = botão 1, **A** = botão 2, **Start** = Pause do console. Dois jogadores.

## Opções

**Abertura da BIOS antes do jogo**: ligada ou desligada (vale ao reiniciar o jogo).

## Compilar e testar

    ZIG=/caminho/zig.exe bash compilar.sh
    zig cc -O2 -target x86_64-windows-gnu test/frontend.c -o frontend.exe
    node test/comparar.js frontend.exe dist/windows-x64/smsbios_libretro.dll ../bios <pasta de ROMs>

`comparar.js` exige imagem e som idênticos aos da versão web em todos os quadros.
Uma correção em `web/core` precisa ser repetida em `libretro/src`.
