# Cut4Status

PWA (HTML, CSS, JS, sans framework) qui découpe une vidéo du téléphone en morceaux,
pour les statuts WhatsApp ou avec une durée personnalisée.

- Découpage avec [ffmpeg.wasm](https://github.com/ffmpegwasm/ffmpeg.wasm), sans réencodage : rapide et sans perte.
  Les coupes tombent sur des images clés (à environ une seconde près).
- Mode **Statut WhatsApp** (90 s max par défaut, ou 60 s / 30 s) ou **Personnalisé** (minutes + secondes).
- Bouton **Partager** pour envoyer les morceaux à WhatsApp.
- À la fin, l'appli demande si on **conserve les morceaux** (enregistrés dans Téléchargements) ou si on les supprime.
- Installable (« Ajouter à l'écran d'accueil »), utilisable hors ligne, et visible dans le menu « Partager » d'Android une fois installée.

## Tester sur le PC

```powershell
python -m http.server 8765
```

Puis ouvrir http://localhost:8765.

## Mettre en ligne (GitHub Pages)

1. Créer un dépôt `cut4status` sur GitHub et y envoyer ces fichiers.
2. Sur GitHub : **Settings → Pages → Branch : main / (root)**.
3. Sur le téléphone, ouvrir `https://<ton-pseudo>.github.io/cut4status/` dans Chrome,
   puis menu ⋮ → **Ajouter à l'écran d'accueil** / **Installer l'application**.

Après une modification de `sw.js`, `js/`, `css/` ou `index.html`, augmenter `VERSION` dans `sw.js`.

## Fichiers

| Chemin | Rôle |
| --- | --- |
| `index.html`, `css/style.css`, `js/app.js` | L'appli |
| `sw.js` | Cache hors ligne + réception des vidéos partagées |
| `manifest.json`, `icons/` | Installation comme appli |
| `vendor/ffmpeg/` | @ffmpeg/ffmpeg 0.12.15 (MIT) |
| `vendor/core/` | @ffmpeg/core 0.12.10 (GPL-2.0-or-later, ≈ 32 Mo) |
