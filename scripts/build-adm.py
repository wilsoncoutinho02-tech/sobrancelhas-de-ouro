#!/usr/bin/env python3
"""Gera adm.html a partir de index.html (mesmo app.js, PWA/título próprios).
Rode depois de editar index.html: python3 scripts/build-adm.py"""
import pathlib
root = pathlib.Path(__file__).resolve().parent.parent
html = (root / "index.html").read_text()
html = html.replace("<title>Sobrancelhas de Ouro — Agendamento</title>",
                    "<title>Sobrancelhas de Ouro — ADM</title>")
html = html.replace('content="Agende seu horário no estúdio Sobrancelhas de Ouro. Design de sobrancelhas com atendimento personalizado."',
                    'content="Painel administrativo do Sobrancelhas de Ouro. Acesso restrito."')
html = html.replace('href="manifest.webmanifest"', 'href="manifest-adm.webmanifest"')
html = html.replace('href="assets/icons/icon-192.png"', 'href="assets/icons/icon-adm-192.png"')
html = html.replace('href="assets/icons/apple-touch-icon.png"', 'href="assets/icons/apple-touch-icon-adm.png"')
html = html.replace('content="S. de Ouro"', 'content="S. Ouro ADM"')
html = "<!-- GERADO por scripts/build-adm.py a partir de index.html — não editar à mão -->\n" + html
(root / "adm.html").write_text(html)
print("adm.html gerado")
