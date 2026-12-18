# Emulador de Master System

Emulador de Sega Master System escrito do zero, em duas versões com o mesmo comportamento:

- **Web** (`web`): roda no navegador, no PC e no celular, e lista as ROMs de uma pasta do servidor.
- **RetroArch** (`libretro`): núcleo em C, com binários prontos. Veja [libretro/README.md](libretro/README.md).

As duas executam a BIOS original do console e iniciam o jogo logo após a abertura.

> **A BIOS e os jogos não acompanham este repositório.** Use os que você extraiu do seu console e dos seus cartuchos.
> A BIOS vai em `bios/SMS_us_1.3.sms` (8 KB, CRC32 `0072ed54`).

## Usar neste computador

Precisa apenas do [Node.js](https://nodejs.org):

    node test/serve.js 8092 "C:\minhas roms"

Abra http://localhost:8092. Aceita `.sms`, `.sg` (SG-1000), `.bin` e `.zip`. Cada subpasta vira um grupo que abre e fecha na lista (por exemplo `USA`, `Europe`, `Traduzidas`).

**Controles:** setas, Z (botão 1), X (botão 2) e Enter (Pause). Controles USB/Bluetooth e toque também funcionam.

## Publicar em um servidor

O servidor precisa de nginx com um site HTTPS já ativo, cujo certificado é reaproveitado. O emulador usa a porta 8092.

    powershell -ExecutionPolicy Bypass -File publicar.ps1 -Servidor usuario@endereco
    scp "C:\minhas roms\*.sms" usuario@endereco:/srv/master_system/roms/

O endereço também pode ficar em `servidor.txt`, que o git ignora.

**Atenção:** o site não tem senha. Em um endereço público, qualquer pessoa pode baixar a BIOS e as ROMs; restrinja o acesso no nginx ou no firewall.

Para remover:

    sudo rm /etc/nginx/sites-enabled/master-system.conf && sudo nginx -t && sudo systemctl reload nginx

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `web/core` | Z80, VDP, PSG e console |
| `web` | interface, lista de ROMs, som e controles |
| `libretro` | núcleo em C para RetroArch |
| `deploy`, `publicar.ps1` | instalação no servidor |
| `test` | testes sem navegador |

## Testes

- `node test/zex.js zexall.com`: teste de instruções do Z80 (passa nos 67 grupos)
- `node test/batch.js <pasta> saida.png`: abre todas as ROMs e monta um mosaico das telas
- `libretro/test/comparar.js`: exige imagem e som idênticos entre as versões web e C

## Limites

- Console americano, NTSC 60 Hz. Som FM, pistola e óculos 3D não são emulados.
- Jogos de SG-1000 (`.sg`) rodam como num Master System, com a RAM extra dos cartuchos de Taiwan. SC-3000 e SF-7000 (teclado) não são suportados.
- A checagem de cabeçalho e checksum da BIOS não é aplicada, porque ela recusa ROMs traduzidas. O botão **Pular BIOS** corta também a abertura.
- O progresso salvo em cartuchos com bateria fica no navegador usado.

Projeto independente, sem vínculo com a Sega. `libretro/src/libretro.h` é do projeto libretro (licença MIT, no próprio arquivo).
