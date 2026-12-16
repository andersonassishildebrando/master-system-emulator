#!/usr/bin/env bash
# Instala ou atualiza o emulador no servidor. Uso: sudo bash instalar.sh <pacote.tar.gz>
# Só cria arquivos próprios; não altera sites, portas ou serviços existentes.
set -euo pipefail

PKG=${1:?informe o pacote}
DEST=/srv/master_system
SITE=/etc/nginx/sites-available/master-system.conf
LINK=/etc/nginx/sites-enabled/master-system.conf
PASS=/etc/nginx/master-system.htpasswd
DONO=${SUDO_USER:-root}

erro() { echo "ERRO: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || erro "rode com sudo"
command -v nginx >/dev/null || erro "nginx não encontrado"

# 1. Conferências, antes de mudar qualquer coisa
NOVO=1; [ -e "$LINK" ] && NOVO=0
if [ $NOVO = 1 ] && ss -Hltn 'sport = :8092' | grep -q .; then
  ss -ltnp 'sport = :8092'; erro "a porta 8092 já está em uso. Nada foi alterado."
fi
nginx -t 2>/dev/null || erro "a configuração atual do nginx já tem problema (veja: nginx -t). Nada foi alterado."
# Usa o certificado de um site já ativo no nginx, ou os informados em CERT e KEY.
CONF=$(nginx -T 2>/dev/null)
valor() { awk -v k="$1" '$1==k && !v {gsub(";","",$2); v=$2} END {print v}' <<<"$CONF"; }
CERT=${CERT:-$(valor ssl_certificate)}
KEY=${KEY:-$(valor ssl_certificate_key)}
[ -s "$CERT" ] && [ -s "$KEY" ] || erro "certificado HTTPS não encontrado (informe CERT= e KEY=). Nada foi alterado."
portas() { ss -Hltn | awk '{print $4}' | sort -u; }
ANTES=$(portas)

# 2. Arquivos do emulador (a pasta de ROMs nunca é apagada)
install -d -m 755 "$DEST" "$DEST/bios"
TMP=$(mktemp -d "$DEST/.novo.XXXXXX"); trap 'rm -rf "$TMP"' EXIT
tar -xzf "$PKG" -C "$TMP" --no-same-owner
chmod -R u=rwX,go=rX "$TMP"
rm -rf "$DEST/web"; mv "$TMP/web" "$DEST/web"
cp "$TMP"/bios/* "$DEST/bios/"
[ -d "$DEST/roms" ] || install -d -m 755 -o "$DONO" -g "$(id -gn "$DONO")" "$DEST/roms"

# 3. Site no nginx: testa antes de recarregar e desfaz se falhar
BAK=; [ -e "$SITE" ] && { BAK=$(mktemp); cp -p "$SITE" "$BAK"; }
desfazer() {
  if [ -n "$BAK" ]; then cp -p "$BAK" "$SITE"; else rm -f "$LINK" "$SITE"; fi
}
sed -e "s|__CERT__|$CERT|" -e "s|__KEY__|$KEY|" "$TMP/deploy/nginx.conf" > "$SITE"
ln -sfn "$SITE" "$LINK"
if ! nginx -t; then desfazer; erro "configuração recusada e desfeita. Os outros sites não foram afetados."; fi
systemctl reload nginx
sleep 2

# 4. Verificação
COD=$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:8092/ || true)
if [ "$COD" != 200 ]; then
  desfazer; nginx -t 2>/dev/null && systemctl reload nginx
  erro "a porta 8092 respondeu '$COD' em vez de 200. Instalação do site desfeita."
fi
SUMIU=$(comm -23 <(echo "$ANTES") <(portas))
[ -z "$SUMIU" ] && echo "OK: todas as portas que estavam abertas continuam abertas." || echo "ATENÇÃO, portas que deixaram de responder: $SUMIU"
rm -f "$PKG" ${BAK:+"$BAK"} "$PASS"  # o site não usa mais senha
echo "OK: emulador no ar na porta 8092. Pasta das ROMs: $DEST/roms"
