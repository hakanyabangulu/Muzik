# SongLingo

Şarkılarla A1–C1 İngilizce. Tamamen yerel: Ollama + LRCLIB, bulut API yok.

## Klasör ağacı

```
.
├── .env.local.example
├── public/songs/          # kendi mp3 dosyaların
├── src
│   ├── app
│   │   ├── api
│   │   │   ├── analyze/route.ts
│   │   │   └── lyrics/route.ts
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx
│   ├── components
│   │   ├── AnalysisPanel.tsx
│   │   └── Player.tsx
│   ├── data/songs.json
│   ├── lib
│   │   ├── lrclib.ts
│   │   ├── ollama.ts
│   │   └── schemas.ts
│   └── types/index.ts
└── package.json
```

## Kurulum

```bash
npm i zod lucide-react
cp .env.local.example .env.local
ollama pull gemma4:12b
```

Arama kutusu YouTube Music’te şarkı arar (indirilmez). Sonuçlar A1–C1 CEFR seviyelerine göre gruplanır ve resmi YouTube oynatıcıda açılır. İstersen dosyayı `public/songs/` içine koy veya oynatıcıdaki **MP3** düğmesiyle seç; adlar `src/data/songs.json` içindeki `file` ile eşleşmeli.

```bash
npm run dev
```

Tarayıcı: [http://localhost:3000](http://localhost:3000)

Ollama kapalıysa:

```bash
brew services start ollama
```

16 GB RAM için yedek model:

```bash
ollama pull gemma4:e4b
```

## Model değiştirme

`.env.local`:

```
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=gemma4:12b
```

Daha hafif model:

```
OLLAMA_MODEL=gemma4:e4b
```

Değişiklikten sonra `npm run dev` sürecini yeniden başlat.

`gemma4:12b` yoksa uygulama otomatik olarak `gemma4:e4b` dener.

## Yaygın hatalar

| Belirti | Çözüm |
|---|---|
| `Ollama çalışıyor mu? brew services start ollama` | Ollama servisini aç. `curl http://localhost:11434/api/tags` dene. |
| `Model yüklü değil` | `ollama pull gemma4:12b` (veya `.env.local` içindeki model). |
| Analiz çok uzun sürüyor | Analiz artık tek istek. Hâlâ yavaşsa Ollama’nın GPU kullandığını kontrol et veya `OLLAMA_MODEL=gemma4:e4b` dene. |
| `Senkron söz bulunamadı` | `songs.json` içinde `title`, `artist`, `duration` (saniye) LRCLIB ile eşleşmeli. |
| MP3 yüklenemedi | Dosyayı `public/songs/` altına koy; `file` yolu `/songs/ad.mp3` olsun. |
| JSON bozuk / şema dışı | Model halüsinasyonu; Analiz Et’e tekrar bas veya daha küçük parça / model dene. |
| `structured output is unavailable` | Gemma 4 şema formatını desteklemez. Uygulama doğrudan `format: json` kullanır. |
| Karaoke kaymıyor | LRCLIB senkron LRC vermemiş olabilir; başka kayıt veya duration dene. |

YouTube’dan aranan parçalar lokal diske yazılmaz. Kalıcı katalog için `src/data/songs.json` içine `id`, `title`, `artist`, `level`, `file`, `duration` yaz.
